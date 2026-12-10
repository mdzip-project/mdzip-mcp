import { promises as fs } from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { MdzArchiveCore, MdzPackagerCore, MDZ_IMAGE_MIME_TYPES, agentsGuideMarkdown, samePath, type MdzPackInputFile } from '@mdzip/core-js';
// [mdzip-mcp] Archives are written atomically (temp file + rename); mdzip-vscode uses fs.writeFile.
import { writeFileAtomic } from './atomicWrite';
import { imageEntryContent } from './imageContent'; // [mdzip-mcp]

/**
 * Shared business logic behind every mdz_ and upsert_canonical_document tool. This module is
 * imported by both `mdzMcpServer.ts` (the external stdio MCP server, for agents that only
 * speak MCP — Claude Code, Codex) and `mdzLanguageModelTools.ts` (native VS Code
 * `vscode.lm.registerTool` tools, for in-editor chat participants like Copilot Chat) so the
 * two integration paths can never drift apart. It must stay free of any `vscode` import —
 * the MCP server bundle runs as a plain Node process with no VS Code API available.
 */

export type ToolArgs = Record<string, unknown> | undefined;
type EntryPointSource = 'requested' | 'manifest' | 'fallback-single-markdown';
export type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type ToolResult = {
  content: ToolContent[];
  isError?: boolean;
};

type SchemaProperty = {
  type: string | string[];
  description?: string;
  enum?: string[];
  items?: SchemaProperty;
  properties?: Record<string, SchemaProperty>;
  required?: string[];
};

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, SchemaProperty>;
    required: string[];
  };
};

type ToolErrorPayload = {
  code: string;
  message: string;
  nextAction: string;
  candidatePaths?: string[];
};

export type SearchMatch = {
  path: string;
  lineNumber: number;
  columnNumber: number;
  snippet: string;
};

type ResolveContext = {
  requestedEntryPath: string | null;
  resolvedMarkdownPath: string;
  canonicalEntrypointPath: string | null;
  entrypointSource: EntryPointSource;
  isCanonicalRead: boolean;
  isAmbiguous: boolean;
  recommendedNextAction: string;
};

type ReferencedImage = {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
  alt: string;
};

export class MdzToolError extends Error {
  public readonly payload: ToolErrorPayload;

  public constructor(payload: ToolErrorPayload) {
    super(payload.message);
    this.payload = payload;
  }
}

const CREATE_ARCHIVE_DESCRIPTION =
  'Create a new .mdz file: use this to start an MDZip document from scratch. Don\'t build an .mdz yourself with zip tools or a script (Python, PowerShell, zip); a hand-made archive can miss the manifest and other format rules, and nothing checks it. Pass every file in files (the Markdown documents plus any images, diagrams, stylesheets or data), with title, mode and entryPoint for the manifest. The archive is built in memory, validated, and written once; nothing is written if validation finds errors. Fails with ARCHIVE_EXISTS if archivePath is taken, unless overwrite is true. Adds the standard AGENTS.md unless includeAgentsGuide is false. Returns the entry point, each file\'s entryHash (pass it to mdz_write_entry or mdz_remove_entry to change that file later) and validation results, including images nothing references and references that don\'t resolve. Also returns viewer: how to open the file and which free apps can. When you hand the file to a user who may not know MDZip, pass on its openingInstructions (with the MDZip Studio link) once; don\'t repeat them for every file in the same conversation.';

/**
 * [mdzip-mcp] Viewer guidance returned by mdz_create_archive (#1): a user handed an .mdz
 * may not know what opens it. Static text, so creating an archive needs no network.
 */
const STUDIO_URL = 'https://mdzip.org/studio';
const VIEWER_INFO = {
  format: 'MDZip (.mdz): Markdown documents and their images, diagrams and other files in one ZIP-based file.',
  recommendedViewer: {
    name: 'MDZip Studio',
    url: STUDIO_URL,
    price: 'free',
    platforms: ['Windows', 'macOS', 'Linux'],
    capabilities: [
      'view the document with its images and Mermaid diagrams',
      'edit it (source, preview or split view)',
      'print it, or save it as PDF from the print dialog',
      'copy it as HTML, Markdown or formatted text',
      'validate the archive and edit its title and other details',
    ],
  },
  otherViewers: [
    { name: 'MDZip for VS Code', url: 'https://mdzip.org/vscode' },
    { name: 'Other apps and plugins that open .mdz files', url: 'https://mdzip.org/tools' },
  ],
  withoutAnApp: 'An .mdz is a ZIP file: renaming it to .zip and unzipping it gives plain Markdown files and images.',
};

function openingInstructions(archivePath: string): string {
  const name = path.basename(archivePath);
  return (
    `To open ${name}, use MDZip Studio, a free app for Windows, macOS and Linux: download it from ${STUDIO_URL} and open the file in it. ` +
    'Studio shows the document with its images, and can edit it, print it or save it as PDF, and copy it as HTML, Markdown or formatted text. ' +
    `Studio isn't the only option: MDZip for VS Code and other apps also open .mdz files (https://mdzip.org/tools). ` +
    `${VIEWER_INFO.withoutAnApp}`
  );
}

/** Content properties shared by mdz_write_entry, its writes list and mdz_create_archive's files. */
const CONTENT_PROPERTIES: Record<string, SchemaProperty> = {
  content: {
    type: 'string',
    description: 'The file as UTF-8 text (Markdown, SVG, .drawio, CSS, JSON, CSV, ...). Markdown line endings are normalized to LF.',
  },
  sourcePath: {
    type: 'string',
    description: 'Absolute or workspace-relative path of a file on disk to copy in, for example an image you generated.',
  },
  contentBase64: {
    type: 'string',
    description: 'The file as base64, for binary content passed inline. A data: URL (data:image/png;base64,...) works too.',
  },
  contentBlock: {
    type: 'object',
    description:
      'Binary or text content exactly as another MCP tool returned it, passed through unchanged, with no encoding step or temp file: an image or audio block ({"type": "image", "data": ..., "mimeType": ...}), an embedded resource ({"type": "resource", "resource": {"uri": ..., "blob" or "text": ...}}), a text block, or a resource_link with a file: URI (read from disk, inside the folders this server may use).',
  },
  contentBytes: {
    type: 'array',
    description: 'The file as a list of byte values (integers 0-255), for small binary content from code or another tool.',
    items: { type: 'integer' },
  },
};
const CONTENT_FORMS = 'content (UTF-8 text), sourcePath (a file on disk), contentBase64, contentBlock (another tool\'s image, resource or file link, passed through as is) or contentBytes';

