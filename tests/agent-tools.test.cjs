// Viewer guidance (#1), content blocks (#2), batch writes, mdz_update_manifest and
// mdz_validate (#3), and mdz_edit_text (#5).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { connect, call, makeTempDir } = require('./helpers.cjs');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c10000000049454e44ae426082', 'hex');

let temp;
let client;
let counter = 0;

before(async () => {
  temp = await makeTempDir('mdzip-mcp-agent-tools-');
  client = await connect([]);
});

after(async () => {
  await client?.close();
  await fs.rm(temp, { recursive: true, force: true });
});

/** A new archive with index.md, notes.md and a picture, plus whatever extra files are given. */
async function makeArchive(extraFiles = []) {
  counter += 1;
  const archivePath = path.join(temp, `doc-${counter}.mdz`);
  const made = await call(client, 'mdz_create_archive', {
    archivePath,
    title: 'Doc',
    files: [
      { path: 'index.md', content: '# Doc\n\nSee [notes](notes.md).\n\n![pic](images/pic.png)\n' },
      { path: 'notes.md', content: '# Notes\n\nalpha beta alpha\n' },
      { path: 'images/pic.png', contentBase64: PNG.toString('base64') },
      ...extraFiles,
    ],
  });
  assert.equal(made.isError, false, JSON.stringify(made.payload));
  return { archivePath, hashes: Object.fromEntries(made.payload.files.map((file) => [file.path, file.entryHash])) };
}

async function readEntryBytes(archivePath, entryPath) {
  const { MdzArchiveCore } = await import('@mdzip/core-js');
  const archive = await MdzArchiveCore.open(await fs.readFile(archivePath));
  return Buffer.from(await archive.readBytes(entryPath));
}

async function entryHash(archivePath, entryPath) {
  const listed = await call(client, 'mdz_list_entries', { archivePath, includeHashes: true });
  return listed.payload.find((entry) => entry.path === entryPath)?.entryHash;
}

// #1 ---------------------------------------------------------------------------------------

test('#1 mdz_create_archive says how to open the file, with the Studio link', async () => {
  const archivePath = path.join(temp, 'cookies.mdz');
  const result = await client.callTool({
    name: 'mdz_create_archive',
    arguments: { archivePath, files: [{ path: 'index.md', content: '# Cookies\n' }] },
  });
  assert.equal(result.isError, undefined);
  const payload = JSON.parse(result.content[0].text);
  // Existing fields are still there.
  assert.equal(payload.entryPoint, 'index.md');
  assert.equal(payload.postWriteValidation.isValid, true);
  // The viewer block.
  assert.equal(payload.viewer.recommendedViewer.name, 'MDZip Studio');
  assert.equal(payload.viewer.recommendedViewer.url, 'https://mdzip.org/studio');
  assert.ok(payload.viewer.otherViewers.length >= 1, 'Studio is not the only option');
  assert.match(payload.viewer.openingInstructions, /https:\/\/mdzip\.org\/studio/);
  assert.match(payload.viewer.openingInstructions, /cookies\.mdz/);
  assert.doesNotMatch(payload.viewer.openingInstructions, /\bonly\b(?! option)/i);
  // The same as plain text for clients that skim the JSON.
  assert.equal(result.content.length, 2);
  assert.match(result.content[1].text, /^How to open this file: .*https:\/\/mdzip\.org\/studio/);
});

test('#1 the tool description asks agents to pass the instructions on once', async () => {
  const tools = (await client.listTools()).tools;
  const create = tools.find((tool) => tool.name === 'mdz_create_archive');
  assert.match(create.description, /openingInstructions/);
  assert.match(create.description, /once/);
});

// #2 ---------------------------------------------------------------------------------------

