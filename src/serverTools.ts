import { TOOL_DEFINITIONS, handleToolCall, MdzToolError, type ToolArgs, type ToolDefinition, type ToolResult } from './mdzToolHandlers';
import { FIND_ARCHIVES_DEFINITION, FIND_ARCHIVES_TOOL, findArchives } from './discovery';
import { applyRoots } from './roots';
import { LimitError, checkCallSizes } from './limits';
import { isFolderSearch, searchFolder } from './folderSearch';

// mdzip-mcp only: the tool set this server offers. It wraps the copied tool handlers
// (mdzToolHandlers.ts) with mdz_find_archives, folder search, --root, --read-only and size limits.

export type ServerToolOptions = {
  /** Folders every disk path must be inside (--root). Empty: any path, relative to the working folder. */
  roots: readonly string[];
  /** Offer and allow only the tools that read (--read-only). */
  readOnly: boolean;
};

/** Options as callers pass them: both default to off. */
export type ToolOptions = Partial<ServerToolOptions>;

function withDefaults(options: ToolOptions): ServerToolOptions {
  return { roots: options.roots ?? [], readOnly: options.readOnly ?? false };
}

/**
 * Tools that only read. Anything not listed counts as a write, so a tool added to the
 * copied handlers later stays hidden in --read-only mode until it's listed here.
 */
const READ_TOOLS = new Set([
  'mdz_review_document',
  'mdz_list_entries',
  'mdz_search_text',
  'mdz_read_text',
  'mdz_read_image',
  'mdz_read_markdown_embedded_images',
  'mdz_validate',
  FIND_ARCHIVES_TOOL,
]);

/** Whether a tool only reads. Unknown names count as writes. */
export function isReadOnlyTool(name: string): boolean {
  return READ_TOOLS.has(name);
}

export type AnnotatedTool = ToolDefinition & {
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: boolean };
};

/** Every tool this server offers (mdz_find_archives first), with read/write hints; only reads when readOnly. */
export function listTools(toolOptions: ToolOptions = {}): AnnotatedTool[] {
  const options = withDefaults(toolOptions);
  return [FIND_ARCHIVES_DEFINITION, ...TOOL_DEFINITIONS]
    .filter((tool) => !options.readOnly || READ_TOOLS.has(tool.name))
    .map((tool) => ({
      ...tool,
      // Hints for clients, e.g. to ask before a write. Writes can replace or remove files.
      annotations: READ_TOOLS.has(tool.name)
        ? { readOnlyHint: true, openWorldHint: false }
        : { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    }));
}

/**
 * Runs a tool with the server's checks: --read-only, --root and the size limits.
 * Throws MdzToolError for a failed call; toToolErrorResult turns it into the result to return.
 */
export async function callTool(name: string, args: ToolArgs, toolOptions: ToolOptions = {}): Promise<ToolResult> {
  const options = withDefaults(toolOptions);
  try {
    return await dispatch(name, args, options);
  } catch (error) {
    if (error instanceof LimitError) {
      throw new MdzToolError({ code: error.code, message: error.message, nextAction: error.nextAction });
    }
    throw error;
  }
}

async function dispatch(name: string, args: ToolArgs, options: ServerToolOptions): Promise<ToolResult> {
  if (options.readOnly && !READ_TOOLS.has(name)) {
    throw new MdzToolError({
      code: 'READ_ONLY',
      message: `${name} changes files, and this server was started with --read-only.`,
      nextAction:
        'Tell the user the change wasn\'t made. If they want MDZip tools to edit files, they can remove --read-only from this server\'s configuration.',
    });
  }
  if (name === FIND_ARCHIVES_TOOL) {
    return findArchives(args, options.roots);
  }
  if (name === 'mdz_search_text' && isFolderSearch(args)) {
    return searchFolder(args, options.roots);
  }
  const resolved = await applyRoots(args, options.roots);
  await checkCallSizes(name, resolved);
  return handleToolCall(name, resolved);
}
