import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
// [mdzip-mcp] Differs from mdzip-vscode, which hardcodes the version.
import { version } from '../package.json';
// [mdzip-mcp] Command-line options, --root, --read-only and mdz_find_archives; mdzip-vscode has none of them.
import { CliError, USAGE, parseArgs } from './cli';
import { resolveRoots } from './roots';
import { configureLimits } from './limits';
// The server itself is in server.ts, shared with the library entry (src/tools.ts).
import { createMdzMcpServer } from './server';

async function main(): Promise<void> {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(`mdzip-mcp-server: ${error.message}\n\n${USAGE}`);
      process.exit(2);
    }
    throw error;
  }
  if (options.kind === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (options.kind === 'version') {
    process.stdout.write(`${version}\n`);
    return;
  }

  let roots: string[];
  try {
    roots = await resolveRoots(options.roots);
  } catch (error) {
    process.stderr.write(`mdzip-mcp-server: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
  configureLimits(options.maxFileMb);
  const server = createMdzMcpServer({ roots, readOnly: options.readOnly });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((error) => {
  const detail = error instanceof Error ? error.stack || error.message : String(error);
  process.stderr.write(`mdzip-mcp failed to start: ${detail}\n`);
  process.exit(1);
});