test('#2 mdz_write_entry takes binary content as a content block, bytes, or a data: URL', async () => {
  const { archivePath } = await makeArchive();
  const pdf = Buffer.from('%PDF-1.4 binary \x00\x01\x02', 'latin1');
  const linked = path.join(temp, 'linked.bin');
  await fs.writeFile(linked, Buffer.from([9, 8, 7, 0, 255]));

  const cases = [
    ['images/block.png', { contentBlock: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' } }, PNG],
    ['files/doc.pdf', { contentBlock: { type: 'resource', resource: { uri: 'ado://attachment/1', mimeType: 'application/pdf', blob: pdf.toString('base64') } } }, pdf],
    ['files/note.txt', { contentBlock: { type: 'resource', resource: { uri: 'x://note', text: 'hello' } } }, Buffer.from('hello')],
    ['files/linked.bin', { contentBlock: { type: 'resource_link', uri: pathToFileURL(linked).href, name: 'linked.bin' } }, Buffer.from([9, 8, 7, 0, 255])],
    ['files/bytes.bin', { contentBytes: [0, 1, 2, 254, 255] }, Buffer.from([0, 1, 2, 254, 255])],
    ['images/data-url.png', { contentBase64: `data:image/png;base64,${PNG.toString('base64')}` }, PNG],
  ];
  for (const [entryPath, content, expected] of cases) {
    const result = await call(client, 'mdz_write_entry', { archivePath, entryPath, ...content });
    assert.equal(result.isError, false, `${entryPath}: ${JSON.stringify(result.payload)}`);
    assert.equal(result.payload.created, true);
    assert.deepEqual(await readEntryBytes(archivePath, entryPath), expected, entryPath);
  }
});

test('#2 content blocks work in mdz_create_archive files too', async () => {
  const archivePath = path.join(temp, 'with-block.mdz');
  const result = await call(client, 'mdz_create_archive', {
    archivePath,
    files: [
      { path: 'index.md', content: '# Pic\n\n![x](pic.png)\n' },
      { path: 'pic.png', contentBlock: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' } },
    ],
  });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.deepEqual(await readEntryBytes(archivePath, 'pic.png'), PNG);
});

test('#2 unusable content blocks and mixed forms are refused', async () => {
  const { archivePath } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const remote = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'a.png', contentBlock: { type: 'resource_link', uri: 'https://example.com/a.png' } });
  assert.equal(remote.payload.error.code, 'UNSUPPORTED_CONTENT_BLOCK');
  const empty = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'a.png', contentBlock: { type: 'image' } });
  assert.equal(empty.payload.error.code, 'UNSUPPORTED_CONTENT_BLOCK');
  const badBytes = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'a.bin', contentBytes: [1, 256] });
  assert.equal(badBytes.payload.error.code, 'INVALID_CONTENT_BYTES');
  const both = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'a.bin', contentBytes: [1], content: 'x' });
  assert.equal(both.payload.error.code, 'AMBIGUOUS_CONTENT');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