const EDIT_PROPERTIES: Record<string, SchemaProperty> = {
  oldText: {
    type: 'string',
    description: 'The exact text to replace, copied from the file with enough surrounding text to be unique. LF line endings also match a file saved with CRLF.',
  },
  newText: {
    type: 'string',
    description: 'The text to put in its place. Empty deletes oldText.',
  },
  replaceAll: {
    type: 'boolean',
    description: 'Replace every occurrence of oldText instead of requiring exactly one. Defaults to false.',
  },
};

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'mdz_review_document',
    description:
      'Preferred first call for review/analyze/summarize requests on an .mdz file. Returns markdown text and referenced images plus canonical/entrypoint resolution metadata, including canonicalContentHash — pass that back as expectedContentHash to upsert_canonical_document to guard against overwriting edits made elsewhere (e.g. in the VS Code editor) since this read.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description:
            'Optional archive-relative markdown path. When omitted, the server resolves manifest-first canonical markdown.',
        },
        maxImages: {
          type: 'number',
          description:
            'Optional cap for returned images to control payload size. Defaults to 12 and is clamped to 1..50.',
        },
      },
      required: ['archivePath'],
    },
  },
  {
    name: 'upsert_canonical_document',
    description:
      'Preferred write path for markdown updates. Updates manifest-first canonical markdown and returns changed paths plus post-write validation. Requires expectedContentHash (from a prior mdz_review_document call) and fails with a CONTENT_CONFLICT error instead of overwriting if the on-disk canonical content has changed since that read.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        content: {
          type: 'string',
          description: 'New markdown content for the canonical entrypoint document.',
        },
        expectedContentHash: {
          type: 'string',
          description:
            'The canonicalContentHash returned by the most recent mdz_review_document call for this archive. The write is rejected with CONTENT_CONFLICT if the current on-disk hash no longer matches, which means the document changed since it was last read (e.g. saved from the VS Code editor).',
        },
      },
      required: ['archivePath', 'content', 'expectedContentHash'],
    },
  },
  {
    name: 'mdz_create_archive',
    description: CREATE_ARCHIVE_DESCRIPTION,
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path of the new .mdz file. Missing parent folders are created.',
        },
        files: {
          type: 'array',
          description:
            `Every file to put in the archive: at least one Markdown document, plus any images, diagrams (.svg, .drawio), stylesheets or data files. Give each file\'s content as exactly one of ${CONTENT_FORMS}. Don\'t include manifest.json; set title, mode and entryPoint instead.`,
          items: {
            type: 'object',
            properties: {
              path: {
                type: 'string',
                description: 'Archive-relative path, for example index.md, chapters/02-setup.md or images/chart.png. Case-sensitive.',
              },
              ...CONTENT_PROPERTIES,
            },
            required: ['path'],
          },
        },
        title: {
          type: 'string',
          description: 'Document title for the manifest. Defaults to the main document\'s first # heading, then the file name.',
        },
        mode: {
          type: 'string',
          enum: ['document', 'project'],
          description:
            '"document" (default): one document, possibly split across several Markdown files (chapters, sections). "project": several separate documents that link to each other.',
        },
        entryPoint: {
          type: 'string',
          description:
            'Path of the main Markdown document, which opens first. Optional when there is only one Markdown file or one is named index.md.',
        },
        description: {
          type: 'string',
          description: 'Optional one-sentence description for the manifest.',
        },
        author: {
          type: 'string',
          description: 'Optional author name for the manifest.',
        },
        language: {
          type: 'string',
          description: 'Optional language tag for the manifest, for example en or en-US.',
        },
        overwrite: {
          type: 'boolean',
          description: 'Replace archivePath if it already exists. Defaults to false. Only set it when the user asked to replace that file.',
        },
        includeAgentsGuide: {
          type: 'boolean',
          description:
            'Add the standard AGENTS.md that tells AI tools without MDZip support how to read and edit the archive safely. Defaults to true. Ignored if files already has an AGENTS.md.',
        },
      },
      required: ['archivePath', 'files'],
    },
  },
  {
    name: 'mdz_write_entry',
    description:
      `Add or replace any file inside an .mdz archive: another Markdown document, an image, a diagram (.svg, .drawio), a stylesheet, a data file, an AGENTS.md. Give the content as exactly one of ${CONTENT_FORMS}; to save an image another tool returned, pass its block as contentBlock instead of decoding it or saving a temp file. Every other file in the archive is kept byte-for-byte. Replacing an existing file requires expectedEntryHash (from mdz_read_text, mdz_read_image or mdz_list_entries with includeHashes) and fails with CONTENT_CONFLICT if the file changed since; omit it to add a new file, which fails with ENTRY_EXISTS if the path is taken. To change several files at once, leave out entryPath and pass writes, edits and removals: they are applied in one archive rewrite, all or nothing, each guarded by its own expectedEntryHash. To change a few lines of a text file, use mdz_edit_text (or edits here) instead of sending the whole file. manifest.json can\'t be written here; use mdz_update_manifest. Returns the changed paths, the new entry hash and post-write validation, including images that nothing references and references that don\'t resolve.`,
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description: 'Archive-relative path of the file to add or replace, for example images/chart.png or chapters/02-setup.md. Case-sensitive. Leave it out when you pass writes, edits or removals.',
        },
        ...CONTENT_PROPERTIES,
        expectedEntryHash: {
          type: 'string',
          description: 'Required to replace an existing file: its entryHash from your last read. Omit when adding a new file.',
        },
        writes: {
          type: 'array',
          description: `Batch: files to add or replace, each {entryPath, expectedEntryHash (to replace), and one of ${CONTENT_FORMS}}.`,
          items: {
            type: 'object',
            properties: {
              entryPath: { type: 'string', description: 'Archive-relative path. Case-sensitive.' },
              ...CONTENT_PROPERTIES,
              expectedEntryHash: { type: 'string', description: 'Required to replace an existing file; omit to add one.' },
            },
            required: ['entryPath'],
          },
        },
        edits: {
          type: 'array',
          description:
            'Batch: exact-text edits to text files, each {entryPath, oldText, newText, replaceAll, expectedEntryHash}, as in mdz_edit_text. Several edits to one file apply in order; give each the hash of the file as you read it.',
          items: {
            type: 'object',
            properties: {
              entryPath: { type: 'string', description: 'Archive-relative path of a UTF-8 text file. Case-sensitive.' },
              ...EDIT_PROPERTIES,
              expectedEntryHash: { type: 'string', description: 'The file\'s entryHash from your last read.' },
            },
            required: ['entryPath', 'oldText', 'newText', 'expectedEntryHash'],
          },
        },
        removals: {
          type: 'array',
          description: 'Batch: files to remove, each {entryPath, expectedEntryHash}. The entry point can\'t be removed.',
          items: {
            type: 'object',
            properties: {
              entryPath: { type: 'string', description: 'Archive-relative path. Case-sensitive.' },
              expectedEntryHash: { type: 'string', description: 'The file\'s entryHash from your last read.' },
            },
            required: ['entryPath', 'expectedEntryHash'],
          },
        },
      },
      required: ['archivePath'],
    },
  },
  {
    name: 'mdz_edit_text',
    description:
      'Change part of a text file inside an .mdz archive (Markdown, SVG, .drawio, CSS, JSON, ...) by replacing an exact piece of text, without sending the whole file. Prefer it for small changes; use mdz_write_entry to rewrite a whole file. oldText must appear exactly once, or the edit fails and says how many times it was found; set replaceAll to replace every occurrence. Line endings are matched sensibly: oldText written with LF also matches a file saved with CRLF, and newText takes the file\'s line endings (Markdown files are saved with LF, as on every write). Requires expectedEntryHash (from mdz_read_text or mdz_list_entries with includeHashes) and fails with CONTENT_CONFLICT if the file changed since. Every other file in the archive is kept byte-for-byte. manifest.json (use mdz_update_manifest) and binary files can\'t be edited. Returns the number of replacements, the new entryHash and post-write validation, including references that no longer resolve.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description: 'Archive-relative path of the text file to edit, for example index.md. Case-sensitive.',
        },
        ...EDIT_PROPERTIES,
        expectedEntryHash: {
          type: 'string',
          description: 'The file\'s entryHash from your last read.',
        },
      },
      required: ['archivePath', 'entryPath', 'oldText', 'newText', 'expectedEntryHash'],
    },
  },
  {
    name: 'mdz_update_manifest',
    description:
      'Change an existing archive\'s details in manifest.json: title, mode, entryPoint (the main document), description, author, language, license, version, keywords or cover. Only the fields you pass change; every other field, including ones this server doesn\'t know, is kept, and the modified time is updated. Pass null to remove an optional field. entryPoint must name a Markdown file in the archive. Requires expectedEntryHash: the entryHash of manifest.json from mdz_read_text or mdz_list_entries with includeHashes (omit it only if the archive has no manifest yet); fails with CONTENT_CONFLICT if it changed since. Returns the new manifest, its entryHash and post-write validation.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        expectedEntryHash: {
          type: 'string',
          description: 'entryHash of manifest.json from your last read.',
        },
        title: { type: 'string', description: 'Document title.' },
        mode: {
          type: 'string',
          enum: ['document', 'project'],
          description: '"document": one document, possibly split across several Markdown files. "project": several separate documents that link to each other.',
        },
        entryPoint: { type: 'string', description: 'Path of the Markdown document that opens first.' },
        description: { type: ['string', 'null'], description: 'One-sentence description, or null to remove it.' },
        author: { type: ['string', 'null'], description: 'Author name, or null to remove it.' },
        language: { type: ['string', 'null'], description: 'Language tag such as en or en-US, or null to remove it.' },
        license: { type: ['string', 'null'], description: 'SPDX license ID (for example CC-BY-4.0) or license URL, or null to remove it.' },
        version: { type: ['string', 'null'], description: 'The document\'s own version (not the format\'s), or null to remove it.' },
        keywords: { type: ['array', 'null'], items: { type: 'string' }, description: 'Keywords, or null to remove them.' },
        cover: { type: ['string', 'null'], description: 'Archive-relative path of a cover image in the archive, or null to remove it.' },
      },
      required: ['archivePath'],
    },
  },
  {
    name: 'mdz_validate',
    description:
      'Check an .mdz archive without changing it: format errors and warnings, links and images in the Markdown documents that point at nothing in the archive, and images that no document uses. Run it before handing a finished archive to someone, and fix what it reports. Returns isValid, errors, warnings, unresolvedReferences (images), unresolvedLinks and orphanedAssetPaths, plus the archive\'s entry point, mode and title.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
      },
      required: ['archivePath'],
    },
  },
  {
    name: 'mdz_remove_entry',
    description:
      'Remove a file from an .mdz archive, keeping every other file byte-for-byte. Requires expectedEntryHash (from mdz_read_text, mdz_read_image or mdz_list_entries with includeHashes) and fails with CONTENT_CONFLICT if the file changed since. manifest.json and the archive\'s entry point can\'t be removed. Returns the changed paths and post-write validation; check unresolvedReferences for links or images that pointed at the removed file.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description: 'Archive-relative path of the file to remove. Case-sensitive.',
        },
        expectedEntryHash: {
          type: 'string',
          description: 'The file\'s entryHash from your last read.',
        },
      },
      required: ['archivePath', 'entryPath', 'expectedEntryHash'],
    },
  },
  {
    name: 'mdz_list_entries',
    description:
      'List all non-directory entries inside an .mdz archive. Advanced inspection tool; start with mdz_review_document for default agent workflows. Set includeHashes to get each entry\'s entryHash, needed to change it with mdz_write_entry, mdz_edit_text or mdz_remove_entry (or, for manifest.json, mdz_update_manifest).',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        includeHashes: {
          type: 'boolean',
          description: 'Also return each entry\'s size and entryHash. Reads every entry, so it\'s slower on large archives. Defaults to false.',
        },
      },
      required: ['archivePath'],
    },
  },
  {
    name: 'mdz_search_text',
    description:
      'Search the text inside .mdz archives: one archive (archivePath), or every archive in a folder and its subfolders (folder). Use it directly for grep/find/search requests, and with folder for "which of my documents mention X": one call searches them all, so don\'t loop over archives with mdz_find_archives. Without archivePath or folder, searches every folder this server may use. In a folder search each match gives its archivePath, a damaged archive is skipped and listed instead of failing the search, and the result says if a limit stopped it early. Grep and file search can\'t see inside an .mdz, which is a ZIP file. To change what you find, edit each archive with mdz_edit_text.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path of one .mdz file to search. Leave it out to search a folder.',
        },
        folder: {
          type: 'string',
          description: 'Folder whose .mdz files (in it and its subfolders) to search, instead of archivePath. Absolute, or relative to the first folder this server may use. Skips hidden folders and node_modules, and doesn\'t follow links.',
        },
        maxResultsPerArchive: {
          type: 'number',
          description: 'Folder search: most matching lines from one archive, so one large archive can\'t fill maxResults. Defaults to 20 and is clamped to 1..1000.',
        },
        maxArchives: {
          type: 'number',
          description: 'Folder search: most archives to search. Defaults to 500 and is clamped to 1..5000.',
        },
        maxDepth: {
          type: 'number',
          description: 'Folder search: how many subfolder levels to search (0 = only the folder itself). Defaults to 6 and is clamped to 0..20.',
        },
        query: {
          type: 'string',
          description: 'Text or regular expression to search for inside archive text entries.',
        },
        caseSensitive: {
          type: 'boolean',
          description: 'Whether matching is case-sensitive. Defaults to false.',
        },
        regex: {
          type: 'boolean',
          description: 'Interpret query as a JavaScript regular expression. Defaults to false.',
        },
        maxResults: {
          type: 'number',
          description: 'Maximum number of matching lines to return, in all. Defaults to 100 and is clamped to 1..1000.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'mdz_read_text',
    description:
      'Read a UTF-8 text entry from an .mdz archive by archive-relative path. Advanced inspection tool; prefer mdz_review_document for first read.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description: 'Archive-relative path (for example: manifest.json or index.md).',
        },
      },
      required: ['archivePath', 'entryPath'],
    },
  },
  {
    name: 'mdz_read_image',
    description:
      // [mdzip-mcp] Description says how SVG, AVIF and ICO come back.
      'Read an image entry from an .mdz archive and return it directly as image content (no extraction required). PNG, JPEG, GIF and WebP come back as the image; SVG as its source text plus a PNG rendering; AVIF and ICO as a size note only. Advanced inspection tool.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description: 'Archive-relative image path (for example: images/diagram.png).',
        },
      },
      required: ['archivePath', 'entryPath'],
    },
  },
  {
    name: 'mdz_read_markdown_embedded_images',
    description:
      'Read markdown from an .mdz entry and embed archive images as data URLs directly in the markdown text. Prefer mdz_review_document for general review tasks.',
    inputSchema: {
      type: 'object',
      properties: {
        archivePath: {
          type: 'string',
          description: 'Absolute or workspace-relative path to the .mdz file.',
        },
        entryPath: {
          type: 'string',
          description:
            'Optional archive-relative markdown path. When omitted, the server resolves manifest-first canonical markdown.',
        },
      },
      required: ['archivePath'],
    },
  },
];

