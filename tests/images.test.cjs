// How image entries come back (mdzip-mcp only): viewable types as images, SVG as source + PNG,
// AVIF/ICO as a note.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { connect, makeTempDir } = require('./helpers.cjs');

// A 1x1 PNG.
const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const svg = (width, height, body = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="${width}" height="${height}" fill="#5b8db8"/>${body}</svg>`;

const LABEL = '<text x="20" y="60" font-family="Arial" font-size="24">Home</text>';

let temp;
let archive;
let client;

before(async () => {
  temp = await makeTempDir('mdzip-mcp-images-');
  archive = path.join(temp, 'images.mdz');
  // A real PNG outside the archive, which an SVG <image> points at; it must not be loaded.
  const outsidePng = path.join(temp, 'outside.png');
  await fs.writeFile(outsidePng, Buffer.from(PNG_1PX, 'base64'));
  const outsideHref = 'file:///' + outsidePng.replace(/\\/g, '/');

  client = await connect(['--root', temp]);
  const files = [
    {
      path: 'index.md',
      content: '# Images\n\n![Route](images/route.svg)\n\n![Dot](images/dot.png)\n\n![Icon](images/icon.ico)\n',
    },
    { path: 'images/dot.png', contentBase64: PNG_1PX },
    { path: 'images/route.svg', content: svg(320, 120, LABEL) },
    { path: 'images/no-label.svg', content: svg(320, 120) },
    { path: 'images/wide.svg', content: svg(4000, 1000) },
    { path: 'images/tall.svg', content: svg(100, 400) },
    { path: 'images/sized-1000.svg', content: svg(1000, 500) },
    { path: 'images/broken.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"><rect' },
    { path: 'images/external.svg', content: svg(320, 120, `<image href="${outsideHref}" width="320" height="120"/>`) },
    { path: 'images/huge-source.svg', content: svg(10, 10, `<!-- ${'x'.repeat(70 * 1024)} -->`) },
    { path: 'images/photo.avif', contentBase64: Buffer.from('not really avif').toString('base64') },
    { path: 'images/icon.ico', contentBase64: Buffer.from('not really ico').toString('base64') },
  ];
  const created = await client.callTool({ name: 'mdz_create_archive', arguments: { archivePath: archive, files } });
  assert.notEqual(created.isError, true, created.content[0].text);
});

after(async () => {
  await client?.close();
  await fs.rm(temp, { recursive: true, force: true });
});

async function readImage(entryPath) {
  const result = await client.callTool({ name: 'mdz_read_image', arguments: { archivePath: archive, entryPath } });
  assert.notEqual(result.isError, true, result.content[0]?.text);
  assert.match(result.content[0].text, /^Loaded /);
  return result.content.slice(1);
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(base64) {
  const bytes = Buffer.from(base64, 'base64');
  assert.equal(bytes.subarray(1, 4).toString('ascii'), 'PNG');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test('PNG comes back unchanged as an image block', async () => {
  const content = await readImage('images/dot.png');
  assert.equal(content.length, 1);
  assert.equal(content[0].type, 'image');
  assert.equal(content[0].mimeType, 'image/png');
  assert.equal(content[0].data, PNG_1PX);
});

test('SVG comes back as source text plus a PNG rendering', async () => {
  const content = await readImage('images/route.svg');
  assert.equal(content.length, 2);
  assert.equal(content[0].type, 'text');
  assert.match(content[0].text, /^SVG source of images\/route\.svg\. A PNG rendering follows \(800x300 px, from 320x120;/);
  assert.ok(content[0].text.endsWith(svg(320, 120, LABEL)), 'the full source is included');
  assert.equal(content[1].type, 'image');
  assert.equal(content[1].mimeType, 'image/png');
  assert.deepEqual(pngSize(content[1].data), { width: 800, height: 300 });
});

test('SVG text is drawn with the bundled font', async () => {
  const [, withLabel] = await readImage('images/route.svg');
  const [, withoutLabel] = await readImage('images/no-label.svg');
  assert.notEqual(withLabel.data, withoutLabel.data);
});

test('rendering is scaled to between 800 and 1568 px on the longest side', async () => {
  assert.deepEqual(pngSize((await readImage('images/wide.svg'))[1].data), { width: 1568, height: 392 });
  assert.deepEqual(pngSize((await readImage('images/tall.svg'))[1].data), { width: 200, height: 800 });
  assert.deepEqual(pngSize((await readImage('images/sized-1000.svg'))[1].data), { width: 1000, height: 500 });
});

test('an SVG that cannot be rendered comes back as source only', async () => {
  const content = await readImage('images/broken.svg');
  assert.equal(content.length, 1);
  assert.equal(content[0].type, 'text');
  assert.match(content[0].text, /could not be rendered to PNG/);
  assert.match(content[0].text, /<rect$/);
});

test('an SVG <image> pointing at a local file is not loaded', async () => {
  const [, external] = await readImage('images/external.svg');
  const [, plain] = await readImage('images/no-label.svg');
  assert.equal(external.data, plain.data);
});

test('long SVG source is cut off in the text block, the PNG is still returned', async () => {
  const content = await readImage('images/huge-source.svg');
  assert.equal(content.length, 2);
  assert.match(content[0].text, /the first 65536 are shown\. Use mdz_read_text for all of it\./);
  assert.ok(content[0].text.length < 66 * 1024);
  assert.equal(content[1].mimeType, 'image/png');
});

for (const [entry, mimeType] of [
  ['images/photo.avif', 'image/avif'],
  ['images/icon.ico', 'image/x-icon'],
]) {
  test(`${mimeType} comes back as a note, with no image block`, async () => {
    const content = await readImage(entry);
    assert.equal(content.length, 1);
    assert.equal(content[0].type, 'text');
    assert.match(content[0].text, new RegExp(`is ${mimeType.replace('+', '\\+')} \\(\\d+ bytes\\)\\. This server can't return that format`));
  });
}

test('mdz_review_document returns SVG as source + PNG, and no unviewable image blocks', async () => {
  const result = await client.callTool({ name: 'mdz_review_document', arguments: { archivePath: archive } });
  assert.notEqual(result.isError, true, result.content[0].text);
  const summary = JSON.parse(result.content[0].text);
  assert.deepEqual(
    summary.images.map((image) => image.path),
    ['images/route.svg', 'images/dot.png', 'images/icon.ico']
  );
  const rest = result.content.slice(2);
  assert.deepEqual(
    rest.map((block) => (block.type === 'image' ? `image ${block.mimeType}` : block.text.split(' ').slice(0, 3).join(' '))),
    ['SVG source of', 'image image/png', 'image image/png', 'images/icon.ico is image/x-icon']
  );
  for (const block of result.content.filter((b) => b.type === 'image')) {
    assert.ok(['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(block.mimeType));
  }
});
