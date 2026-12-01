// Builds dist/mdzip-mcp-server.js (one file, dependencies bundled) and
// dist/THIRD_PARTY_NOTICES.md with the license of every bundled package,
// which their licenses require to ship alongside the code.
import { build } from 'esbuild';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const result = await build({
  entryPoints: ['src/mdzMcpServer.ts'],
  outfile: 'dist/mdzip-mcp-server.js',
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  minify: true,
  // .wasm (the resvg SVG renderer) and .ttf (its font) are inlined as bytes.
  loader: { '.md': 'text', '.wasm': 'binary', '.ttf': 'binary' },
  banner: { js: '#!/usr/bin/env node' },
  metafile: true,
  logLevel: 'info',
});

// The innermost node_modules/<package> of every bundled input.
const packageDirs = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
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
  `# Third-party notices\n\ndist/mdzip-mcp-server.js bundles the following packages. Their licenses follow.\n\n${sections.join('\n\n')}\n`
);
console.log(`dist/THIRD_PARTY_NOTICES.md: ${sections.length} packages`);