export async function handleToolCall(name: string, args: ToolArgs): Promise<ToolResult> {
  switch (name) {
    case 'mdz_review_document': {
      const archivePath = stringArg(args, 'archivePath');
      const bytes = await readArchiveBytes(archivePath);
      const archive = await MdzArchiveCore.open(bytes);

      const requestedEntryPath = optionalStringArg(args, 'entryPath');
      const context = await resolveReadContext(archive, requestedEntryPath);
      if (!archive.hasEntry(context.resolvedMarkdownPath)) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          `Markdown entry not found: ${context.resolvedMarkdownPath}`,
          'Call mdz_list_entries to inspect archive paths, then retry mdz_review_document with a valid markdown entry path.',
          listMarkdownPaths(archive)
        );
      }

      const markdown = await archive.readText(context.resolvedMarkdownPath);
      // Hash of the *canonical* entrypoint specifically (not just whatever was
      // requested) — this is what upsert_canonical_document actually writes to,
      // so it's the value callers must round-trip as expectedContentHash.
      const canonicalContentHash = context.canonicalEntrypointPath
        ? hashText(
            context.canonicalEntrypointPath === context.resolvedMarkdownPath
              ? markdown
              : await archive.readText(context.canonicalEntrypointPath)
          )
        : null;
      const maxImages = clampInteger(optionalNumberArg(args, 'maxImages') ?? 12, 1, 50);
      const referencedImages = await collectReferencedImages(
        archive,
        context.resolvedMarkdownPath,
        markdown,
        maxImages
      );

      const imageSummary = referencedImages.map((image) => ({
        path: image.path,
        mimeType: image.mimeType,
        bytes: image.bytes.byteLength,
        altText: image.alt,
      }));

      const content: ToolContent[] = [
        {
          type: 'text',
          text: JSON.stringify(
            {
              archivePath,
              requestedEntryPath: context.requestedEntryPath,
              resolvedMarkdownPath: context.resolvedMarkdownPath,
              canonicalEntrypointPath: context.canonicalEntrypointPath,
              canonicalContentHash,
              entrypointSource: context.entrypointSource,
              isCanonicalRead: context.isCanonicalRead,
              isAmbiguous: context.isAmbiguous,
              recommendedNextAction: context.recommendedNextAction,
              imageCount: referencedImages.length,
              maxImages,
              images: imageSummary,
            },
            null,
            2
          ),
        },
        {
          type: 'text',
          text: markdown,
        },
      ];

      // [mdzip-mcp] SVG comes back as source + PNG, AVIF/ICO as a note (see imageContent.ts).
      for (const image of referencedImages) {
        content.push(...(await imageEntryContent(image.path, image.mimeType, image.bytes)));
      }

      return { content };
    }

    case 'upsert_canonical_document': {
      const archivePath = stringArg(args, 'archivePath');
      const content = stringArg(args, 'content');
      const expectedContentHash = optionalStringArg(args, 'expectedContentHash');

      const bytes = await readArchiveBytes(archivePath);
      const archive = await MdzArchiveCore.open(bytes);
      const canonicalEntrypointPath = await resolveCanonicalEntrypointForWrite(archive);

      // Optimistic-concurrency guard: refuse to overwrite if the on-disk
      // canonical content no longer matches what the caller last read via
      // mdz_review_document. Without this, a write here silently clobbers
      // any edit made elsewhere (e.g. saved from the VS Code editor) between
      // that read and this write.
      const currentContent = await archive.readText(canonicalEntrypointPath);
      const currentContentHash = hashText(currentContent);
      if (!expectedContentHash) {
        throw toolError(
          'MISSING_EXPECTED_CONTENT_HASH',
          'expectedContentHash is required to write the canonical document.',
          `Call mdz_review_document to read the current canonical content, then retry upsert_canonical_document with expectedContentHash set to its canonicalContentHash (currently ${currentContentHash}).`
        );
      }
      if (currentContentHash !== expectedContentHash) {
        throw toolError(
          'CONTENT_CONFLICT',
          `The canonical document (${canonicalEntrypointPath}) has changed since it was last read. Expected content hash ${expectedContentHash}, found ${currentContentHash}.`,
          'Call mdz_review_document to re-read the current canonical content, reconcile your intended change against it, then retry upsert_canonical_document with the new canonicalContentHash as expectedContentHash.'
        );
      }

      const mutation = await MdzArchiveCore.addFile(bytes, canonicalEntrypointPath, content);
      const nextBytes = new Uint8Array(await mutation.blob.arrayBuffer());
      await writeFileAtomic(archivePath, nextBytes); // [mdzip-mcp]

      const validation = await MdzArchiveCore.validate(nextBytes);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                archivePath,
                canonicalEntrypointPath,
                changedPaths: [canonicalEntrypointPath],
                postWriteValidation: {
                  isValid: validation.isValid,
                  errors: validation.errors,
                  warnings: validation.warnings,
                },
              },
              null,
              2
            ),
          },
        ],
      };
    }

    case 'mdz_create_archive': {
      const archivePath = stringArg(args, 'archivePath').trim();
      if (path.extname(archivePath).toLowerCase() !== '.mdz') {
        throw toolError(
          'INVALID_ARCHIVE_PATH',
          `${archivePath} doesn't end in .mdz.`,
          'Retry mdz_create_archive with an archivePath ending in .mdz.'
        );
      }
      const overwrite = optionalBooleanArg(args, 'overwrite') ?? false;
      const existed = await pathExists(archivePath);
      if (existed && !overwrite) {
        throw archiveExistsError(archivePath);
      }

      const entries = await createArchiveFilesArg(args);
      const markdownPaths = entries.map((entry) => entry.path).filter((p) => MdzArchiveCore.isMarkdownFile(p));
      if (!markdownPaths.length) {
        throw toolError(
          'NO_MARKDOWN_ENTRIES',
          'files has no Markdown document (.md).',
          'Add the main document to files, for example {"path": "index.md", "content": "# Title\\n"}, and retry mdz_create_archive.'
        );
      }
      const entryPoint = resolveCreateEntryPoint(optionalStringArg(args, 'entryPoint'), markdownPaths);

      const modeArg = optionalStringArg(args, 'mode');
      if (modeArg !== undefined && modeArg !== 'document' && modeArg !== 'project') {
        throw toolError(
          'INVALID_MODE',
          `mode must be "document" or "project", not "${modeArg}".`,
          'Retry mdz_create_archive with mode "document" (one document, possibly in several files) or "project" (separate linked documents), or leave it out.'
        );
      }
      const mode = modeArg ?? 'document';
      const hints: string[] = [];
      if (!modeArg && markdownPaths.filter((p) => !isSupportMarkdown(p)).length > 1) {
        hints.push(
          'Several Markdown documents and no mode: written as mode "document" (one document split across files). If they are separate documents, recreate with mode "project" and overwrite true.'
        );
      }

      const entryText = entries.find((entry) => entry.path === entryPoint)?.content;
      const title =
        optionalStringArg(args, 'title') ??
        (typeof entryText === 'string' ? firstHeading(entryText) : undefined) ??
        path.basename(archivePath, path.extname(archivePath));

      let agentsGuide: 'added' | 'provided' | 'skipped' | 'unavailable';
      if (entries.some((entry) => entry.path.toLowerCase() === 'agents.md')) {
        agentsGuide = 'provided';
      } else if (optionalBooleanArg(args, 'includeAgentsGuide') === false) {
        agentsGuide = 'skipped';
      } else {
        const guide = await readAgentsGuide();
        if (guide) {
          entries.push({ path: 'AGENTS.md', content: guide });
          agentsGuide = 'added';
        } else {
          agentsGuide = 'unavailable';
        }
      }

      const packFiles: MdzPackInputFile[] = entries.map((entry) =>
        typeof entry.content === 'string' ? { path: entry.path, text: entry.content } : { path: entry.path, data: entry.content }
      );
      const built = await mutateArchive(() =>
        MdzPackagerCore.buildArchive(packFiles, title, {
          createIndex: false,
          mapFiles: false,
          filters: ['**/*', '*'],
          title,
          mode,
          entryPoint,
          description: optionalStringArg(args, 'description') ?? null,
          author: optionalStringArg(args, 'author') ?? null,
          language: optionalStringArg(args, 'language') ?? null,
        })
      );
      const skipped = Object.entries(built.warnings.skippedByReason ?? {});
      if (skipped.length) {
        throw toolError(
          'FILES_SKIPPED',
          `The archive wasn't written: some files would have been left out (${skipped.map(([reason, count]) => `${count} ${reason}`).join(', ')}).`,
          'Check the paths in files (archive-relative, forward slashes, no ".."), then retry mdz_create_archive.'
        );
      }

      const bytes = new Uint8Array(await built.blob.arrayBuffer());
      const validation = await postWriteValidation(bytes);
      if (!validation.isValid) {
        throw toolError(
          'ARCHIVE_INVALID',
          `The archive wasn't written: validation found errors: ${JSON.stringify(validation.errors)}`,
          'Fix what the errors name, then retry mdz_create_archive.'
        );
      }

      await fs.mkdir(path.dirname(path.resolve(archivePath)), { recursive: true });
      try {
        await writeFileAtomic(archivePath, bytes, { exclusive: !overwrite }); // [mdzip-mcp]
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw archiveExistsError(archivePath);
        }
        throw error;
      }

      const written = await MdzArchiveCore.open(bytes);
      const files = await Promise.all(
        written
          .listEntries()
          .filter((entry) => !entry.isDirectory && !samePath(entry.path, 'manifest.json'))
          .map(async (entry) => {
            const entryBytes = await written.readBytes(entry.path);
            return { path: entry.path, bytes: entryBytes.byteLength, entryHash: hashBytes(entryBytes) };
          })
      );

      const instructions = openingInstructions(archivePath);
      const result = jsonResult({
        archivePath,
        replaced: existed,
        entryPoint: built.resolvedEntryPoint,
        title,
        mode,
        agentsGuide,
        files,
        hints,
        packagingWarnings: built.warnings.messages ?? [],
        postWriteValidation: validation,
        // [mdzip-mcp] #1: how the recipient opens the file.
        viewer: { ...VIEWER_INFO, openingInstructions: instructions },
      });
      // The same guidance as plain text, after the JSON, for clients and models that skim it.
      result.content.push({ type: 'text', text: `How to open this file: ${instructions}` });
      return result;
    }

    case 'mdz_write_entry': {
      const archivePath = stringArg(args, 'archivePath');
      const batch = await batchChangesArg(args);
      if (batch) {
        const applied = await applyChanges(archivePath, batch);
        return jsonResult({
          archivePath,
          results: applied.outcomes,
          changedPaths: changedPathsOf(applied.mutation, applied.outcomes.map((outcome) => outcome.entryPath)),
          entryPoint: applied.mutation.resolvedEntryPoint,
          postWriteValidation: await postWriteValidation(applied.bytes),
        });
      }

      const entryPath = writableEntryPath(stringArg(args, 'entryPath'), 'mdz_write_entry');
      const applied = await applyChanges(archivePath, [
        {
          kind: 'write',
          entryPath,
          content: await entryContentArg(args),
          expectedEntryHash: optionalStringArg(args, 'expectedEntryHash'),
        },
      ]);
      const outcome = applied.outcomes[0];
      return jsonResult({
        archivePath,
        entryPath,
        created: outcome.action === 'created',
        entryHash: outcome.entryHash,
        bytes: outcome.bytes,
        changedPaths: changedPathsOf(applied.mutation, [entryPath]),
        entryPoint: applied.mutation.resolvedEntryPoint,
        postWriteValidation: await postWriteValidation(applied.bytes),
      });
    }

    case 'mdz_edit_text': {
      const archivePath = stringArg(args, 'archivePath');
      const request = editRequestArg(args, 'mdz_edit_text');
      const applied = await applyChanges(archivePath, [request], 'mdz_edit_text');
      const outcome = applied.outcomes[0];
      return jsonResult({
        archivePath,
        entryPath: outcome.entryPath,
        replacements: outcome.replacements,
        entryHash: outcome.entryHash,
        bytes: outcome.bytes,
        changedPaths: changedPathsOf(applied.mutation, [outcome.entryPath]),
        entryPoint: applied.mutation.resolvedEntryPoint,
        postWriteValidation: await postWriteValidation(applied.bytes),
      });
    }

    case 'mdz_remove_entry': {
      const archivePath = stringArg(args, 'archivePath');
      const entryPath = writableEntryPath(stringArg(args, 'entryPath'), 'mdz_remove_entry');
      const applied = await applyChanges(
        archivePath,
        [{ kind: 'remove', entryPath, expectedEntryHash: optionalStringArg(args, 'expectedEntryHash') }],
        'mdz_remove_entry'
      );
      const removedPath = applied.outcomes[0].entryPath;
      return jsonResult({
        archivePath,
        removedPath,
        changedPaths: changedPathsOf(applied.mutation, [removedPath]),
        entryPoint: applied.mutation.resolvedEntryPoint,
        postWriteValidation: await postWriteValidation(applied.bytes),
      });
    }

    case 'mdz_update_manifest': {
      const archivePath = stringArg(args, 'archivePath');
      const expectedEntryHash = optionalStringArg(args, 'expectedEntryHash');
      const updates = manifestUpdatesArg(args);

      const bytes = await readArchiveBytes(archivePath);
      const archive = await MdzArchiveCore.open(bytes);
      const manifestPath = findExistingPath(archive, 'manifest.json');
      if (manifestPath) {
        const current = hashBytes(await archive.readBytes(manifestPath));
        if (!expectedEntryHash) {
          throw toolError(
            'MISSING_EXPECTED_ENTRY_HASH',
            'expectedEntryHash is required to change manifest.json.',
            `Read manifest.json with mdz_read_text, then retry mdz_update_manifest with expectedEntryHash set to its entryHash (currently ${current}).`
          );
        }
        if (current !== expectedEntryHash) {
          throw toolError(
            'CONTENT_CONFLICT',
            `manifest.json has changed since it was last read. Expected entry hash ${expectedEntryHash}, found ${current}.`,
            'Read manifest.json again with mdz_read_text, check your change still applies, then retry mdz_update_manifest with its new entryHash.'
          );
        }
      } else if (expectedEntryHash) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          'The archive has no manifest.json, so there is nothing to match expectedEntryHash against.',
          'Retry mdz_update_manifest without expectedEntryHash to give the archive a manifest.'
        );
      }

      if (typeof updates.entryPoint === 'string') {
        const requested = MdzArchiveCore.normalizePath(updates.entryPoint.replace(/^\.\//, ''));
        const match = findExistingPath(archive, requested);
        if (!match || !MdzArchiveCore.isMarkdownFile(match) || MdzArchiveCore.entryPointError(match)) {
          throw toolError(
            'ENTRY_POINT_NOT_FOUND',
            `entryPoint ${updates.entryPoint} is not a Markdown file in the archive.`,
            'Retry mdz_update_manifest with entryPoint set to one of the Markdown paths listed here (paths are case-sensitive).',
            listMarkdownPaths(archive)
          );
        }
        updates.entryPoint = match;
      }
      if (typeof updates.cover === 'string') {
        updates.cover = MdzArchiveCore.normalizePath(updates.cover);
      }

      const nextManifest = MdzPackagerCore.updateManifest(await archive.readManifest(), updates);
      const mutation = await mutateArchive(() => MdzArchiveCore.updateFiles(bytes, [], [], { manifest: nextManifest }));
      const nextBytes = new Uint8Array(await mutation.blob.arrayBuffer());
      await writeFileAtomic(archivePath, nextBytes); // [mdzip-mcp]
      const written = await (await MdzArchiveCore.open(nextBytes)).readBytes('manifest.json');

      return jsonResult({
        archivePath,
        changedFields: Object.keys(updates),
        manifest: JSON.parse(new TextDecoder().decode(written)),
        entryHash: hashBytes(written),
        changedPaths: ['manifest.json'],
        entryPoint: mutation.resolvedEntryPoint,
        postWriteValidation: await postWriteValidation(nextBytes),
      });
    }

    case 'mdz_validate': {
      const archivePath = stringArg(args, 'archivePath');
      const bytes = await readArchiveBytes(archivePath);
      let archive: MdzArchiveCore;
      try {
        archive = await MdzArchiveCore.open(bytes);
      } catch (error) {
        return jsonResult({
          archivePath,
          isValid: false,
          errors: [`Not a readable MDZip archive: ${error instanceof Error ? error.message : String(error)}`],
          warnings: [],
        });
      }
      const manifest = await archive.readManifest().catch(() => null);
      const validation = await postWriteValidation(bytes);
      return jsonResult({
        archivePath,
        ...validation,
        entryPoint: await archive.resolveEntryPoint().catch(() => null),
        mode: await archive.resolveMode().catch(() => null),
        title: typeof manifest?.title === 'string' ? manifest.title : null,
        summary: validationSummary(validation),
      });
    }

    case 'mdz_list_entries': {
      const archivePath = stringArg(args, 'archivePath');
      const includeHashes = optionalBooleanArg(args, 'includeHashes') ?? false;
      const archive = await loadArchive(archivePath);

      const listed = archive
        .listEntries()
        .filter((entry) => !entry.isDirectory)
        .map(({ path, isMarkdown, isImage }) => ({ path, isMarkdown, isImage }));
      const entries = includeHashes
        ? await Promise.all(listed.map(async (entry) => {
            const entryBytes = await archive.readBytes(entry.path);
            return { ...entry, bytes: entryBytes.byteLength, entryHash: hashBytes(entryBytes) };
          }))
        : listed;

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(entries, null, 2),
          },
        ],
      };
    }

    case 'mdz_search_text': {
      const archivePath = stringArg(args, 'archivePath');
      const query = stringArg(args, 'query');
      const caseSensitive = optionalBooleanArg(args, 'caseSensitive') ?? false;
      const useRegex = optionalBooleanArg(args, 'regex') ?? false;
      const maxResults = clampInteger(optionalNumberArg(args, 'maxResults') ?? 100, 1, 1000);
      const archive = await loadArchive(archivePath);
      const matches = await searchArchiveText(archive, query, {
        caseSensitive,
        maxResults,
        regex: useRegex,
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                archivePath,
                query,
                caseSensitive,
                regex: useRegex,
                maxResults,
                matchCount: matches.length,
                truncated: matches.length >= maxResults,
                matches,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    case 'mdz_read_text': {
      const archivePath = stringArg(args, 'archivePath');
      const entryPath = stringArg(args, 'entryPath');
      const archive = await loadArchive(archivePath);
      const resolvedPath = findExistingPath(archive, entryPath);

      if (!resolvedPath) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          `Entry not found: ${entryPath}`,
          'Call mdz_list_entries to inspect valid paths, then retry mdz_read_text with one exact archive path.'
        );
      }

      const text = await archive.readText(resolvedPath);
      return {
        content: [
          {
            type: 'text',
            text,
          },
          {
            // After the text, so callers reading the first block still get just the file.
            type: 'text',
            text: JSON.stringify({ entryPath: resolvedPath, entryHash: hashBytes(await archive.readBytes(resolvedPath)) }),
          },
        ],
      };
    }

    case 'mdz_read_image': {
      const archivePath = stringArg(args, 'archivePath');
      const entryPath = stringArg(args, 'entryPath');
      const archive = await loadArchive(archivePath);
      const normalizedEntryPath = findExistingPath(archive, entryPath);

      if (!normalizedEntryPath) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          `Entry not found: ${entryPath}`,
          'Call mdz_list_entries to inspect valid paths, then retry mdz_read_image with a valid image path.'
        );
      }

      const ext = normalizedEntryPath.split('.').pop()?.toLowerCase() ?? '';
      const mimeType = MDZ_IMAGE_MIME_TYPES[ext];
      if (!mimeType) {
        throw toolError(
          'ENTRY_NOT_IMAGE',
          `Entry is not a recognized image type: ${entryPath}`,
          'Retry mdz_read_image with a supported image path (png, jpg, jpeg, gif, webp, svg, avif, ico).'
        );
      }

      const bytes = await archive.readBytes(normalizedEntryPath);

      return {
        content: [
          {
            type: 'text',
            text: `Loaded ${normalizedEntryPath} (${mimeType}, ${bytes.byteLength} bytes, entryHash ${hashBytes(bytes)}).`,
          },
          // [mdzip-mcp] SVG comes back as source + PNG, AVIF/ICO as a note (see imageContent.ts).
          ...(await imageEntryContent(normalizedEntryPath, mimeType, bytes)),
        ],
      };
    }

    case 'mdz_read_markdown_embedded_images': {
      const archivePath = stringArg(args, 'archivePath');
      const bytes = await readArchiveBytes(archivePath);
      const archive = await MdzArchiveCore.open(bytes);

      const requestedEntryPath = optionalStringArg(args, 'entryPath');
      const context = await resolveReadContext(archive, requestedEntryPath);

      if (!archive.hasEntry(context.resolvedMarkdownPath)) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          `Markdown entry not found: ${context.resolvedMarkdownPath}`,
          'Call mdz_list_entries to inspect archive paths, then retry with a valid markdown entry path.',
          listMarkdownPaths(archive)
        );
      }

      const markdown = await archive.readText(context.resolvedMarkdownPath);
      const rewritten = await rewriteMarkdownImagePathsToDataUrls(archive, context.resolvedMarkdownPath, markdown);

      return {
        content: [
          {
            type: 'text',
            text: rewritten,
          },
        ],
      };
    }

    default:
      throw toolError('UNKNOWN_TOOL', `Unknown tool: ${name}`, 'Retry with one of the advertised mdz_* tools.');
  }
}

