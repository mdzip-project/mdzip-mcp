// Builds the Claude Desktop extension: dist/mdzip.mcpb. The name has no
// version, so https://github.com/mdzip-project/mdzip-mcp/releases/latest/download/mdzip.mcpb
// always downloads the newest one.
//
//   npm run build:mcpb
//
// The extension holds the same bundled server the npm package ships
// (dist/mdzip-mcp-server.js, which `npm run build` makes first), with the
// manifest and 512 px icon from mcpb/. Claude Desktop runs
// it with its own Node.js, so users don't need Node installed.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'mcpb', 'manifest.json'), 'utf8'));

if (manifest.version !== pkg.version) {
  console.error(`mcpb/manifest.json has version ${manifest.version}, package.json has ${pkg.version}.`);
  process.exit(1);
}

const server = path.join(root, 'dist', 'mdzip-mcp-server.js');
if (!fs.existsSync(server)) {
  console.error('dist/mdzip-mcp-server.js is missing: run npm run build first.');
  process.exit(1);
}

const stage = path.join(root, 'dist', 'mcpb');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'server'), { recursive: true });
const copies = [
  ['mcpb/manifest.json', 'manifest.json'],
  ['mcpb/icon.png', 'icon.png'],
  ['dist/mdzip-mcp-server.js', `server/${path.basename(manifest.server.entry_point)}`],
  ['dist/THIRD_PARTY_NOTICES.md', 'THIRD_PARTY_NOTICES.md'],
  ['LICENSE', 'LICENSE'],
];
for (const [from, to] of copies) {
  fs.copyFileSync(path.join(root, from), path.join(stage, to));
}

const output = path.join(root, 'dist', 'mdzip.mcpb');
fs.rmSync(output, { force: true });
// The package doesn't export its package.json or CLI, so find the CLI file directly.
const cli = path.join(root, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
if (!fs.existsSync(cli)) {
  console.error('The mcpb CLI is missing: run npm install.');
  process.exit(1);
}
for (const args of [['validate', path.join(stage, 'manifest.json')], ['pack', stage, output]]) {
  const result = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
console.log(`Built ${path.relative(root, output)}`);
