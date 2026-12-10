import { promises as fs } from 'fs';
import { MdzArchiveCore } from '@mdzip/core-js';
import { MdzToolError, createTextMatcher, searchArchiveText, type SearchMatch, type ToolArgs, type ToolResult } from './mdzToolHandlers';
import { DEFAULT_MAX_DEPTH, clamp, numberArg, resolveSearchFolders, walkArchives } from './discovery';
import { LimitError, checkArchive } from './limits';

// mdzip-mcp only (#4): mdz_search_text with folder instead of archivePath searches every .mdz
// in a folder tree in one call, finding archives as mdz_find_archives does and searching each
// with the same searchArchiveText as a single-archive search.

const SEARCH_TOOL = 'mdz_search_text';
const DEFAULT_MAX_RESULTS = 100;
const DEFAULT_MAX_PER_ARCHIVE = 20;
const DEFAULT_MAX_ARCHIVES = 500;

type FolderMatch = SearchMatch & { archivePath: string };
type StoppedEarly = { reason: 'maxResults' | 'maxArchives' | 'folderLimit'; message: string };

/** True when an mdz_search_text call is a folder search: no archivePath. */
export function isFolderSearch(args: ToolArgs): boolean {
  const archivePath = args?.archivePath;
  const folder = args?.folder;
  const hasArchive = typeof archivePath === 'string' && archivePath.trim() !== '';
  const hasFolder = typeof folder === 'string' && folder.trim() !== '';
  if (hasArchive && hasFolder) {
    throw new MdzToolError({
      code: 'AMBIGUOUS_SEARCH_TARGET',
      message: 'Give archivePath (one archive) or folder (every archive in it), not both.',
      nextAction: `Retry ${SEARCH_TOOL} with only one of them.`,
    });
  }
  return !hasArchive;
}

export async function searchFolder(args: ToolArgs, roots: readonly string[]): Promise<ToolResult> {
  const query = typeof args?.query === 'string' ? args.query : '';
  if (!query.trim()) {
    throw new MdzToolError({
      code: 'MISSING_REQUIRED_ARGUMENT',
      message: 'Missing required string argument: query',
      nextAction: `Retry ${SEARCH_TOOL} and provide a non-empty string for query.`,
    });
  }
  const caseSensitive = args?.caseSensitive === true;
  const regex = args?.regex === true;
  const maxResults = clamp(numberArg(args, 'maxResults') ?? DEFAULT_MAX_RESULTS, 1, 1000);
  const maxResultsPerArchive = clamp(numberArg(args, 'maxResultsPerArchive') ?? DEFAULT_MAX_PER_ARCHIVE, 1, 1000);
  const maxArchives = clamp(numberArg(args, 'maxArchives') ?? DEFAULT_MAX_ARCHIVES, 1, 5000);
  const maxDepth = clamp(numberArg(args, 'maxDepth') ?? DEFAULT_MAX_DEPTH, 0, 20);
  // An invalid regular expression fails the call once, instead of every archive being skipped.
  createTextMatcher(query, caseSensitive, regex);

  const folderArg = typeof args?.folder === 'string' && args.folder.trim() ? args.folder.trim() : undefined;
  const folders = await resolveSearchFolders(folderArg, roots, SEARCH_TOOL);
  const walk = await walkArchives(folders, { maxResults: maxArchives, maxDepth });

  const matches: FolderMatch[] = [];
  const skippedArchives: Array<{ archivePath: string; reason: string }> = [];
  const cappedArchives: string[] = [];
  const stoppedEarly: StoppedEarly[] = [];
  let archivesSearched = 0;
  let archivesWithMatches = 0;

  for (const [index, found] of walk.archives.entries()) {
    const remaining = maxResults - matches.length;
    if (remaining <= 0) {
      stoppedEarly.push({
        reason: 'maxResults',
        message: `Stopped at maxResults (${maxResults} matches); ${walk.archives.length - index} archive(s) were not searched.`,
      });
      break;
    }
    let archive: MdzArchiveCore;
    try {
      await checkArchive(found.path);
      archive = await MdzArchiveCore.open(await fs.readFile(found.path));
    } catch (error) {
      skippedArchives.push({ archivePath: found.path, reason: skipReason(error) });
      continue;
    }
    archivesSearched += 1;
    const limit = Math.min(maxResultsPerArchive, remaining);
    let archiveMatches: SearchMatch[];
    try {
      archiveMatches = await searchArchiveText(archive, query, { caseSensitive, regex, maxResults: limit });
    } catch (error) {
      skippedArchives.push({ archivePath: found.path, reason: skipReason(error) });
      continue;
    }
    if (archiveMatches.length) {
      archivesWithMatches += 1;
    }
    if (archiveMatches.length >= maxResultsPerArchive) {
      cappedArchives.push(found.path);
    }
    matches.push(...archiveMatches.map((match) => ({ archivePath: found.path, ...match })));
  }
  if (!stoppedEarly.length && matches.length >= maxResults) {
    stoppedEarly.push({ reason: 'maxResults', message: `Stopped at maxResults (${maxResults} matches); there may be more.` });
  }
  if (walk.stoppedBy === 'maxResults') {
    stoppedEarly.push({ reason: 'maxArchives', message: `Searched only the first ${maxArchives} archives found (maxArchives); more exist.` });
  } else if (walk.stoppedBy === 'folderLimit') {
    stoppedEarly.push({ reason: 'folderLimit', message: `Stopped after ${walk.foldersVisited} folders; the folder tree is larger than one search covers.` });
  }

  const result = {
    searched: folders,
    query,
    caseSensitive,
    regex,
    maxResults,
    maxResultsPerArchive,
    archivesFound: walk.archives.length,
    archivesSearched,
    archivesWithMatches,
    matchCount: matches.length,
    truncated: stoppedEarly.length > 0,
    ...(stoppedEarly.length
      ? {
          stoppedEarly,
          hint: 'Narrow the search with folder or a more specific query, or raise maxResults or maxArchives.',
        }
      : {}),
    ...(cappedArchives.length
      ? {
          cappedArchives,
          cappedHint: `These archives reached maxResultsPerArchive (${maxResultsPerArchive}) and may have more matches; search one with archivePath to see them all.`,
        }
      : {}),
    ...(skippedArchives.length ? { skippedArchives } : {}),
    ...(walk.unreadableFolders ? { unreadableFolders: walk.unreadableFolders } : {}),
    matches,
  };
  return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
}

function skipReason(error: unknown): string {
  if (error instanceof LimitError) {
    return error.message;
  }
  if (error instanceof MdzToolError) {
    return error.payload.message;
  }
  return `Not a readable .mdz archive: ${error instanceof Error ? error.message : String(error)}`;
}
