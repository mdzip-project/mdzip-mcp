// The library entry, @mdzip/mcp-server/tools (dist/tools.js), as another program uses it.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { connect, makeTempDir } = require('./helpers.cjs');

// Through the package's own exports map, the way a dependent resolves it.
const tools = require('@mdzip/mcp-server/tools');
const pkg = require('../package.json');

let temp;

before(async () => {
  temp = await makeTempDir('mdzip-mcp-library-');
});

after(async () => {
  await fs.rm(temp, { recursive: true, force: true });
});

function payload(result) {
  return JSON.parse(result.content[0].text);
}

test('exports what the VS Code extension and the stdio server need', () => {
  for (const name of [
    'listTools',
    'callTool',
    'isReadOnlyTool',
    'handleToolCall',
    'toToolErrorResult',
    'createMdzMcpServer',
    'resolveRoots',
    'serverInstructions',
    'configureLimits',
    'maxUncompressedBytes',
  ]) {
    assert.equal(typeof tools[name], 'function', name);
  }
  assert.equal(typeof tools.MdzToolError, 'function');
  assert.ok(Array.isArray(tools.TOOL_DEFINITIONS));
  assert.equal(tools.FIND_ARCHIVES_TOOL, 'mdz_find_archives');
  assert.equal(tools.FIND_ARCHIVES_DEFINITION.name, 'mdz_find_archives');
  assert.equal(tools.version, pkg.version);
  assert.equal(tools.DEFAULT_MAX_FILE_MB, 1024);
});

test('listTools matches what the stdio server lists', async () => {
  const client = await connect([]);
  try {
    const served = (await client.listTools()).tools;
    assert.deepEqual(served.map((tool) => tool.name), tools.listTools().map((tool) => tool.name));
  } finally {
    await client.close();
  }
  const names = tools.listTools().map((tool) => tool.name);
  assert.equal(names[0], 'mdz_find_archives');
  assert.deepEqual(names.slice(1), tools.TOOL_DEFINITIONS.map((tool) => tool.name));
});

test('listTools({ readOnly }) keeps only the tools that read', () => {
  const all = tools.listTools();
  const readOnly = tools.listTools({ readOnly: true });
  assert.deepEqual(
    readOnly.map((tool) => tool.name),
    all.filter((tool) => tools.isReadOnlyTool(tool.name)).map((tool) => tool.name)
  );
  for (const tool of all) {
    assert.equal(tool.annotations.readOnlyHint, tools.isReadOnlyTool(tool.name), tool.name);
  }
  assert.equal(tools.isReadOnlyTool('mdz_validate'), true);
  assert.equal(tools.isReadOnlyTool('mdz_edit_text'), false);
  assert.equal(tools.isReadOnlyTool('no_such_tool'), false);
});

test('callTool creates, edits and reads an archive in process', async () => {
  const archivePath = path.join(temp, 'doc.mdz');
  const created = payload(
    await tools.callTool('mdz_create_archive', { archivePath, files: [{ path: 'index.md', content: '# Doc\n\nHello.\n' }] })
  );
  const hash = created.files.find((entry) => entry.path === 'index.md').entryHash;

  await tools.callTool('mdz_edit_text', { archivePath, entryPath: 'index.md', expectedEntryHash: hash, oldText: 'Hello.', newText: 'Hi.' });
  const read = await tools.callTool('mdz_read_text', { archivePath, entryPath: 'index.md' });
  assert.match(read.content.map((block) => block.text).join('\n'), /Hi\./);
});

test('callTool applies roots and read-only; toToolErrorResult reports the error', async () => {
  const outside = path.join(path.dirname(temp), 'mdzip-mcp-library-outside.mdz');
  const roots = await tools.resolveRoots([temp]);

  await assert.rejects(tools.callTool('mdz_list_entries', { archivePath: outside }, { roots }), (error) => {
    assert.ok(error instanceof tools.MdzToolError);
    const result = tools.toToolErrorResult('mdz_list_entries', error);
    assert.equal(result.isError, true);
    assert.equal(payload(result).error.code, 'PATH_OUTSIDE_ROOTS');
    return true;
  });

  await assert.rejects(
    tools.callTool('mdz_create_archive', { archivePath: path.join(temp, 'new.mdz'), files: [] }, { readOnly: true }),
    (error) => tools.toToolErrorResult('mdz_create_archive', error).content[0].text.includes('READ_ONLY')
  );
});

test('createMdzMcpServer serves the tools over any transport', async () => {
  const server = tools.createMdzMcpServer({ readOnly: true, roots: [temp] });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'library-test', version: '0' }, { capabilities: {} });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    assert.equal(client.getServerVersion().version, pkg.version);
    assert.match(client.getInstructions(), /read-only/);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.deepEqual(names, tools.listTools({ readOnly: true }).map((tool) => tool.name));
  } finally {
    await client.close();
  }
});

test('types resolve for TypeScript dependents', async () => {
  // A project with this package in its node_modules (a junction, which Windows allows without admin rights).
  const dir = path.join(temp, 'consumer');
  await fs.mkdir(path.join(dir, 'node_modules', '@mdzip'), { recursive: true });
  await fs.symlink(path.join(__dirname, '..'), path.join(dir, 'node_modules', '@mdzip', 'mcp-server'), 'junction');
  try {
    await fs.writeFile(
      path.join(dir, 'consumer.ts'),
      [
        "import { callTool, listTools, toToolErrorResult, TOOL_DEFINITIONS, type ToolResult } from '@mdzip/mcp-server/tools';",
        'export async function run(): Promise<ToolResult> {',
        "  const names: string[] = [...listTools({ readOnly: true }), ...TOOL_DEFINITIONS].map((tool) => tool.name);",
        "  try { return await callTool(names[0], {}, { roots: [] }); } catch (error) { return toToolErrorResult(names[0], error); }",
        '}',
        '',
      ].join('\n')
    );
    const tsc = path.join(__dirname, '..', 'node_modules', 'typescript', 'bin', 'tsc');
    // node10 (CommonJS projects such as the VS Code extension) reads typesVersions; node16 reads exports.
    for (const resolution of [['--module', 'commonjs', '--moduleResolution', 'node10'], ['--module', 'node16', '--moduleResolution', 'node16']]) {
      const run = spawnSync(
        process.execPath,
        [tsc, '--noEmit', '--strict', '--skipLibCheck', '--types', 'node', ...resolution, path.join(dir, 'consumer.ts')],
        { encoding: 'utf8' }
      );
      assert.equal(run.status, 0, `${resolution.join(' ')}\n${run.stdout}${run.stderr}`);
    }
  } finally {
    // Remove the link first, so removing the folder can't follow it into this repo.
    await fs.unlink(path.join(dir, 'node_modules', '@mdzip', 'mcp-server'));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('mdz_create_archive adds the AGENTS.md guide from @mdzip/core-js, naming this server', async () => {
  const archivePath = path.join(temp, 'guide.mdz');
  await tools.callTool('mdz_create_archive', { archivePath, files: [{ path: 'index.md', content: '# Guide\n' }] });
  const read = await tools.callTool('mdz_read_text', { archivePath, entryPath: 'AGENTS.md' });
  const guide = read.content.map((block) => block.text).join('\n');
  assert.match(guide, /\*\*Note for humans:\*\* The \[MDZip MCP server\]\(https:\/\/mdzip\.org\/mcp\) added this file/);
  assert.match(guide, /npx -y @mdzip\/mcp-server/);
  assert.doesNotMatch(guide, /VS Code extension|\{\{/);
});