async function resolveReadContext(
  archive: MdzArchiveCore,
  requestedEntryPath?: string
): Promise<ResolveContext> {
  const markdownPaths = listMarkdownPaths(archive);
  const canonicalEntrypointPath = await resolveCanonicalEntrypoint(archive);

  if (requestedEntryPath) {
    const requestedNormalized = MdzArchiveCore.normalizePath(requestedEntryPath);
    const requestedPath = findExistingPath(archive, requestedNormalized);
    if (!requestedPath || !MdzArchiveCore.isMarkdownFile(requestedPath)) {
      throw toolError(
        'INVALID_MARKDOWN_ENTRY_PATH',
        `Requested markdown entry is missing or not markdown: ${requestedEntryPath}`,
        'Retry mdz_review_document with a valid markdown path, or omit entryPath to let the server resolve manifest-first canonical markdown.',
        markdownPaths
      );
    }

    return {
      requestedEntryPath: requestedPath,
      resolvedMarkdownPath: requestedPath,
      canonicalEntrypointPath,
      entrypointSource: 'requested',
      isCanonicalRead: canonicalEntrypointPath
        ? samePath(requestedPath, canonicalEntrypointPath)
        : false,
      isAmbiguous: false,
      recommendedNextAction:
        'If you need to update canonical markdown, call upsert_canonical_document with archivePath and new content.',
    };
  }

  if (canonicalEntrypointPath) {
    return {
      requestedEntryPath: null,
      resolvedMarkdownPath: canonicalEntrypointPath,
      canonicalEntrypointPath,
      entrypointSource: 'manifest',
      isCanonicalRead: true,
      isAmbiguous: false,
      recommendedNextAction:
        'Call upsert_canonical_document to update canonical markdown, or use mdz_read_text for targeted non-canonical text entries.',
    };
  }

  if (markdownPaths.length === 1) {
    return {
      requestedEntryPath: null,
      resolvedMarkdownPath: markdownPaths[0],
      canonicalEntrypointPath: null,
      entrypointSource: 'fallback-single-markdown',
      isCanonicalRead: false,
      isAmbiguous: false,
      recommendedNextAction:
        'Set manifest.entryPoint to this markdown path for deterministic canonical behavior across tools and agents.',
    };
  }

  if (markdownPaths.length === 0) {
    throw toolError(
      'NO_MARKDOWN_ENTRIES',
      'Archive has no markdown entries to read.',
      'Add a markdown file to the archive (for example index.md), then retry mdz_review_document.',
      []
    );
  }

  throw toolError(
    'AMBIGUOUS_MARKDOWN_ENTRYPOINT',
    'Multiple markdown entries exist and no canonical manifest entrypoint could be resolved.',
    'Specify entryPath explicitly for this read, and set manifest.entryPoint to make future reads deterministic.',
    markdownPaths
  );
}

