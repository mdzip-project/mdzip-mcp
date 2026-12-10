// mdz_search_text with folder instead of archivePath (#4).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { connect, call, makeTempDir } = require('./helpers.cjs');

let root;
let outside;
let limited;
let open;

before(async () => {
  root = await makeTempDir('mdzip-mcp-folder-search-');
  outside = await makeTempDir('mdzip-mcp-folder-outside-');
  open = await connect([]);
  limited = await connect(['--root', root]);

  const make = async (file, text) => {
    const result = await call(open, 'mdz_create_archive', { archivePath: path.join(root, file), files: [{ path: 'index.md', content: text }] });
    assert.equal(result.isError, false, JSON.stringify(result.payload));
  };
  await make('a.mdz', '# A\n\nThe Q3 budget is set.\n');
  await make('sub/b.mdz', '# B\n\nNotes on the q3 BUDGET review.\n');
  await make('c.mdz', '# C\n\nNothing relevant here.\n');
  await make('big.mdz', `# Big\n\n${Array.from({ length: 30 }, (_, i) => `budget line ${i}`).join('\n')}\n`);
  await make('.hidden/h.mdz', '# Hidden\n\nQ3 budget secret.\n');
  await make('node_modules/n.mdz', '# Module\n\nQ3 budget in a package.\n');
  await fs.writeFile(path.join(root, 'broken.mdz'), 'not a zip at all');
  await fs.writeFile(path.join(outside, 'o.mdz'), 'whatever');
});

after(async () => {
  await open?.close();
  await limited?.close();
  await fs.rm(root, { recursive: true, force: true });
  await fs.rm(outside, { recursive: true, force: true });
});

test('a folder search returns matches from several archives, each with its archive path', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: root, query: 'q3 budget' });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  const archives = [...new Set(result.payload.matches.map((match) => path.relative(root, match.archivePath)))].sort();
  assert.deepEqual(archives, ['a.mdz', path.join('sub', 'b.mdz')]);
  for (const match of result.payload.matches) {
    assert.equal(match.path, 'index.md');
    assert.ok(match.lineNumber > 0 && match.columnNumber > 0 && match.snippet);
  }
  assert.equal(result.payload.archivesFound, 5, 'hidden folders and node_modules are skipped');
  assert.equal(result.payload.archivesSearched, 4);
  assert.equal(result.payload.archivesWithMatches, 2);
  assert.equal(result.payload.truncated, false);
  assert.equal(result.payload.stoppedEarly, undefined);
});

test('a corrupt archive is skipped and listed, and the search goes on', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: root, query: 'budget' });
  assert.equal(result.isError, false);
  assert.deepEqual(result.payload.skippedArchives.map((item) => path.basename(item.archivePath)), ['broken.mdz']);
  assert.match(result.payload.skippedArchives[0].reason, /Not a readable \.mdz archive/);
  assert.ok(result.payload.matchCount > 0);
});

test('the per-archive cap stops one archive filling the results, and says so', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: root, query: 'budget', maxResultsPerArchive: 5 });
  const fromBig = result.payload.matches.filter((match) => match.archivePath.endsWith('big.mdz'));
  assert.equal(fromBig.length, 5);
  assert.deepEqual(result.payload.cappedArchives.map((p) => path.basename(p)), ['big.mdz']);
  assert.equal(result.payload.matchCount, 7, 'a, b and 5 from big');
  assert.equal(result.payload.truncated, false);
});

test('maxResults stops the search early and reports it', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: root, query: 'budget', maxResults: 3, maxResultsPerArchive: 2 });
  assert.equal(result.payload.matchCount, 3);
  assert.equal(result.payload.truncated, true);
  assert.equal(result.payload.stoppedEarly[0].reason, 'maxResults');
  assert.match(result.payload.stoppedEarly[0].message, /not searched|may be more/);
  assert.ok(result.payload.hint);
});

test('maxArchives stops the folder walk early and reports it', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: root, query: 'budget', maxArchives: 1 });
  assert.equal(result.payload.archivesFound, 1);
  assert.equal(result.payload.truncated, true);
  assert.ok(result.payload.stoppedEarly.some((item) => item.reason === 'maxArchives'));
});

test('without folder or archivePath, every allowed folder is searched', async () => {
  const result = await call(limited, 'mdz_search_text', { query: 'q3 budget' });
  assert.equal(result.isError, false);
  assert.deepEqual(result.payload.searched, [root]);
  assert.equal(result.payload.archivesWithMatches, 2);
  const noRoots = await call(open, 'mdz_search_text', { query: 'q3 budget' });
  assert.equal(noRoots.payload.error.code, 'MISSING_FOLDER');
});

test('a folder outside the allowed folders is refused', async () => {
  const result = await call(limited, 'mdz_search_text', { folder: outside, query: 'x' });
  assert.equal(result.payload.error.code, 'PATH_OUTSIDE_ROOTS');
});

test('folder and archivePath together, a missing folder, and a bad regex are refused', async () => {
  const both = await call(limited, 'mdz_search_text', { folder: root, archivePath: path.join(root, 'a.mdz'), query: 'x' });
  assert.equal(both.payload.error.code, 'AMBIGUOUS_SEARCH_TARGET');
  const missing = await call(limited, 'mdz_search_text', { folder: path.join(root, 'nope'), query: 'x' });
  assert.equal(missing.payload.error.code, 'FOLDER_NOT_FOUND');
  const regex = await call(limited, 'mdz_search_text', { folder: root, query: '(', regex: true });
  assert.equal(regex.payload.error.code, 'INVALID_REGEX');
});

test('archivePath behaves exactly as before', async () => {
  const result = await call(limited, 'mdz_search_text', { archivePath: path.join(root, 'big.mdz'), query: 'budget', maxResults: 4 });
  assert.equal(result.isError, false);
  assert.deepEqual(Object.keys(result.payload), ['archivePath', 'query', 'caseSensitive', 'regex', 'maxResults', 'matchCount', 'truncated', 'matches']);
  assert.equal(result.payload.matchCount, 4);
  assert.equal(result.payload.truncated, true);
  assert.deepEqual(Object.keys(result.payload.matches[0]), ['path', 'lineNumber', 'columnNumber', 'snippet']);
});

test('the description points "which document mentions X" requests here', async () => {
  const tool = (await open.listTools()).tools.find((item) => item.name === 'mdz_search_text');
  assert.match(tool.description, /which of my documents mention X/);
  assert.deepEqual(tool.inputSchema.required, ['query']);
});