test('#2 a resource_link outside the allowed folders is refused', async () => {
  const root = await makeTempDir('mdzip-mcp-agent-root-');
  const limited = await connect(['--root', root]);
  try {
    const archivePath = path.join(root, 'doc.mdz');
    const made = await call(limited, 'mdz_create_archive', { archivePath, files: [{ path: 'index.md', content: '# Doc\n' }] });
    assert.equal(made.isError, false);
    const outside = path.join(temp, 'outside.bin');
    await fs.writeFile(outside, 'secret');
    const result = await call(limited, 'mdz_write_entry', {
      archivePath,
      entryPath: 'stolen.bin',
      contentBlock: { type: 'resource_link', uri: pathToFileURL(outside).href },
    });
    assert.equal(result.payload.error.code, 'PATH_OUTSIDE_ROOTS');
  } finally {
    await limited.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

// #3 batch ---------------------------------------------------------------------------------

test('#3 writes, edits and removals apply in one call, keeping other files byte-for-byte', async () => {
  const { archivePath, hashes } = await makeArchive([{ path: 'old.md', content: '# Old\n' }]);
  const picBefore = await readEntryBytes(archivePath, 'images/pic.png');
  const result = await call(client, 'mdz_write_entry', {
    archivePath,
    writes: [
      { entryPath: 'chapters/two.md', content: '# Two\n' },
      { entryPath: 'images/new.png', contentBlock: { type: 'image', data: PNG.toString('base64'), mimeType: 'image/png' } },
    ],
    edits: [
      { entryPath: 'notes.md', oldText: 'beta', newText: 'gamma', expectedEntryHash: hashes['notes.md'] },
      { entryPath: 'notes.md', oldText: 'gamma', newText: 'delta', expectedEntryHash: hashes['notes.md'] },
    ],
    removals: [{ entryPath: 'old.md', expectedEntryHash: hashes['old.md'] }],
  });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  const actions = Object.fromEntries(result.payload.results.map((item) => [item.entryPath, item.action]));
  assert.deepEqual(actions, { 'chapters/two.md': 'created', 'images/new.png': 'created', 'notes.md': 'edited', 'old.md': 'removed' });
  assert.equal(result.payload.results.find((item) => item.entryPath === 'notes.md').replacements, 2);
  assert.ok(result.payload.changedPaths.includes('manifest.json'));

  assert.equal((await readEntryBytes(archivePath, 'notes.md')).toString(), '# Notes\n\nalpha delta alpha\n');
  assert.deepEqual(await readEntryBytes(archivePath, 'images/pic.png'), picBefore);
  const listed = (await call(client, 'mdz_list_entries', { archivePath })).payload.map((entry) => entry.path);
  assert.ok(!listed.includes('old.md'));
  assert.ok(listed.includes('chapters/two.md'));
});

test('#3 a batch is all or nothing: one stale hash writes nothing', async () => {
  const { archivePath, hashes } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const result = await call(client, 'mdz_write_entry', {
    archivePath,
    writes: [{ entryPath: 'new.md', content: '# New\n' }],
    edits: [{ entryPath: 'notes.md', oldText: 'beta', newText: 'gamma', expectedEntryHash: hashes['notes.md'] }],
    removals: [{ entryPath: 'images/pic.png', expectedEntryHash: 'stale' }],
  });
  assert.equal(result.payload.error.code, 'CONTENT_CONFLICT');
  assert.match(result.payload.error.message, /^removals\[0\] \(images\/pic\.png\)/);
  assert.deepEqual(await fs.readFile(archivePath), before);
});

test('#3 batch guards: replacing needs a hash, one change per file, no mixing with a single write, entry point stays', async () => {
  const { archivePath, hashes } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const noHash = await call(client, 'mdz_write_entry', { archivePath, writes: [{ entryPath: 'notes.md', content: 'x' }] });
  assert.equal(noHash.payload.error.code, 'ENTRY_EXISTS');
  const twice = await call(client, 'mdz_write_entry', {
    archivePath,
    writes: [{ entryPath: 'notes.md', content: 'x', expectedEntryHash: hashes['notes.md'] }],
    removals: [{ entryPath: 'notes.md', expectedEntryHash: hashes['notes.md'] }],
  });
  assert.equal(twice.payload.error.code, 'DUPLICATE_ENTRY_PATH');
  const mixed = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'a.md', content: 'x', writes: [{ entryPath: 'b.md', content: 'y' }] });
  assert.equal(mixed.payload.error.code, 'AMBIGUOUS_CHANGES');
  const editNoHash = await call(client, 'mdz_write_entry', { archivePath, edits: [{ entryPath: 'notes.md', oldText: 'beta', newText: 'x' }] });
  assert.equal(editNoHash.payload.error.code, 'MISSING_EXPECTED_ENTRY_HASH');
  const empty = await call(client, 'mdz_write_entry', { archivePath, writes: [] });
  assert.equal(empty.payload.error.code, 'MISSING_CHANGES');
  const entryPoint = await call(client, 'mdz_write_entry', { archivePath, removals: [{ entryPath: 'index.md', expectedEntryHash: hashes['index.md'] }] });
  assert.equal(entryPoint.payload.error.code, 'ENTRY_IS_ENTRY_POINT');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

// #3 mdz_update_manifest -------------------------------------------------------------------

test('#3 mdz_update_manifest changes fields, keeps unknown ones, and can remove optional ones', async () => {
  const { archivePath } = await makeArchive();
  // Give the manifest a field this server doesn't know.
  const { MdzArchiveCore } = await import('@mdzip/core-js');
  const archive = await MdzArchiveCore.open(await fs.readFile(archivePath));
  const manifest = await archive.readManifest();
  const custom = await MdzArchiveCore.updateFiles(await fs.readFile(archivePath), [
    { path: 'manifest.json', content: JSON.stringify({ ...manifest, description: 'Old', 'x-custom': { keep: true } }, null, 2) },
  ]);
  await fs.writeFile(archivePath, new Uint8Array(await custom.blob.arrayBuffer()));

  const hash = await entryHash(archivePath, 'manifest.json');
  const result = await call(client, 'mdz_update_manifest', {
    archivePath,
    expectedEntryHash: hash,
    title: 'New title',
    mode: 'project',
    description: null,
    keywords: ['a', 'b'],
  });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.equal(result.payload.manifest.title, 'New title');
  assert.equal(result.payload.manifest.mode, 'project');
  assert.equal('description' in result.payload.manifest, false);
  assert.deepEqual(result.payload.manifest.keywords, ['a', 'b']);
  assert.deepEqual(result.payload.manifest['x-custom'], { keep: true });
  assert.equal(result.payload.entryHash, await entryHash(archivePath, 'manifest.json'));
  assert.equal(result.payload.postWriteValidation.isValid, true);
});

test('#3 mdz_update_manifest changes the entry point, but only to a Markdown file in the archive', async () => {
  const { archivePath } = await makeArchive();
  const hash = await entryHash(archivePath, 'manifest.json');
  const missing = await call(client, 'mdz_update_manifest', { archivePath, expectedEntryHash: hash, entryPoint: 'nope.md' });
  assert.equal(missing.payload.error.code, 'ENTRY_POINT_NOT_FOUND');
  assert.ok(missing.payload.error.candidatePaths.includes('notes.md'));
  const image = await call(client, 'mdz_update_manifest', { archivePath, expectedEntryHash: hash, entryPoint: 'images/pic.png' });
  assert.equal(image.payload.error.code, 'ENTRY_POINT_NOT_FOUND');

  const moved = await call(client, 'mdz_update_manifest', { archivePath, expectedEntryHash: hash, entryPoint: 'notes.md' });
  assert.equal(moved.isError, false, JSON.stringify(moved.payload));
  assert.equal(moved.payload.entryPoint, 'notes.md');
  assert.equal(moved.payload.manifest.entryPoint, 'notes.md');
});

test('#3 mdz_update_manifest is guarded by the manifest hash', async () => {
  const { archivePath } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const missing = await call(client, 'mdz_update_manifest', { archivePath, title: 'X' });
  assert.equal(missing.payload.error.code, 'MISSING_EXPECTED_ENTRY_HASH');
  const stale = await call(client, 'mdz_update_manifest', { archivePath, title: 'X', expectedEntryHash: 'stale' });
  assert.equal(stale.payload.error.code, 'CONTENT_CONFLICT');
  const nothing = await call(client, 'mdz_update_manifest', { archivePath, expectedEntryHash: await entryHash(archivePath, 'manifest.json') });
  assert.equal(nothing.payload.error.code, 'MISSING_CHANGES');
  const badMode = await call(client, 'mdz_update_manifest', { archivePath, mode: 'book', expectedEntryHash: 'x' });
  assert.equal(badMode.payload.error.code, 'INVALID_MANIFEST_FIELD');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

// #3 mdz_validate --------------------------------------------------------------------------

test('#3 mdz_validate reports a clean archive and changes nothing', async () => {
  const { archivePath } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const result = await call(client, 'mdz_validate', { archivePath });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.equal(result.payload.isValid, true);
  assert.deepEqual(result.payload.unresolvedLinks, []);
  assert.deepEqual(result.payload.unresolvedReferences, []);
  assert.deepEqual(result.payload.orphanedAssetPaths, []);
  assert.equal(result.payload.entryPoint, 'index.md');
  assert.equal(result.payload.title, 'Doc');
  assert.equal(result.payload.summary, 'No problems found.');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

test('#3 mdz_validate finds broken links and images and unused images', async () => {
  const { archivePath } = await makeArchive([
    {
      path: 'chapters/one.md',
      content: [
        '# One',
        '',
        '[ok](../notes.md#notes) [ok too](<../index.md>) [web](https://example.com) [anchor](#top)',
        '[gone](missing.md) [up](../../outside.md) [abs](/index.md)',
        '[ref]: ../nope.md',
        '[^1]: A footnote, not a link.',
        '![broken](../images/none.png)',
        '<a href="also-missing.md">html</a>',
        '`[code](not-checked.md)`',
        '```',
        '[fenced](not-checked-either.md)',
        '```',
        '',
      ].join('\n'),
    },
    { path: 'images/unused.png', contentBase64: PNG.toString('base64') },
  ]);
  const result = await call(client, 'mdz_validate', { archivePath });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  const links = result.payload.unresolvedLinks.map((item) => `${item.link}:${item.reason}`).sort();
  assert.deepEqual(links, ['../../outside.md:outside-archive', '../nope.md:not-found', '/index.md:invalid-path', 'also-missing.md:not-found', 'missing.md:not-found']);
  assert.ok(result.payload.unresolvedLinks.every((item) => item.sourcePath === 'chapters/one.md'));
  assert.deepEqual(result.payload.unresolvedReferences.map((item) => item.reference), ['../images/none.png']);
  assert.deepEqual(result.payload.orphanedAssetPaths, ['images/unused.png']);
  assert.match(result.payload.summary, /5 link\(s\) that don't resolve/);
});

test('#3 mdz_validate reports a file that is not an archive', async () => {
  const bad = path.join(temp, 'not-a-zip.mdz');
  await fs.writeFile(bad, 'this is not a zip file');
  const result = await call(client, 'mdz_validate', { archivePath: bad });
  assert.equal(result.isError, false);
  assert.equal(result.payload.isValid, false);
  assert.match(result.payload.errors[0], /Not a readable MDZip archive/);
});

// #5 mdz_edit_text -------------------------------------------------------------------------

test('#5 a unique match is replaced and everything around it is unchanged', async () => {
  const { archivePath, hashes } = await makeArchive();
  const picBefore = await readEntryBytes(archivePath, 'images/pic.png');
  const result = await call(client, 'mdz_edit_text', {
    archivePath,
    entryPath: 'index.md',
    oldText: 'See [notes](notes.md).',
    newText: 'Read the [notes](notes.md) first.',
    expectedEntryHash: hashes['index.md'],
  });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.equal(result.payload.replacements, 1);
  assert.equal((await readEntryBytes(archivePath, 'index.md')).toString(), '# Doc\n\nRead the [notes](notes.md) first.\n\n![pic](images/pic.png)\n');
  assert.equal(result.payload.entryHash, await entryHash(archivePath, 'index.md'));
  assert.deepEqual(await readEntryBytes(archivePath, 'images/pic.png'), picBefore);
  assert.deepEqual(result.payload.postWriteValidation.unresolvedLinks, []);
});

test('#5 no match, or several without replaceAll, fail and change nothing', async () => {
  const { archivePath, hashes } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const none = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: 'omega', newText: 'x', expectedEntryHash: hashes['notes.md'] });
  assert.equal(none.payload.error.code, 'TEXT_NOT_FOUND');
  const several = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: 'alpha', newText: 'x', expectedEntryHash: hashes['notes.md'] });
  assert.equal(several.payload.error.code, 'TEXT_NOT_UNIQUE');
  assert.match(several.payload.error.message, /found 2 times/);
  const emptyOld = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: '', newText: 'x', expectedEntryHash: hashes['notes.md'] });
  assert.equal(emptyOld.payload.error.code, 'MISSING_OLD_TEXT');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

test('#5 replaceAll replaces every occurrence and returns the count', async () => {
  const { archivePath, hashes } = await makeArchive();
  const result = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: 'alpha', newText: 'omega', replaceAll: true, expectedEntryHash: hashes['notes.md'] });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.equal(result.payload.replacements, 2);
  assert.equal((await readEntryBytes(archivePath, 'notes.md')).toString(), '# Notes\n\nomega beta omega\n');
});

test('#5 a stale or missing expectedEntryHash fails', async () => {
  const { archivePath } = await makeArchive();
  const before = await fs.readFile(archivePath);
  const stale = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: 'beta', newText: 'x', expectedEntryHash: 'stale' });
  assert.equal(stale.payload.error.code, 'CONTENT_CONFLICT');
  const missing = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'notes.md', oldText: 'beta', newText: 'x' });
  assert.equal(missing.payload.error.code, 'MISSING_EXPECTED_ENTRY_HASH');
  assert.deepEqual(await fs.readFile(archivePath), before);
});