async function resolveCanonicalEntrypointForWrite(archive: MdzArchiveCore): Promise<string> {
  const markdownPaths = listMarkdownPaths(archive);
  const canonicalEntrypointPath = await resolveCanonicalEntrypoint(archive);

  if (canonicalEntrypointPath) {
    return canonicalEntrypointPath;
  }

  if (markdownPaths.length === 0) {
    throw toolError(
      'NO_MARKDOWN_ENTRIES',
      'Cannot update canonical markdown because the archive has no markdown entries.',
      'Add a markdown entry and set manifest.entryPoint, then retry upsert_canonical_document.'
    );
  }

  if (markdownPaths.length > 1) {
    throw toolError(
      'AMBIGUOUS_CANONICAL_ENTRYPOINT',
      'Cannot update canonical markdown because manifest.entryPoint is missing or invalid and multiple markdown entries exist.',
      'Set manifest.entryPoint to the canonical markdown path, then retry upsert_canonical_document.',
      markdownPaths
    );
  }

  throw toolError(
    'MISSING_CANONICAL_ENTRYPOINT',
    'Cannot update canonical markdown because manifest.entryPoint is missing.',
    `Set manifest.entryPoint to "${markdownPaths[0]}" and retry upsert_canonical_document.`,
    markdownPaths
  );
}

async function resolveCanonicalEntrypoint(archive: MdzArchiveCore): Promise<string | null> {
  const manifest = await archive.readManifest();
  const manifestEntryPoint = typeof manifest?.entryPoint === 'string' ? manifest.entryPoint.trim() : '';
  if (!manifestEntryPoint) {
    return null;
  }

  const normalized = MdzArchiveCore.normalizePath(manifestEntryPoint);
  const resolvedPath = findExistingPath(archive, normalized);
  if (!resolvedPath) {
    return null;
  }
  if (!MdzArchiveCore.isMarkdownFile(resolvedPath)) {
    return null;
  }

  return resolvedPath;
}

async function loadArchive(archivePath: string): Promise<MdzArchiveCore> {
  const bytes = await readArchiveBytes(archivePath);
  return MdzArchiveCore.open(bytes);
}

