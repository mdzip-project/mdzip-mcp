import { promises as fs } from 'fs';
import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { MdzToolError, type ToolArgs } from './mdzToolHandlers';

/**
 * Folder limits (--root). mdzip-mcp only: the copied tool handlers know nothing about
 * roots, so the server checks every disk path in a call before passing it on.
 *
 * Disk paths in tool arguments: archivePath (every tool), sourcePath (mdz_write_entry, its
 * writes[] and mdz_create_archive's files[]), and the file: URI of a contentBlock resource_link
 * in the same places. folder (mdz_find_archives, mdz_search_text) is checked where it's used.
 * entryPath and files[].path are paths inside an archive, not on disk.
 *
 * With no roots, calls pass through unchanged: any path, relative to the working folder.
 */

/** Resolves the --root folders to their real paths. Throws if one isn't a folder. */
export async function resolveRoots(rawRoots: string[], cwd: string = process.cwd()): Promise<string[]> {
  const roots: string[] = [];
  for (const raw of rawRoots) {
    const absolute = path.resolve(cwd, raw);
    let stat;
    try {
      stat = await fs.stat(absolute);
    } catch {
      throw new Error(`--root ${raw}: no such folder (${absolute}).`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`--root ${raw}: not a folder (${absolute}).`);
    }
    const real = await fs.realpath(absolute);
    if (!roots.some((existing) => samePathOnDisk(existing, real))) {
      roots.push(real);
    }
  }
  return roots;
}

/**
 * Returns the call's arguments with every disk path made absolute (relative paths resolve
 * against the first root), or throws PATH_OUTSIDE_ROOTS if one is outside every root.
 */
export async function applyRoots(args: ToolArgs, roots: readonly string[]): Promise<ToolArgs> {
  if (!roots.length || !args) {
    return args;
  }
  const next: Record<string, unknown> = await checkContentPaths({ ...args }, '', roots);
  if (typeof next.archivePath === 'string' && next.archivePath.trim()) {
    next.archivePath = await checkPath(next.archivePath, 'archivePath', roots);
  }
  for (const list of ['files', 'writes']) {
    const items = next[list];
    if (Array.isArray(items)) {
      next[list] = await Promise.all(
        items.map((item, index) =>
          item && typeof item === 'object' ? checkContentPaths({ ...(item as Record<string, unknown>) }, `${list}[${index}].`, roots) : item
        )
      );
    }
  }
  return next;
}

/** Checks a content record's disk paths: sourcePath, and a contentBlock resource_link's file: URI. */
async function checkContentPaths(record: Record<string, unknown>, prefix: string, roots: readonly string[]): Promise<Record<string, unknown>> {
  if (typeof record.sourcePath === 'string' && record.sourcePath.trim()) {
    record.sourcePath = await checkPath(record.sourcePath, `${prefix}sourcePath`, roots);
  }
  const block = record.contentBlock;
  if (block && typeof block === 'object') {
    const link = block as Record<string, unknown>;
    if (link.type === 'resource_link' && typeof link.uri === 'string' && /^file:/i.test(link.uri)) {
      let filePath: string;
      try {
        filePath = fileURLToPath(link.uri);
      } catch {
        throw new MdzToolError({
          code: 'INVALID_FILE_URI',
          message: `${prefix}contentBlock.uri ${link.uri} is not a file: URI this server can read.`,
          nextAction: 'Pass a file: URI of a local file, or use sourcePath.',
        });
      }
      const checked = await checkPath(filePath, `${prefix}contentBlock.uri`, roots);
      record.contentBlock = { ...link, uri: pathToFileURL(checked).href };
    }
  }
  return record;
}

/** For the MCP initialize result, so agents know the limits before they hit them. */
export function serverInstructions(roots: readonly string[], readOnly: boolean): string | undefined {
  const parts: string[] = [];
  if (roots.length) {
    parts.push(
      `This server can only use files inside these folders: ${roots.join(', ')}. ` +
        `Relative paths resolve against ${roots[0]}. Use mdz_find_archives to find .mdz files there.`
    );
  }
  if (readOnly) {
    parts.push('This server is read-only: it can read and search .mdz files but not change them.');
  }
  return parts.length ? parts.join(' ') : undefined;
}

export async function checkPath(rawPath: string, label: string, roots: readonly string[]): Promise<string> {
  const absolute = path.resolve(roots[0], rawPath.trim());
  // Follow symlinks, so a link inside a root can't reach a file outside it.
  const real = await realpathAllowingMissing(absolute);
  if (!roots.some((root) => isInside(root, real))) {
    throw new MdzToolError({
      code: 'PATH_OUTSIDE_ROOTS',
      message: `${label} ${rawPath} is outside the folders this server may use (resolved to ${real}).`,
      nextAction:
        `Use a path inside ${roots.join(' or ')}; relative paths resolve against ${roots[0]}. ` +
        'If the user wants another folder available, they can add --root <folder> to this server\'s configuration.',
    });
  }
  return absolute;
}

/** realpath of the nearest existing ancestor, plus the parts that don't exist yet. */
async function realpathAllowingMissing(absolute: string): Promise<string> {
  const missing: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return missing.length ? path.join(real, ...missing.reverse()) : real;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const parent = path.dirname(current);
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || parent === current) {
        throw error;
      }
      missing.push(path.basename(current));
      current = parent;
    }
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(normalizeCase(root), normalizeCase(target));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function samePathOnDisk(left: string, right: string): boolean {
  return normalizeCase(left) === normalizeCase(right);
}

// Windows paths are case-insensitive. realpath already gives the on-disk case on macOS.
function normalizeCase(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}