test('#5 LF oldText matches a CRLF file, which keeps its CRLF line endings', async () => {
  // A .txt, since every write saves Markdown with LF (core-js); other text files keep their bytes.
  const crlf = Buffer.from('Windows\r\n\r\nline one\r\nline two\r\nline three\r\n');
  const { archivePath } = await makeArchive();
  const added = await call(client, 'mdz_write_entry', { archivePath, entryPath: 'windows.txt', contentBase64: crlf.toString('base64') });
  assert.equal(added.isError, false, JSON.stringify(added.payload));
  assert.deepEqual(await readEntryBytes(archivePath, 'windows.txt'), crlf);
  const result = await call(client, 'mdz_edit_text', {
    archivePath,
    entryPath: 'windows.txt',
    oldText: 'line one\nline two',
    newText: 'line 1\nline 1.5\nline 2',
    expectedEntryHash: added.payload.entryHash,
  });
  assert.equal(result.isError, false, JSON.stringify(result.payload));
  assert.equal((await readEntryBytes(archivePath, 'windows.txt')).toString(), 'Windows\r\n\r\nline 1\r\nline 1.5\r\nline 2\r\nline three\r\n');
});

test('#5 manifest.json and binary files are refused', async () => {
  const { archivePath, hashes } = await makeArchive();
  const manifest = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'manifest.json', oldText: 'Doc', newText: 'X', expectedEntryHash: 'x' });
  assert.equal(manifest.payload.error.code, 'MANIFEST_NOT_WRITABLE');
  const image = await call(client, 'mdz_edit_text', { archivePath, entryPath: 'images/pic.png', oldText: 'PNG', newText: 'X', expectedEntryHash: hashes['images/pic.png'] });
  assert.equal(image.payload.error.code, 'ENTRY_NOT_TEXT');
  const binary = await makeArchive([{ path: 'data.bin', contentBytes: [0, 159, 146, 150] }]);
  const bin = await call(client, 'mdz_edit_text', { archivePath: binary.archivePath, entryPath: 'data.bin', oldText: 'a', newText: 'b', expectedEntryHash: binary.hashes['data.bin'] });
  assert.equal(bin.payload.error.code, 'ENTRY_NOT_TEXT');
});

test('#5 the tool description steers small changes here and whole files to mdz_write_entry', async () => {
  const tools = (await client.listTools()).tools;
  const edit = tools.find((tool) => tool.name === 'mdz_edit_text');
  assert.match(edit.description, /small changes/);
  assert.match(edit.description, /mdz_write_entry to rewrite a whole file/);
});