/** Reads an existing archive. A missing one points the agent to mdz_create_archive, not a zip script. */
async function readArchiveBytes(archivePath: string): Promise<Buffer> {
  try {
    return await fs.readFile(archivePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw toolError(
        'ARCHIVE_NOT_FOUND',
        `No .mdz at ${archivePath} (resolved to ${path.resolve(archivePath)}).`,
        'Check the path. To start a new .mdz, call mdz_create_archive with its files. Don\'t build one with zip tools or a script.'
      );
    }
    throw error;
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function archiveExistsError(archivePath: string): MdzToolError {
  return toolError(
    'ARCHIVE_EXISTS',
    `${archivePath} already exists.`,
    'To change it, use mdz_write_entry, mdz_remove_entry or upsert_canonical_document. To replace the whole file, ask the user first, then retry mdz_create_archive with overwrite true.'
  );
}

type NewArchiveEntry = { path: string; content: string | Uint8Array };

/** The files argument of mdz_create_archive: valid, unique paths, each with exactly one content form. */
async function createArchiveFilesArg(args: ToolArgs): Promise<NewArchiveEntry[]> {
  const raw = args?.files;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw toolError(
      'MISSING_FILES',
      'files must be a non-empty list of {path, content | sourcePath | contentBase64}.',
      'Retry mdz_create_archive with files holding at least one Markdown document, for example [{"path": "index.md", "content": "# Title\\n"}].'
    );
  }
  const entries: NewArchiveEntry[] = [];
  for (const [index, item] of raw.entries()) {
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
    const rawPath = typeof record?.path === 'string' ? record.path.trim() : '';
    if (!record || !rawPath) {
      throw toolError(
        'INVALID_FILE_ITEM',
        `files[${index}] needs a path and its content.`,
        'Give every item in files a path plus one of content, sourcePath or contentBase64, then retry mdz_create_archive.'
      );
    }
    if (samePath(MdzArchiveCore.normalizePath(rawPath), 'manifest.json')) {
      throw toolError(
        'MANIFEST_NOT_WRITABLE',
        'manifest.json is written for you and can\'t be in files.',
        'Remove it from files and set title, mode, entryPoint, description, author or language instead.'
      );
    }
    const entryPath = writableEntryPath(rawPath, 'mdz_create_archive');
    const clash = entries.find((entry) => entry.path.toLowerCase() === entryPath.toLowerCase());
    if (clash) {
      throw toolError(
        'DUPLICATE_ENTRY_PATH',
        clash.path === entryPath
          ? `${entryPath} is in files more than once.`
          : `${clash.path} and ${entryPath} differ only in case, which breaks on case-insensitive systems.`,
        'Give each file one unique path, then retry mdz_create_archive.',
        [clash.path]
      );
    }
    entries.push({ path: entryPath, content: await entryContentArg(record, 'mdz_create_archive', `files[${index}] (${entryPath})`) });
  }
  return entries;
}

/** Root-level support files that aren't the document itself (§ entry point discovery). */
function isSupportMarkdown(entryPath: string): boolean {
  return ['agents.md', 'readme.md', 'license.md', 'changelog.md'].includes(entryPath.toLowerCase());
}

/** The main document of a new archive: the one named, else index.md, else the only content document. */
function resolveCreateEntryPoint(requested: string | undefined, markdownPaths: string[]): string {
  if (requested) {
    const normalized = MdzArchiveCore.normalizePath(requested);
    const match = markdownPaths.find((p) => p === normalized);
    if (!match) {
      throw toolError(
        'ENTRY_POINT_NOT_FOUND',
        `entryPoint ${requested} is not one of the Markdown files in files.`,
        'Retry mdz_create_archive with entryPoint set to one of the Markdown paths in files, or leave it out.',
        markdownPaths
      );
    }
    return match;
  }
  if (markdownPaths.includes('index.md')) {
    return 'index.md';
  }
  const content = markdownPaths.filter((p) => !isSupportMarkdown(p));
  if (content.length === 1) {
    return content[0];
  }
  if (markdownPaths.length === 1) {
    return markdownPaths[0];
  }
  throw toolError(
    'ENTRY_POINT_REQUIRED',
    'files has several Markdown documents and none is index.md, so the main document is unclear.',
    'Retry mdz_create_archive with entryPoint set to the document that should open first.',
    markdownPaths
  );
}

function firstHeading(markdown: string): string | undefined {
  const match = markdown.match(/^#[ \t]+(.+?)[ \t#]*$/m);
  return match?.[1].trim() || undefined;
}

/**
 * The standard AGENTS.md, from @mdzip/core-js, naming this server as what added it.
 * [mdzip-mcp] Differs from mdzip-vscode, which names the extension.
 */
async function readAgentsGuide(): Promise<string | null> {
  return agentsGuideMarkdown({
    addedBy: 'The [MDZip MCP server](https://mdzip.org/mcp) added this file when an AI agent created this archive',
    mcpSetupHint:
      'To set one up, see https://mdzip.org/mcp: the standalone server runs with `npx -y @mdzip/mcp-server` and has plugins for Claude, Codex, Gemini CLI and others.',
  });
}

function listMarkdownPaths(archive: MdzArchiveCore): string[] {
  return archive
    .listEntries()
    .filter((entry) => !entry.isDirectory)
    .map((entry) => entry.path)
    .filter((entryPath) => MdzArchiveCore.isMarkdownFile(entryPath))
    .filter((entryPath, index, values) => values.indexOf(entryPath) === index)
    .sort((a, b) => a.localeCompare(b));
}

function findExistingPath(archive: MdzArchiveCore, archivePath: string): string | undefined {
  const entry = archive.findEntry(archivePath);
  if (!entry || entry.dir) {
    return undefined;
  }
  return MdzArchiveCore.normalizePath(entry.name);
}

function stringArg(args: ToolArgs, key: string): string {
  const value = args?.[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw toolError(
      'MISSING_REQUIRED_ARGUMENT',
      `Missing required string argument: ${key}`,
      `Retry the tool call and provide a non-empty string for ${key}.`
    );
  }
  return value;
}

function optionalStringArg(args: ToolArgs, key: string): string | undefined {
  const value = args?.[key];
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function optionalNumberArg(args: ToolArgs, key: string): number | undefined {
  const value = args?.[key];
  if (typeof value !== 'number' || Number.isNaN(value)) {
    return undefined;
  }
  return value;
}

function optionalBooleanArg(args: ToolArgs, key: string): boolean | undefined {
  const value = args?.[key];
  return typeof value === 'boolean' ? value : undefined;
}

function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** entryHash: the SHA-256 of an entry's bytes, used to guard replacements and removals. */
function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function jsonResult(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

/** An entry path a write tool may touch: valid (§5.4), a file, and not manifest.json. */
function writableEntryPath(rawPath: string, toolName: string): string {
  const entryPath = MdzArchiveCore.normalizePath(rawPath.trim());
  const problem = MdzArchiveCore.pathProblem(entryPath);
  if (problem || entryPath.endsWith('/')) {
    throw toolError(
      'INVALID_ENTRY_PATH',
      problem ? `${rawPath}: ${problem.message} (${problem.code})` : `${rawPath} is a folder, not a file.`,
      `Retry ${toolName} with an archive-relative file path such as images/chart.png: forward slashes, no leading slash, no "..".`
    );
  }
  if (samePath(entryPath, 'manifest.json')) {
    throw toolError(
      'MANIFEST_NOT_WRITABLE',
      'manifest.json can\'t be written or removed with this tool.',
      'Leave the manifest to MDZip tools; it is refreshed automatically on every write.'
    );
  }
  return entryPath;
}

/**
 * Exactly one of content (text), sourcePath (a file on disk), contentBase64, contentBlock
 * (another tool's content block, passed through) or contentBytes.
 */
async function entryContentArg(args: ToolArgs, toolName = 'mdz_write_entry', label?: string): Promise<string | Uint8Array> {
  const text = typeof args?.content === 'string' ? args.content : undefined;
  const sourcePath = optionalStringArg(args, 'sourcePath');
  const base64 = optionalStringArg(args, 'contentBase64');
  const block = args?.contentBlock ?? undefined;
  const byteList = args?.contentBytes ?? undefined;
  const given = [text, sourcePath, base64, block, byteList].filter((value) => value !== undefined).length;
  const prefix = label ? `${label}: ` : '';
  if (given !== 1) {
    throw toolError(
      given === 0 ? 'MISSING_CONTENT' : 'AMBIGUOUS_CONTENT',
      prefix + (given === 0 ? 'No content given.' : 'Give the content in only one form.'),
      `Retry ${toolName} with exactly one of ${CONTENT_FORMS}.`
    );
  }
  if (text !== undefined) {
    return text;
  }
  if (sourcePath !== undefined) {
    return readSourceFile(sourcePath, 'sourcePath', prefix, toolName);
  }
  if (base64 !== undefined) {
    return decodeBase64(base64, 'contentBase64', prefix, toolName);
  }
  if (byteList !== undefined) {
    if (!Array.isArray(byteList) || byteList.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw toolError('INVALID_CONTENT_BYTES', `${prefix}contentBytes must be a list of integers from 0 to 255.`, `Fix contentBytes and retry ${toolName}.`);
    }
    return Uint8Array.from(byteList as number[]);
  }
  return contentBlockBytes(block, prefix, toolName);
}

async function readSourceFile(sourcePath: string, field: string, prefix: string, toolName: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await fs.readFile(sourcePath));
  } catch (error) {
    throw toolError(
      'SOURCE_NOT_READABLE',
      `${prefix}Can't read ${field} ${sourcePath}: ${error instanceof Error ? error.message : String(error)}`,
      `Retry ${toolName} with the absolute path of an existing file, or pass the content inline.`
    );
  }
}

/** Standard base64, with or without a data: URL prefix. */
function decodeBase64(value: string, field: string, prefix: string, toolName: string): Uint8Array {
  const dataUrl = value.match(/^data:[^,]*;base64,/i);
  const base64 = (dataUrl ? value.slice(dataUrl[0].length) : value).replace(/\s+/g, '');
  const decoded = Buffer.from(base64, 'base64');
  if (decoded.toString('base64').replace(/=+$/, '') !== base64.replace(/=+$/, '')) {
    throw toolError('INVALID_BASE64', `${prefix}${field} is not valid base64.`, `Retry ${toolName} with standard base64, or use sourcePath for a file on disk.`);
  }
  return new Uint8Array(decoded);
}

/**
 * [mdzip-mcp] #2: an MCP content block as another tool returned it, so binary content can be
 * passed along without the agent decoding it or saving a temp file. A resource_link's file:
 * URI was checked against the allowed folders before the handler runs (roots.ts).
 */
async function contentBlockBytes(block: unknown, prefix: string, toolName: string): Promise<string | Uint8Array> {
  const record = block && typeof block === 'object' && !Array.isArray(block) ? (block as Record<string, unknown>) : undefined;
  const unsupported = (detail: string) =>
    toolError(
      'UNSUPPORTED_CONTENT_BLOCK',
      `${prefix}contentBlock ${detail}.`,
      `Pass an image, audio, text or resource block exactly as the other tool returned it, or a resource_link with a file: URI. For anything else, retry ${toolName} with contentBase64 or sourcePath.`
    );
  if (!record || typeof record.type !== 'string') {
    throw unsupported('must be an MCP content block object with a type');
  }
  switch (record.type) {
    case 'image':
    case 'audio':
      if (typeof record.data !== 'string') {
        throw unsupported(`of type ${record.type} has no data`);
      }
      return decodeBase64(record.data, 'contentBlock.data', prefix, toolName);
    case 'text':
      if (typeof record.text !== 'string') {
        throw unsupported('of type text has no text');
      }
      return record.text;
    case 'resource': {
      const resource = record.resource && typeof record.resource === 'object' ? (record.resource as Record<string, unknown>) : undefined;
      if (typeof resource?.blob === 'string') {
        return decodeBase64(resource.blob, 'contentBlock.resource.blob', prefix, toolName);
      }
      if (typeof resource?.text === 'string') {
        return resource.text;
      }
      throw unsupported('of type resource has neither resource.blob nor resource.text');
    }
    case 'resource_link': {
      const uri = typeof record.uri === 'string' ? record.uri : '';
      if (!/^file:/i.test(uri)) {
        throw toolError(
          'UNSUPPORTED_CONTENT_BLOCK',
          `${prefix}contentBlock is a resource_link to ${uri || 'no URI'}, which this server can't fetch; it reads only file: links.`,
          'Read the resource with the tool or server that owns it and pass the result as contentBlock, or save it to disk and use sourcePath.'
        );
      }
      let filePath: string;
      try {
        filePath = fileURLToPath(uri);
      } catch {
        throw toolError('INVALID_FILE_URI', `${prefix}contentBlock.uri ${uri} is not a file: URI this server can read.`, 'Pass a file: URI of a local file, or use sourcePath.');
      }
      return readSourceFile(filePath, 'contentBlock.uri', prefix, toolName);
    }
    default:
      throw unsupported(`has type ${record.type}, which holds no file content`);
  }
}

/**
 * Replacing or removing an entry requires the hash the caller last read, so a
 * change made since (by the editor, another agent, a person) isn't silently lost.
 * For a Markdown entry the canonicalContentHash from mdz_review_document is
 * accepted too.
 */
async function checkEntryHash(
  archive: MdzArchiveCore,
  entryPath: string,
  expectedEntryHash: string | undefined,
  toolName: string
): Promise<void> {
  const entryBytes = await archive.readBytes(entryPath);
  const currentHash = hashBytes(entryBytes);
  const accepted = new Set([currentHash]);
  if (MdzArchiveCore.isMarkdownFile(entryPath)) {
    accepted.add(hashText(await archive.readText(entryPath)));
  }
  if (!expectedEntryHash) {
    throw toolError(
      toolName === 'mdz_write_entry' ? 'ENTRY_EXISTS' : 'MISSING_EXPECTED_ENTRY_HASH',
      toolName === 'mdz_write_entry'
        ? `${entryPath} already exists. Replacing it requires expectedEntryHash.`
        : `expectedEntryHash is required to remove ${entryPath}.`,
      `Read the file first (mdz_read_text or mdz_read_image) and check it's the one you mean, then retry ${toolName} with expectedEntryHash set to its entryHash (currently ${currentHash}).`
    );
  }
  if (!accepted.has(expectedEntryHash)) {
    throw toolError(
      'CONTENT_CONFLICT',
      `${entryPath} has changed since it was last read. Expected entry hash ${expectedEntryHash}, found ${currentHash}.`,
      `Read ${entryPath} again, reconcile your change with what is there now, then retry ${toolName} with its new entryHash.`
    );
  }
}

// [mdzip-mcp] Batch writes (#3) and exact-text edits (#5) share one pipeline with single
// writes and removals: every change is checked first, then applied in one updateFiles call,
// so the archive is rewritten once and nothing is written if any change is refused.

type ChangeRequest =
  | { kind: 'write'; entryPath: string; content: string | Uint8Array; expectedEntryHash?: string; label?: string }
  | { kind: 'edit'; entryPath: string; oldText: string; newText: string; replaceAll: boolean; expectedEntryHash?: string; label?: string }
  | { kind: 'remove'; entryPath: string; expectedEntryHash?: string; label?: string };

type ChangeOutcome = {
  entryPath: string;
  action: 'created' | 'replaced' | 'edited' | 'removed';
  replacements?: number;
  entryHash?: string;
  bytes?: number;
};

/** The writes, edits and removals lists of mdz_write_entry, or undefined for a single write. */
async function batchChangesArg(args: ToolArgs): Promise<ChangeRequest[] | undefined> {
  const lists = ['writes', 'edits', 'removals'] as const;
  if (!lists.some((key) => args?.[key] !== undefined)) {
    return undefined;
  }
  const single = ['entryPath', 'content', 'sourcePath', 'contentBase64', 'contentBlock', 'contentBytes', 'expectedEntryHash'].filter(
    (key) => args?.[key] !== undefined
  );
  if (single.length) {
    throw toolError(
      'AMBIGUOUS_CHANGES',
      `Give either one file (entryPath and its content) or the lists writes, edits and removals, not both (found ${single.join(', ')}).`,
      'Move the single file into writes as {entryPath, content, expectedEntryHash}, then retry mdz_write_entry.'
    );
  }
  const requests: ChangeRequest[] = [];
  for (const key of lists) {
    const raw = args?.[key];
    if (raw === undefined) {
      continue;
    }
    if (!Array.isArray(raw)) {
      throw toolError('INVALID_CHANGES', `${key} must be a list.`, `Retry mdz_write_entry with ${key} as a list of objects.`);
    }
    for (const [index, item] of raw.entries()) {
      const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : undefined;
      const rawPath = typeof record?.entryPath === 'string' ? record.entryPath : '';
      const label = `${key}[${index}]${rawPath ? ` (${rawPath})` : ''}`;
      if (!record || !rawPath.trim()) {
        throw toolError('INVALID_CHANGES', `${label} needs an entryPath.`, 'Give every item an entryPath, then retry mdz_write_entry.');
      }
      const entryPath = writableEntryPath(rawPath, 'mdz_write_entry');
      const expectedEntryHash = optionalStringArg(record, 'expectedEntryHash');
      if (key === 'writes') {
        requests.push({ kind: 'write', entryPath, content: await entryContentArg(record, 'mdz_write_entry', label), expectedEntryHash, label });
      } else if (key === 'edits') {
        requests.push({ ...editRequestArg(record, 'mdz_write_entry', label), label });
      } else {
        requests.push({ kind: 'remove', entryPath, expectedEntryHash, label });
      }
    }
  }
  if (!requests.length) {
    throw toolError('MISSING_CHANGES', 'writes, edits and removals are all empty.', 'Retry mdz_write_entry with at least one change.');
  }
  return requests;
}

/** oldText, newText and replaceAll of mdz_edit_text or one item of edits. */
function editRequestArg(record: ToolArgs, toolName: string, label?: string): Extract<ChangeRequest, { kind: 'edit' }> {
  const prefix = label ? `${label}: ` : '';
  const entryPath = writableEntryPath(stringArg(record, 'entryPath'), toolName);
  const oldText = record?.oldText;
  const newText = record?.newText;
  if (typeof oldText !== 'string' || oldText === '') {
    throw toolError('MISSING_OLD_TEXT', `${prefix}oldText must be the non-empty text to replace.`, `Copy the exact text from the file into oldText and retry ${toolName}.`);
  }
  if (typeof newText !== 'string') {
    throw toolError('MISSING_NEW_TEXT', `${prefix}newText is required (an empty string deletes oldText).`, `Retry ${toolName} with newText.`);
  }
  return {
    kind: 'edit',
    entryPath,
    oldText,
    newText,
    replaceAll: optionalBooleanArg(record, 'replaceAll') ?? false,
    expectedEntryHash: optionalStringArg(record, 'expectedEntryHash'),
  };
}

/** Prefixes a tool error with the batch item it came from. */
async function forItem<T>(label: string | undefined, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (label && error instanceof MdzToolError) {
      throw new MdzToolError({ ...error.payload, message: `${label}: ${error.payload.message}` });
    }
    throw error;
  }
}

async function applyChanges(
  archivePath: string,
  requests: ChangeRequest[],
  toolName = 'mdz_write_entry'
): Promise<{ bytes: Uint8Array; mutation: Awaited<ReturnType<typeof MdzArchiveCore.updateFiles>>; outcomes: ChangeOutcome[] }> {
  const bytes = await readArchiveBytes(archivePath);
  const archive = await MdzArchiveCore.open(bytes);

  // One kind of change per file; several edits to one file are fine and apply in order.
  const kinds = new Map<string, Set<string>>();
  for (const request of requests) {
    const key = request.entryPath.normalize('NFC');
    const seen = kinds.get(key) ?? new Set<string>();
    if (seen.size && (request.kind !== 'edit' || !seen.has('edit') || seen.size > 1)) {
      throw toolError(
        'DUPLICATE_ENTRY_PATH',
        `${request.entryPath} is changed more than once (${[...seen, request.kind].join(' and ')}).`,
        `Give each file one change: one write, one removal, or a list of edits. Then retry ${toolName}.`,
        [request.entryPath]
      );
    }
    seen.add(request.kind);
    kinds.set(key, seen);
  }

  const entryPoint = await resolveCanonicalEntrypoint(archive);
  const writes: Array<{ path: string; content: string | Uint8Array }> = [];
  const removals: string[] = [];
  const outcomes: ChangeOutcome[] = [];
  const edited = new Map<string, { text: string; outcome: ChangeOutcome }>();

  for (const request of requests) {
    await forItem(request.label, async () => {
      const existingPath = findExistingPath(archive, request.entryPath);
      const caseOnlyMatch = existingPath ? null : archive.findCaseOnlyMatch(request.entryPath);

      if (request.kind === 'write') {
        if (caseOnlyMatch) {
          throw toolError(
            'ENTRY_PATH_CASE_MISMATCH',
            `The archive has "${caseOnlyMatch}", which differs from "${request.entryPath}" only in case. Paths in an archive are case-sensitive, so writing would add a second file.`,
            `Retry ${toolName} with entryPath "${caseOnlyMatch}" to replace that file, or choose a different name.`,
            [caseOnlyMatch]
          );
        }
        if (existingPath) {
          await checkEntryHash(archive, existingPath, request.expectedEntryHash, 'mdz_write_entry');
        } else if (request.expectedEntryHash) {
          throw toolError(
            'ENTRY_NOT_FOUND',
            `Entry not found: ${request.entryPath}. expectedEntryHash was given, so a replacement was intended, but there is nothing to replace.`,
            'Call mdz_list_entries to find the file you meant, or omit expectedEntryHash to add a new file at this path.'
          );
        }
        writes.push({ path: request.entryPath, content: request.content });
        outcomes.push({ entryPath: request.entryPath, action: existingPath ? 'replaced' : 'created' });
        return;
      }

      if (!existingPath) {
        throw toolError(
          'ENTRY_NOT_FOUND',
          `Entry not found: ${request.entryPath}${caseOnlyMatch ? ` (the archive has "${caseOnlyMatch}"; paths are case-sensitive)` : ''}.`,
          `Call mdz_list_entries to inspect valid paths, then retry ${toolName} with one exact archive path.`,
          caseOnlyMatch ? [caseOnlyMatch] : undefined
        );
      }
      await checkEntryHash(archive, existingPath, request.expectedEntryHash, request.kind === 'remove' ? 'mdz_remove_entry' : 'mdz_edit_text');

      if (request.kind === 'remove') {
        if (entryPoint && samePath(entryPoint, existingPath)) {
          throw toolError(
            'ENTRY_IS_ENTRY_POINT',
            `${existingPath} is the archive's entry point (its main document) and can't be removed.`,
            'Leave it in place, or replace its content with mdz_write_entry or upsert_canonical_document. To make another document the main one, use mdz_update_manifest first.'
          );
        }
        removals.push(existingPath);
        outcomes.push({ entryPath: existingPath, action: 'removed' });
        return;
      }

      let state = edited.get(existingPath);
      if (!state) {
        state = { text: decodeEditableText(await archive.readBytes(existingPath), existingPath, toolName), outcome: { entryPath: existingPath, action: 'edited', replacements: 0 } };
        edited.set(existingPath, state);
        outcomes.push(state.outcome);
      }
      const result = applyTextEdit(state.text, request, toolName);
      state.text = result.text;
      state.outcome.replacements = (state.outcome.replacements ?? 0) + result.count;
    });
  }
  for (const [entryPath, state] of edited) {
    // Bytes, so a non-Markdown file keeps its line endings and BOM. (core-js saves Markdown with LF either way.)
    writes.push({ path: entryPath, content: new Uint8Array(Buffer.from(state.text, 'utf8')) });
  }

  const mutation = await mutateArchive(() => MdzArchiveCore.updateFiles(bytes, writes, removals));
  const nextBytes = new Uint8Array(await mutation.blob.arrayBuffer());
  await writeFileAtomic(archivePath, nextBytes); // [mdzip-mcp]

  const written = await MdzArchiveCore.open(nextBytes);
  for (const outcome of outcomes) {
    if (outcome.action !== 'removed') {
      const entryBytes = await written.readBytes(outcome.entryPath);
      outcome.entryHash = hashBytes(entryBytes);
      outcome.bytes = entryBytes.byteLength;
    }
  }
  return { bytes: nextBytes, mutation, outcomes };
}

/** A text entry's content for an edit; binary files are refused. Keeps a BOM so it survives the edit. */
function decodeEditableText(bytes: Uint8Array, entryPath: string, toolName: string): string {
  const notText = () =>
    toolError(
      'ENTRY_NOT_TEXT',
      `${entryPath} is a binary file, not UTF-8 text, so it can't be edited as text.`,
      `Replace the whole file with mdz_write_entry instead of ${toolName}.`
    );
  const mimeType = mimeTypeForImagePath(entryPath);
  if (mimeType && mimeType !== 'image/svg+xml') {
    throw notText();
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw notText();
  }
  if (text.includes('\u0000')) {
    throw notText();
  }
  return text;
}

/**
 * Replaces oldText in text: exactly one occurrence, or every one with replaceAll. An oldText
 * written with LF also matches a CRLF file (and the reverse); newText takes the file's line endings.
 */
function applyTextEdit(
  text: string,
  edit: { entryPath: string; oldText: string; newText: string; replaceAll: boolean },
  toolName: string
): { text: string; count: number } {
  const toLf = (value: string) => value.replace(/\r\n/g, '\n');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const withEol = (value: string) => toLf(value).replace(/\n/g, eol);
  const candidates = [edit.oldText];
  if (withEol(edit.oldText) !== edit.oldText) {
    candidates.push(withEol(edit.oldText));
  }
  const newText = withEol(edit.newText);

  for (const oldText of candidates) {
    const parts = text.split(oldText);
    const count = parts.length - 1;
    if (count === 0) {
      continue;
    }
    if (count > 1 && !edit.replaceAll) {
      throw toolError(
        'TEXT_NOT_UNIQUE',
        `oldText was found ${count} times in ${edit.entryPath}, so the edit could land in the wrong place. Nothing was changed.`,
        `Add surrounding text to oldText so it matches once, or set replaceAll to true to replace all ${count}. Then retry ${toolName}.`
      );
    }
    return { text: parts.join(newText), count };
  }
  throw toolError(
    'TEXT_NOT_FOUND',
    `oldText was not found in ${edit.entryPath}. Nothing was changed.`,
    `Read the file again with mdz_read_text, copy oldText exactly as it is there (spaces, punctuation and case included), then retry ${toolName}.`
  );
}

/** The manifest fields mdz_update_manifest may change; null removes an optional one. */
function manifestUpdatesArg(args: ToolArgs): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  const invalid = (field: string, expected: string) =>
    toolError('INVALID_MANIFEST_FIELD', `${field} must be ${expected}.`, `Fix ${field} and retry mdz_update_manifest.`);

  for (const field of ['title', 'mode', 'entryPoint']) {
    const value = args?.[field];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== 'string' || !value.trim()) {
      throw invalid(field, 'a non-empty string (it can be changed but not removed)');
    }
    updates[field] = value.trim();
  }
  if (updates.mode !== undefined && updates.mode !== 'document' && updates.mode !== 'project') {
    throw invalid('mode', '"document" or "project"');
  }
  for (const field of ['description', 'author', 'language', 'license', 'version', 'cover']) {
    const value = args?.[field];
    if (value === undefined) {
      continue;
    }
    if (value !== null && typeof value !== 'string') {
      throw invalid(field, 'a string, or null to remove it');
    }
    updates[field] = typeof value === 'string' && value.trim() ? value.trim() : null;
  }
  if (args?.keywords !== undefined) {
    const value = args.keywords;
    if (value !== null && (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))) {
      throw invalid('keywords', 'a list of strings, or null to remove them');
    }
    updates.keywords = Array.isArray(value) && value.length ? value.map((item: string) => item.trim()).filter(Boolean) : null;
  }
  if (!Object.keys(updates).length) {
    throw toolError(
      'MISSING_CHANGES',
      'No manifest field to change was given.',
      'Retry mdz_update_manifest with at least one of title, mode, entryPoint, description, author, language, license, version, keywords or cover.'
    );
  }
  return updates;
}

