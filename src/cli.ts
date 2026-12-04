// mdzip-mcp only: command-line options for the standalone server.

import { DEFAULT_MAX_FILE_MB } from './limits';

export type CliOptions =
  | { kind: 'run'; roots: string[]; readOnly: boolean; maxFileMb: number }
  | { kind: 'help' }
  | { kind: 'version' };

export const USAGE = `Usage: mdzip-mcp-server [--root <folder>]... [--read-only] [--max-file-mb <n>]

Runs the MDZip MCP server over stdio. MCP clients start it; you don't run it by hand.

Options:
  --root <folder>  Only allow files inside this folder. Repeat for more folders.
                   Relative paths in tool calls resolve against the first one.
                   Without --root, any path the user can reach is allowed, and
                   relative paths resolve against the working folder.
  --roots <folder>...
                   Several folders at once, up to the next option. For clients
                   that pass a list of folders as separate arguments.
  --read-only      Offer only the tools that read; nothing can be changed.
                   Also --read-only=true or --read-only=false.
  --max-file-mb <n>
                   Largest archive, or file copied into one, in MB. Default 1024.
                   An archive may unpack to at most 10 times this.
  -h, --help       Show this help.
  -v, --version    Show the version.
`;

export class CliError extends Error {}

export function parseArgs(argv: readonly string[]): CliOptions {
  const roots: string[] = [];
  let readOnly = false;
  let maxFileMb = DEFAULT_MAX_FILE_MB;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '-h' || arg === '--help') {
      return { kind: 'help' };
    }
    if (arg === '-v' || arg === '--version') {
      return { kind: 'version' };
    }
    if (arg === '--read-only') {
      readOnly = true;
      continue;
    }
    // Claude Desktop extensions pass a checkbox as the text "true" or "false".
    if (arg.startsWith('--read-only=')) {
      const value = arg.slice('--read-only='.length).trim().toLowerCase();
      if (value !== 'true' && value !== 'false') {
        throw new CliError('--read-only= needs true or false.');
      }
      readOnly = value === 'true';
      continue;
    }
    // Every argument up to the next option is a folder: Claude Desktop
    // extensions expand a list of folders into separate arguments.
    if (arg === '--roots') {
      const start = index + 1;
      while (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
        index += 1;
        roots.push(argv[index]);
      }
      if (index + 1 === start) {
        throw new CliError('--roots needs at least one folder.');
      }
      continue;
    }
    if (arg === '--max-file-mb' || arg.startsWith('--max-file-mb=')) {
      const value = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[(index += 1)];
      maxFileMb = Number(value);
      if (value === undefined || value.trim() === '' || !Number.isFinite(maxFileMb) || maxFileMb <= 0) {
        throw new CliError('--max-file-mb needs a number above 0.');
      }
      continue;
    }
    if (arg === '--root') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new CliError('--root needs a folder.');
      }
      roots.push(value);
      index += 1;
      continue;
    }
    if (arg.startsWith('--root=')) {
      const value = arg.slice('--root='.length);
      if (!value) {
        throw new CliError('--root needs a folder.');
      }
      roots.push(value);
      continue;
    }
    throw new CliError(`Unknown option: ${arg}`);
  }
  return { kind: 'run', roots, readOnly, maxFileMb };
}
