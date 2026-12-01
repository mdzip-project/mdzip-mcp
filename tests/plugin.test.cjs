// The Claude plugin (plugin/) runs the published package pinned to an exact
// version, as Anthropic's plugin directory requires. A release that bumps
// package.json must bump the pin and the plugin's version with it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const root = path.join(__dirname, '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

// The same plugin folder has Claude's files (.claude-plugin/plugin.json,
// .mcp.json) and the Agent Plugins ones Codex and ChatGPT read (plugin.json,
// mcp.json, which adds a transport type). Codex and ChatGPT show the server's
// key as its name, so theirs is MDZip; Claude's stays mdzip, because Claude
// Code builds tool names (and so people's saved permissions) from it.
test('both manifests run this version of the package, pinned', () => {
  const { name, version } = read('package.json');
  for (const [file, key] of [['plugin/.mcp.json', 'mdzip'], ['plugin/mcp.json', 'MDZip']]) {
    const server = read(file).mcpServers[key];
    assert.ok(server, `${file} names the server ${key}`);
    assert.equal(server.command, 'npx', file);
    assert.deepEqual(server.args, ['-y', `${name}@${version}`], file);
  }
  assert.equal(read('plugin/mcp.json').mcpServers.MDZip.type, 'stdio');
  for (const file of ['plugin/.claude-plugin/plugin.json', 'plugin/plugin.json']) {
    assert.equal(read(file).version, version, file);
  }
});

test('both marketplaces list the plugin under its own name', () => {
  const claude = read('plugin/.claude-plugin/plugin.json');
  const portable = read('plugin/plugin.json');
  assert.equal(portable.name, claude.name);
  const claudeMarket = read('.claude-plugin/marketplace.json');
  assert.deepEqual(claudeMarket.plugins.map((entry) => [entry.name, entry.source]), [[claude.name, './plugin']]);
  const codexMarket = read('.agents/plugins/marketplace.json');
  assert.equal(codexMarket.name, claudeMarket.name);
  assert.deepEqual(codexMarket.plugins.map((entry) => [entry.name, entry.source]), [[claude.name, { source: 'local', path: './plugin' }]]);
  for (const entry of codexMarket.plugins) {
    assert.ok(entry.policy?.installation && entry.policy?.authentication && entry.category, 'Codex needs policy and category');
  }
  // The logo the OpenAI manifest names is there.
  assert.ok(fs.existsSync(path.join(root, 'plugin', portable.extensions['com.openai'].interface.logo)));
});

// server.json is the MCP Registry listing. The registry checks that the npm
// package names the same server in package.json's mcpName.
test('the MCP Registry listing matches package.json', () => {
  const { name, version, mcpName, description } = read('package.json');
  const server = read('server.json');
  assert.equal(server.name, mcpName);
  assert.equal(server.version, version);
  assert.deepEqual(server.packages.map((entry) => [entry.registryType, entry.identifier, entry.version, entry.transport.type]), [['npm', name, version, 'stdio']]);
  assert.ok(server.description.length <= 100, 'the registry allows 100 characters');
  assert.ok(description);
});