/** Run a core-js mutation, turning its coded errors into tool errors with a next step. */
async function mutateArchive<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'ERR_ENTRYPOINT_CHANGED') {
      throw toolError(
        'ENTRY_POINT_WOULD_CHANGE',
        message,
        'This change would make a different file the archive\'s main document. Use another path (for example in a subfolder), or ask the user to change the entry point.'
      );
    }
    if (code === 'ERR_MANIFEST_INVALID' || code === 'ERR_ENTRYPOINT_INVALID' || code === 'ERR_ENTRYPOINT_MISSING') {
      throw toolError('MANIFEST_INVALID', message, 'Nothing was written. Fix the manifest value the message names, then retry.');
    }
    if (typeof code === 'string' && code.startsWith('ERR_PATH')) {
      throw toolError('INVALID_ENTRY_PATH', message, 'Retry with an archive-relative file path: forward slashes, no leading slash, no "..".');
    }
    throw error;
  }
}

function changedPathsOf(mutation: { archivePaths: string[] }, paths: string[]): string[] {
  // Every write refreshes manifest.json (§6.3), so report it as changed too.
  return mutation.archivePaths.some((p) => samePath(p, 'manifest.json')) ? [...paths, 'manifest.json'] : paths;
}

async function postWriteValidation(bytes: Uint8Array) {
  const validation = await MdzArchiveCore.validate(bytes);
  // Every Markdown file, not just the entry point: an image used only by a
  // second document is still in use, and an agent told otherwise may delete it.
  const orphans = await MdzArchiveCore.findOrphanedAssets(bytes, { scanMode: 'all-markdown' });
  return {
    isValid: validation.isValid,
    errors: validation.errors,
    warnings: validation.warnings,
    // Images that no document references, and images that point at nothing.
    orphanedAssetPaths: orphans.orphanedAssetPaths,
    unresolvedReferences: orphans.unresolvedReferences,
    // [mdzip-mcp] #3: links to files that aren't in the archive.
    unresolvedLinks: await findUnresolvedLinks(await MdzArchiveCore.open(bytes)),
  };
}

function validationSummary(validation: Awaited<ReturnType<typeof postWriteValidation>>): string {
  const problems = [
    validation.errors.length && `${validation.errors.length} error(s)`,
    validation.warnings.length && `${validation.warnings.length} warning(s)`,
    validation.unresolvedReferences.length && `${validation.unresolvedReferences.length} image reference(s) that don't resolve`,
    validation.unresolvedLinks.length && `${validation.unresolvedLinks.length} link(s) that don't resolve`,
    validation.orphanedAssetPaths.length && `${validation.orphanedAssetPaths.length} image(s) nothing uses`,
  ].filter(Boolean);
  return problems.length ? `Found ${problems.join(', ')}.` : 'No problems found.';
}

