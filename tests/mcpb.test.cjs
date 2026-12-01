// The Claude Desktop extension (mcpb/manifest.json). Starts the built server
// with the manifest's own arguments, filled in the way Claude Desktop fills
// them: ${__dirname} is the extension folder, a list of folders becomes one
// argument per folder, and a checkbox or number becomes text.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SERVER, connect, call, makeTempDir } = require('./helpers.cjs');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'mcpb', 'manifest.json'), 'utf8'));
const pkg = require('../package.json');

let temp;
let folderA;
let folderB;

before(async () => {
  temp = await makeTempDir('mdzip-mcp-mcpb-');
  folderA = path.join(temp, 'a');
  folderB = path.join(temp, 'b');
  fs.mkdirSync(folderA);
  fs.mkdirSync(folderB);
});

after(() => fs.rmSync(temp, { recursive: true, force: true }));

/** The server's arguments as Claude Desktop builds them, minus the entry point. */
function argsFor(config) {
  const [entry, ...rest] = manifest.server.mcp_config.args;
  assert.equal(entry, `\${__dirname}/${manifest.server.entry_point}`);
  return rest.flatMap((arg) => {
    const whole = /^\$\{user_config\.(\w+)\}$/.exec(arg);
    if (whole && Array.isArray(config[whole[1]])) {
      return config[whole[1]];
    }
    return [arg.replace(/\$\{user_config\.(\w+)\}/g, (_, key) => String(config[key]))];
  });
}

function defaults() {
  return Object.fromEntries(Object.entries(manifest.user_config).map(([key, field]) => [key, field.default]));
}

test('the manifest matches package.json and names a real entry point', () => {
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.license, pkg.license);
  assert.equal(path.basename(manifest.server.entry_point), path.basename(SERVER));
  assert.equal(manifest.server.type, 'node');
  assert.ok(fs.existsSync(path.join(root, 'mcpb', 'icon.png')), 'icon');
});

test('the manifest lists exactly the tools the server offers', async () => {
  const client = await connect(argsFor({ ...defaults(), allowed_folders: [folderA] }));
  try {
    const offered = (await client.listTools()).tools.map((tool) => tool.name).sort();
    assert.deepEqual(manifest.tools.map((tool) => tool.name).sort(), offered);
  } finally {
    await client.close();
  }
});

test('the chosen folders limit the server, and the defaults allow writes', async () => {
  const client = await connect(argsFor({ ...defaults(), allowed_folders: [folderA, folderB] }));
  try {
    const inside = await call(client, 'mdz_create_archive', { archivePath: path.join(folderB, 'ok.mdz'), files: [{ path: 'index.md', content: '# Ok\n' }] });
    assert.equal(inside.isError, false, JSON.stringify(inside.payload));
    const outside = await call(client, 'mdz_create_archive', { archivePath: path.join(temp, 'no.mdz'), files: [{ path: 'index.md', content: '# No\n' }] });
    assert.equal(outside.payload.error.code, 'PATH_OUTSIDE_ROOTS');
  } finally {
    await client.close();
  }
});

test('the read-only checkbox hides the write tools', async () => {
  const client = await connect(argsFor({ ...defaults(), allowed_folders: [folderA], read_only: true }));
  try {
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.equal(names.length, 7);
  } finally {
    await client.close();
  }
});
