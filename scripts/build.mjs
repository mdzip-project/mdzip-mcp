// Builds, with every dependency bundled:
// - dist/mdzip-mcp-server.js, the stdio server (the package's bin);
// - dist/tools.js, the library entry `@mdzip/mcp-server/tools`, with its
//   declarations in dist/types/ (tsconfig.types.json);
// - dist/THIRD_PARTY_NOTICES.md with the license of every bundled package,
//   which their licenses require to ship alongside the code.
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const shared = {
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  // .wasm (the resvg SVG renderer) and .ttf (its font) are inlined as bytes.
  loader: { '.md': 'text', '.wasm': 'binary', '.ttf': 'binary' },
  metafile: true,
  logLevel: 'info',
};

const results = [
  await build({
    ...shared,
    entryPoints: ['src/mdzMcpServer.ts'],
    outfile: 'dist/mdzip-mcp-server.js',
    minify: true,
    banner: { js: '#!/usr/bin/env node' },
  }),
  // Not minified, so stack traces in programs that use it stay readable; they minify it themselves.
  await build({
    ...shared,
    entryPoints: ['src/tools.ts'],
    outfile: 'dist/tools.js',
  }),
];

rmSync('dist/types', { recursive: true, force: true });
const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.types.json'], { stdio: 'inherit' });
if (tsc.status !== 0) {
  process.exit(tsc.status ?? 1);
}

// The innermost node_modules/<package> of every bundled input.
const packageDirs = new Set();
for (const input of results.flatMap((result) => Object.keys(result.metafile.inputs))) {
  const matches = input.replace(/\\/g, '/').match(/node_modules\/(?:@[^/]+\/)?[^/]+/g);
  if (matches) {
    packageDirs.add(matches[matches.length - 1]);
  }
}

// Packages that ship no license file: their license, kept in third_party/ (see the NOTICE there).
const VENDORED_LICENSES = {
  '@resvg/resvg-wasm': ['third_party/resvg-wasm/NOTICE.md', 'third_party/resvg-wasm/LICENSE'],
};

const sections = [...packageDirs].sort().map((dir) => {
  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  // Every license file, e.g. @expo-google-fonts has LICENSE (its code) and LICENSE_FONT (the font).
  const licenseFiles = VENDORED_LICENSES[pkg.name] ??
    readdirSync(dir)
      .filter((name) => /^(licen[cs]e|copying)([._-]|$)/i.test(name))
      .sort()
      .map((name) => path.join(dir, name));
  if (licenseFiles.length === 0) {
    throw new Error(`${pkg.name} has no license file; check its license before bundling it.`);
  }
  const texts = licenseFiles.map((file) => `\`\`\`text\n${readFileSync(file, 'utf8').trim()}\n\`\`\``);
  return `## ${pkg.name} ${pkg.version}\n\nLicense: ${pkg.license ?? 'see below'}\n\n${texts.join('\n\n')}`;
});

writeFileSync(
  'dist/THIRD_PARTY_NOTICES.md',
  `# Third-party notices\n\ndist/mdzip-mcp-server.js and dist/tools.js bundle the following packages. Their licenses follow.\n\n${sections.join('\n\n')}\n`
);
console.log(`dist/THIRD_PARTY_NOTICES.md: ${sections.length} packages`);