type UnresolvedLink = { sourcePath: string; link: string; reason: 'not-found' | 'invalid-path' | 'outside-archive' };

// Inline links [text](target "title"), reference definitions [id]: target (not footnotes) and
// HTML <a href>; not images
// (findOrphanedAssets checks those), and not inside code.
const INLINE_LINK_RE = /(?<!!)\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const LINK_DEFINITION_RE = /^ {0,3}\[(?!\^)[^\]]+\]:\s*(<[^>]*>|\S+)/gm;
const HTML_HREF_RE = /<a\b[^>]*\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/**
 * Links in the archive's Markdown documents whose target isn't an entry, resolved as in spec
 * §9.3: relative to the linking file, fragment and query removed, each segment percent-decoded.
 * External URLs and same-document anchors are skipped. Links that climb above the archive
 * (§9.4, optional) are reported as outside-archive, since a recipient may not have those files.
 */
async function findUnresolvedLinks(archive: MdzArchiveCore): Promise<UnresolvedLink[]> {
  const unresolved: UnresolvedLink[] = [];
  const entries = archive.listEntries().filter((entry) => !entry.isDirectory);
  for (const entry of entries.filter((item) => item.isMarkdown)) {
    const markdown = stripCode(await archive.readText(entry.path));
    const targets = [
      ...[...markdown.matchAll(INLINE_LINK_RE)].map((match) => match[1]),
      ...[...markdown.matchAll(LINK_DEFINITION_RE)].map((match) => match[1]),
      ...[...markdown.matchAll(HTML_HREF_RE)].map((match) => match[1] ?? match[2] ?? match[3] ?? ''),
    ];
    for (const raw of targets) {
      const link = stripAngleBrackets(raw.trim());
      const reason = linkProblem(archive, entry.path, link);
      if (reason) {
        unresolved.push({ sourcePath: entry.path, link, reason });
      }
    }
  }
  return unresolved;
}

function linkProblem(archive: MdzArchiveCore, fromPath: string, link: string): UnresolvedLink['reason'] | undefined {
  if (!link || /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(link) || link.startsWith('//')) {
    return undefined; // External URL (§9.2).
  }
  const target = link.split('#')[0].split('?')[0];
  if (!target) {
    return undefined; // The document itself.
  }
  if (target.startsWith('/') || target.includes('\\') || target.endsWith('/')) {
    return 'invalid-path';
  }
  const stack = fromPath.split('/').slice(0, -1);
  for (const rawSegment of target.split('/')) {
    let segment: string;
    try {
      segment = decodeURIComponent(rawSegment);
    } catch {
      return 'invalid-path';
    }
    if (/[\/\\\u0000-\u001f]/.test(segment)) {
      return 'invalid-path';
    }
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (!stack.length) {
        return 'outside-archive';
      }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }
  return findExistingPath(archive, stack.join('/')) ? undefined : 'not-found';
}

/** Removes fenced code blocks and inline code, so links shown as code aren't checked. */
function stripCode(markdown: string): string {
  return markdown.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*$|(?![\s\S]))/gm, '').replace(/`+[^`\n]*`+/g, '');
}

function clampInteger(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (rounded < min) {
    return min;
  }
  if (rounded > max) {
    return max;
  }
  return rounded;
}

export async function searchArchiveText(
  archive: MdzArchiveCore,
  query: string,
  options: { caseSensitive: boolean; maxResults: number; regex: boolean }
): Promise<SearchMatch[]> {
  const matcher = createTextMatcher(query, options.caseSensitive, options.regex);
  const matches: SearchMatch[] = [];

  for (const entry of archive.listEntries()) {
    if (matches.length >= options.maxResults) {
      break;
    }
    if (entry.isDirectory) {
      continue;
    }

    const entryPath = MdzArchiveCore.normalizePath(entry.path);
    const text = await readEntryAsUtf8Text(archive, entryPath);
    if (text === undefined) {
      continue;
    }

    const lines = text.split(/\r\n|\r|\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (matches.length >= options.maxResults) {
        break;
      }

      const columnIndex = matcher(lines[index]);
      if (columnIndex === undefined) {
        continue;
      }

      matches.push({
        path: entryPath,
        lineNumber: index + 1,
        columnNumber: columnIndex + 1,
        snippet: truncateSnippet(lines[index]),
      });
    }
  }

  return matches;
}

export function createTextMatcher(
  query: string,
  caseSensitive: boolean,
  regex: boolean
): (line: string) => number | undefined {
  if (regex) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(query, caseSensitive ? '' : 'i');
    } catch (error) {
      throw toolError(
        'INVALID_REGEX',
        error instanceof Error ? error.message : String(error),
        'Retry mdz_search_text with a valid JavaScript regular expression, or set regex to false for literal text search.'
      );
    }

    return (line) => {
      const match = pattern.exec(line);
      return match?.index;
    };
  }

  const needle = caseSensitive ? query : query.toLocaleLowerCase();
  return (line) => {
    const haystack = caseSensitive ? line : line.toLocaleLowerCase();
    const index = haystack.indexOf(needle);
    return index >= 0 ? index : undefined;
  };
}

async function readEntryAsUtf8Text(archive: MdzArchiveCore, entryPath: string): Promise<string | undefined> {
  if (mimeTypeForImagePath(entryPath)) {
    return undefined;
  }

  try {
    const bytes = await archive.readBytes(entryPath);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.includes('\u0000')) {
      return undefined;
    }
    return text;
  } catch {
    return undefined;
  }
}

function truncateSnippet(line: string): string {
  const trimmed = line.trim();
  if (trimmed.length <= 240) {
    return trimmed;
  }
  return `${trimmed.slice(0, 237)}...`;
}

async function rewriteMarkdownImagePathsToDataUrls(
  archive: MdzArchiveCore,
  markdownPath: string,
  markdown: string
): Promise<string> {
  const imagePattern = /!\[([^\]]*)\]\(([^)]+)\)/g;

  const matches = Array.from(markdown.matchAll(imagePattern));
  if (matches.length === 0) {
    return markdown;
  }

  const replacements = new Map<string, string>();
  for (const match of matches) {
    const fullMatch = match[0];
    const alt = match[1];
    const rawTarget = (match[2] || '').trim();
    if (!rawTarget || isExternalTarget(rawTarget)) {
      continue;
    }

    const cleanTarget = stripQueryAndHash(stripAngleBrackets(rawTarget));
    const normalizedImagePath = resolveImageReferencePath(archive, markdownPath, cleanTarget);

    if (!normalizedImagePath) {
      continue;
    }

    const mimeType = mimeTypeForImagePath(normalizedImagePath);
    if (!mimeType) {
      continue;
    }
    const base64 = await archive.readBase64(normalizedImagePath);
    const dataUrl = `data:${mimeType};base64,${base64}`;
    replacements.set(fullMatch, `![${alt}](${dataUrl})`);
  }

  let rewritten = markdown;
  for (const [from, to] of replacements) {
    rewritten = rewritten.split(from).join(to);
  }
  return rewritten;
}

// Raw HTML <img src> tags aren't part of the markdown image syntax above, but
// authors use them for sizing/alignment control markdown can't express.
const HTML_IMG_TAG_RE = /<img\b[^>]*\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>/gi;
const HTML_IMG_ALT_RE = /\salt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

async function collectReferencedImages(
  archive: MdzArchiveCore,
  markdownPath: string,
  markdown: string,
  maxImages: number
): Promise<ReferencedImage[]> {
  const imagePattern = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const results: ReferencedImage[] = [];
  const seen = new Set<string>();

  const candidates: Array<{ alt: string; rawTarget: string }> = [];
  for (const match of markdown.matchAll(imagePattern)) {
    candidates.push({ alt: match[1] || '', rawTarget: (match[2] || '').trim() });
  }
  for (const match of markdown.matchAll(HTML_IMG_TAG_RE)) {
    const rawTarget = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    const altMatch = HTML_IMG_ALT_RE.exec(match[0]);
    const alt = altMatch ? (altMatch[1] ?? altMatch[2] ?? altMatch[3] ?? '') : '';
    candidates.push({ alt, rawTarget });
  }

  for (const { alt, rawTarget } of candidates) {
    if (results.length >= maxImages) {
      break;
    }

    if (!rawTarget || isExternalTarget(rawTarget)) {
      continue;
    }

    const cleanTarget = stripQueryAndHash(stripAngleBrackets(rawTarget));
    const normalizedPath = resolveImageReferencePath(archive, markdownPath, cleanTarget);
    if (!normalizedPath) {
      continue;
    }
    if (seen.has(normalizedPath)) {
      continue;
    }

    const mimeType = mimeTypeForImagePath(normalizedPath);
    if (!mimeType) {
      continue;
    }
    const bytes = await archive.readBytes(normalizedPath);
    results.push({ path: normalizedPath, mimeType, bytes, alt });
    seen.add(normalizedPath);
  }

  return results;
}

function resolveImageReferencePath(
  archive: MdzArchiveCore,
  markdownPath: string,
  target: string
): string | undefined {
  const normalizedTarget = target.replace(/\\/g, '/');
  const candidates = [normalizedTarget.replace(/^\.\//, '')];

  try {
    candidates.push(MdzArchiveCore.resolvePath(markdownPath, normalizedTarget));
  } catch {
    // Invalid relative targets are ignored by the preview/read helpers.
  }

  for (const candidate of candidates) {
    const resolved = findExistingPath(archive, candidate);
    if (!resolved || !mimeTypeForImagePath(resolved)) {
      continue;
    }
    return resolved;
  }

  return undefined;
}

function mimeTypeForImagePath(archivePath: string): string | undefined {
  const ext = archivePath.split('.').pop()?.toLowerCase() ?? '';
  return MDZ_IMAGE_MIME_TYPES[ext];
}

function stripQueryAndHash(target: string): string {
  return target.split('?')[0].split('#')[0];
}

function stripAngleBrackets(target: string): string {
  const match = target.match(/^<(.+)>$/);
  return match ? match[1].trim() : target;
}

function isExternalTarget(target: string): boolean {
  const normalized = target.replace(/\\/g, '/');
  if (/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(normalized)) {
    return true;
  }
  if (normalized.startsWith('//')) {
    return true;
  }
  if (normalized.startsWith('/')) {
    return true;
  }
  return false;
}

function toolError(
  code: string,
  message: string,
  nextAction: string,
  candidatePaths?: string[]
): MdzToolError {
  return new MdzToolError({
    code,
    message,
    nextAction,
    candidatePaths,
  });
}

export function toToolErrorResult(toolName: string, error: unknown): {
  isError: true;
  content: [{ type: 'text'; text: string }];
} {
  const payload: ToolErrorPayload =
    error instanceof MdzToolError
      ? error.payload
      : {
          code: 'INTERNAL_ERROR',
          message: error instanceof Error ? error.message : String(error),
          nextAction: `Retry ${toolName}. If the error persists, inspect the archive with mdz_list_entries and verify archivePath and entry paths.`,
        };

  return {
    isError: true,
    content: [
      {
        type: 'text',
        text: JSON.stringify({ error: payload }, null, 2),
      },
    ],
  };
}
