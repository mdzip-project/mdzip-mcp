# MDZip MCP Server

[![MDZip MCP server on Glama](https://glama.ai/mcp/servers/mdzip-project/mdzip-mcp/badges/score.svg)](https://glama.ai/mcp/servers/mdzip-project/mdzip-mcp)

A standalone [MCP](https://modelcontextprotocol.io/) server that lets AI tools read, search and edit MDZip (`.mdz`) documents: Markdown plus its images in one file. It runs locally over stdio and needs only Node.js 20 or later. You don't need VS Code, Obsidian or MDZip Studio.

It offers the same tools as the MCP server bundled with the [MDZip VS Code extension](https://github.com/mdzip-project/mdzip-vscode), plus tools to find archives, search a whole folder of them, edit part of a file, change several files at once, update an archive's details and validate it, and folder limits, a read-only mode and size limits.

## Set up a client

Most clients take this configuration:

```json
{
  "mcpServers": {
    "MDZip": {
      "command": "npx",
      "args": ["-y", "@mdzip/mcp-server"]
    }
  }
}
```

To run a build from source instead (`npm install`, then `npm run build`), use `"command": "node"` with `"args": ["<path to>/dist/mdzip-mcp-server.js"]`.

### Claude Desktop extension

Download [`mdzip.mcpb`](https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb) and install it in Claude Desktop: open **Settings → Desktop app → Extensions** and drag the file onto the page. Then click **Configure** on the extension and turn it on; it stays off until you do. Claude Desktop runs it with its own Node.js, so you don't need Node installed. When you install it, choose the folders it may use (Documents by default), whether it's read-only, and the size limit. You can change them later in the extension's settings.

Build it from source with `npm run build:mcpb` (writes `dist/mdzip.mcpb`, from [mcpb/manifest.json](mcpb/manifest.json)).

### Claude Code, Codex and ChatGPT plugin

This repo is also a plugin marketplace for Claude Code, Codex and the ChatGPT desktop app. The `mdzip` plugin ([plugin/](plugin/)) adds the server, pinned to the current release.

Claude Code:

```sh
claude plugin marketplace add mdzip-project/mdzip-mcp
claude plugin install mdzip@mdzip-project
```

Codex and the ChatGPT desktop app: on the app's **Plugins** page, click **Add** and add a plugin marketplace with `mdzip-project/mdzip-mcp` as the source (leave the Git ref as `main` and the sparse paths empty). Then install MDZip from the **Plugins** directory. Or from a terminal: `codex plugin marketplace add mdzip-project/mdzip-mcp`.

The plugin can't take `--root` or `--read-only`; for those, add the server yourself as above.

The Claude Code marketplace also has `mdzip-preview` ([preview/](preview/)), a mod that shows `.mdz` documents beside the chat in the Claude desktop app, rendered in its browser pane. It doesn't use the server; install it on its own or alongside:

```sh
claude plugin install mdzip-preview@mdzip-project
```

Then type `/mdz <file>` to open an `.mdz` file in the browser pane, or `/mdz <folder>` to pick one from a folder. See [preview/README.md](preview/README.md).

### Gemini CLI extension

This repo is also a Gemini CLI extension. It adds the server, pinned to the current release:

```sh
gemini extensions install https://github.com/mdzip-project/mdzip-mcp
```

Restart Gemini CLI afterwards. To get a new release, run `gemini extensions update mdzip`.

Like the plugin, the extension can't take `--root` or `--read-only`. For those, add the server to `~/.gemini/settings.json` yourself, using the configuration at the top of this section.

### Antigravity

Antigravity (the app, the `agy` CLI and the IDE) has its own `mdzip` plugin ([antigravity/](antigravity/)). It adds the server, pinned to the current release:

```sh
agy plugin install https://github.com/mdzip-project/mdzip-mcp/tree/main/antigravity
```

To add the server yourself instead (for `--root` or `--read-only`), run `agy mcp add MDZip npx -y @mdzip/mcp-server`, or add the configuration at the top of this section to `~/.gemini/config/mcp_config.json` (or `.agents/mcp_config.json` in a project). If you used the Gemini CLI extension, `agy plugin import gemini` brings it over.

### Limit it to folders

Add `--root <folder>` to restrict the server to files inside that folder. Repeat it for more folders:

```json
"args": ["-y", "@mdzip/mcp-server", "--root", "/Users/me/Documents/notes", "--root", "/Users/me/projects"]
```

`--roots <folder>...` does the same for every folder up to the next option (`--roots /Users/me/Documents/notes /Users/me/projects`), for clients that pass a list of folders as separate arguments.

With `--root`:
- every archive, and every file copied in with `sourcePath`, must be inside one of the folders, or the call fails with `PATH_OUTSIDE_ROOTS`;
- relative paths resolve against the first folder;
- links are followed before the check, so a link inside a folder can't reach a file outside it;
- the server tells the AI tool which folders it may use when it connects.

Without `--root`, the server can use any file the user running it can reach, and relative paths resolve against the folder the client starts it in.

### Read-only

Add `--read-only` to offer only the tools that read. The six write tools aren't listed, and a call to one fails with `READ_ONLY` without changing anything.

### Size limits

The server loads whole archives into memory, so it refuses, with `TOO_LARGE`:
- an archive larger than 1 GB, or one that unpacks to more than 10 times that (10 GB);
- a file copied in with `sourcePath` or a `contentBlock` file link, or content passed inline, larger than 1 GB;
- a write whose resulting archive would be larger than 1 GB (the archive is left as it was).

It needs about twice an archive's size in memory: a 146 MB archive peaks at about 270 MB.

Change the limit with `--max-file-mb <n>`; the unpacked limit stays 10 times it.

Other options: `--help`, `--version`.

## Tools

| Tool | What it does |
|---|---|
| `mdz_find_archives` | Find `.mdz` files in a folder and its subfolders (all `--root` folders by default) |
| `mdz_review_document` | Best first call: the main Markdown document, its images, and a content hash for safe writes |
| `mdz_list_entries` | Every file in the archive, optionally with hashes |
| `mdz_search_text` | Search the text in one archive, or in every archive in a folder (plain text or regex) |
| `mdz_read_text` | Read one text file |
| `mdz_read_image` | Read one image |
| `mdz_read_markdown_embedded_images` | Markdown with its images inlined as data URLs |
| `mdz_validate` | Check an archive without changing it: format errors, broken links and images, unused images |
| `upsert_canonical_document` | Replace the main document; refused if it changed since it was read |
| `mdz_create_archive` | Create a new, validated `.mdz` from files; the result says how to open it |
| `mdz_write_entry` | Add or replace any file in an archive, or apply several writes, edits and removals in one go |
| `mdz_edit_text` | Replace an exact piece of text in a text file, without sending the whole file |
| `mdz_update_manifest` | Change an archive's title, mode, main document or other details |
| `mdz_remove_entry` | Remove a file from an archive |

Write tools check a hash from your last read and refuse to overwrite changes made elsewhere. Archives are written to a temporary file beside them and then swapped in, so a crash or full disk mid-write leaves the old archive whole. Writing through a link updates the file it points to, and on macOS and Linux the archive keeps its permissions. Each tool is marked read or write (`readOnlyHint`, `destructiveHint`), so clients can ask before writes.

### Writing and editing

- **Content forms.** `mdz_write_entry` and `mdz_create_archive` take a file's content as one of `content` (UTF-8 text), `sourcePath` (a file on disk), `contentBase64` (a data: URL works too), `contentBlock` or `contentBytes`. `contentBlock` is a content block exactly as another MCP tool returned it, so an image from another server can be saved without decoding it or writing a temp file: an `image` or `audio` block, an embedded `resource` with `blob` or `text`, a `text` block, or a `resource_link` with a `file:` URI (checked against `--root` like `sourcePath`; other URIs are refused, since the server doesn't fetch). `contentBytes` is a list of byte values.
- **Batches.** `mdz_write_entry` without `entryPath` takes `writes`, `edits` and `removals` lists and applies them in one archive rewrite, all or nothing: each item is guarded by its own `expectedEntryHash`, and if any is refused nothing is written. Several edits to one file apply in order.
- **Edits.** `mdz_edit_text` replaces `oldText` with `newText` in one text file. `oldText` must match exactly once (the error says how many times it was found), or every time with `replaceAll`. `oldText` written with LF also matches a CRLF file, and `newText` takes the file's line endings; as with every write, Markdown files are saved with LF. `manifest.json` and binary files can't be edited.
- **Manifest.** `mdz_update_manifest` changes title, mode, entryPoint, description, author, language, license, version, keywords or cover, keeps every other field (including ones it doesn't know), and refuses an `entryPoint` that isn't a Markdown file in the archive. `null` removes an optional field. It's guarded by `manifest.json`'s `entryHash`.
- **Validation.** `mdz_validate` and every write report format errors and warnings, images (`unresolvedReferences`) and links (`unresolvedLinks`, resolved as in spec §9.3) that point at nothing in the archive, and images nothing uses (`orphanedAssetPaths`).
- **Opening the file.** `mdz_create_archive` returns `viewer`: opening instructions that recommend [MDZip Studio](https://mdzip.org/studio), with other apps that open `.mdz` files, as JSON and as a plain-text block. It's fixed text, so creating an archive needs no network.

### Searching a folder

`mdz_search_text` with `folder` instead of `archivePath` (or with neither, to search every `--root` folder) searches every `.mdz` in a folder tree in one call, finding archives as `mdz_find_archives` does. Each match gives its `archivePath`. `maxResultsPerArchive` (default 20) stops one archive filling `maxResults` (default 100), and `maxArchives` (default 500) caps the archives searched; `stoppedEarly` says when a limit cut the search short, and `cappedArchives` lists archives that may have more matches. A damaged archive, or one over the size limit, is skipped and listed in `skippedArchives` without failing the search. There's deliberately no find-and-replace across a folder: search, show the matches, then edit each archive with `mdz_edit_text`, so every change is seen and hash-guarded.

### Images

`mdz_read_image` and `mdz_review_document` return PNG, JPEG, GIF and WebP images as they are. Most AI clients can't show other image formats, so:
- **SVG** comes back as its source text (exact labels, colours and sizes) plus a PNG rendering (layout, overlaps, clipping). The PNG is 800 to 1568 px on its longest side, on a white background. Text is drawn in the bundled Noto Sans font, whatever font the SVG names. Rendering can't read files or the network, so an SVG's links to outside images are left out. Source over 64 KB is cut off in the text; `mdz_read_text` returns all of it.
- **AVIF and ICO** come back as a note with their size, and no image.

The renderer is [resvg](https://github.com/RazrFalcon/resvg) compiled to WebAssembly and bundled into the server, so it works the same on every platform and installs nothing extra.

`mdz_find_archives` skips hidden folders and `node_modules`, doesn't follow links, searches 6 levels deep by default, and returns at most 100 archives by default. Without `--root` it needs a `folder`.

## Use the tools in your own program

`@mdzip/mcp-server/tools` is the same tool set as a library, for a program that wants the tools without starting the stdio server (the MDZip VS Code extension uses it for its chat tools). Like the server, it's one file with its dependencies bundled, with TypeScript declarations.

```js
const { listTools, callTool, toToolErrorResult } = require('@mdzip/mcp-server/tools');

const tools = listTools({ readOnly: false }); // definitions with readOnlyHint / destructiveHint
let result;
try {
  result = await callTool('mdz_review_document', { archivePath: 'notes.mdz' }, { roots: [] });
} catch (error) {
  result = toToolErrorResult('mdz_review_document', error); // { isError: true, content: [...] }
}
```

| Export | What it is |
|---|---|
| `listTools(options?)` | Every tool, `mdz_find_archives` first, with read/write hints; only the reading tools when `readOnly` |
| `callTool(name, args, options?)` | Run a tool with the server's checks (roots, read-only, size limits). Throws `MdzToolError` when a call fails |
| `toToolErrorResult(name, error)` | The error result the server returns for a failed call |
| `isReadOnlyTool(name)` | Whether a tool only reads; unknown names count as writes |
| `TOOL_DEFINITIONS`, `handleToolCall` | The archive tools alone, without `mdz_find_archives`, folder search or the checks |
| `createMdzMcpServer(options?)` | The MCP server, to connect to any transport (`server.connect(transport)`) |
| `resolveRoots(folders)`, `configureLimits(mb)`, `serverInstructions(roots, readOnly)` | What the stdio server does with `--root`, `--max-file-mb` and its instructions |
| `version` | This package's version |

`options` is `{ roots?: string[]; readOnly?: boolean }`, the same as `--root` and `--read-only`; both default to off. Pass `roots` through `resolveRoots` first. The declarations for `createMdzMcpServer` refer to `@modelcontextprotocol/sdk`'s types; install it to use them, or compile with `skipLibCheck`.

## Development

```sh
npm install
npm run typecheck
npm test        # builds dist/mdzip-mcp-server.js and dist/tools.js, then runs the stdio smoke test and the mdzip-mcp-only tests
```

A release goes to npm, to GitHub, to the [MCP Registry](https://registry.modelcontextprotocol.io) (from [server.json](server.json), published by a workflow when a GitHub release is published, after the version is on npm) , to the plugins in [plugin/](plugin/), and to the Claude Desktop extension (`mdzip.mcpb`, built and attached to the GitHub release by a workflow), and all of them carry the version: `package.json`, both `version` fields in `server.json`, the plugin manifests' `version`, the pinned package in `plugin/.mcp.json` and `plugin/mcp.json`, and `version` in `mcpb/manifest.json`. `npm test` fails until they agree.

### Code shared with mdzip-vscode

The tools live here. mdzip-vscode 1.8.0 depends on this package: its chat tools call `@mdzip/mcp-server/tools`, and the MCP server it registers is this package's `dist/mdzip-mcp-server.js`. A change to the tools is made only here and reaches the extension when it moves to the new version.

`src/mdzToolHandlers.ts`, `src/mdzMcpServer.ts`, `tests/mcp-smoke.cjs` and `media/templates/embedded-agent-guide.md` started as copies of mdzip-vscode's files (commit `a9081c4`); lines marked `[mdzip-mcp]` are where they first differed. The AGENTS.md guide is still kept in both repos until it moves to `@mdzip/core-js`.

See [docs/phase-0-inventory.md](docs/phase-0-inventory.md) for the plan.

## License

Apache-2.0. The published server bundles its dependencies; their licenses are in `dist/THIRD_PARTY_NOTICES.md`.
