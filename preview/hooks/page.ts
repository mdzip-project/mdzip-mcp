// The page the browser pane shows for an archive: its entry document rendered
// by the MDZip renderer, with its pictures, in one file the pane will open.

import { renderMdzPage } from './vendor/mdzip-render.js'

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function kb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

// The browser pane opens a local page by copying it whole into a data: URL,
// and refuses a file over about 512 KiB: so nothing beside the page loads,
// and the page, pictures included, stays under this many bytes.
export const PAGE_MAX = 500_000
// A picture's address in the rendered HTML. It is then moved to a data-mdz-*
// attribute, so the browser doesn't try to load it, and the page's script sets
// the real one.
const PIC_TOKEN = 'mdz-pic:'

const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4',
}

// The page's look: plain and readable, following the app's light or dark theme.
const PAGE_STYLE = `<style>
:root { color-scheme: light dark; }
body { font: 16px/1.6 system-ui, sans-serif; max-width: 860px; margin: 0 auto; padding: 24px 32px 64px; }
img, video { max-width: 100%; height: auto; }
pre { padding: 12px 16px; overflow: auto; border-radius: 6px; background: rgba(127,127,127,.12); }
code { font-family: ui-monospace, Consolas, monospace; font-size: .92em; }
:not(pre) > code { padding: .1em .35em; border-radius: 4px; background: rgba(127,127,127,.15); }
table { border-collapse: collapse; } th, td { border: 1px solid rgba(127,127,127,.4); padding: 4px 10px; }
blockquote { margin: 0; padding: 0 1em; border-left: 4px solid rgba(127,127,127,.4); opacity: .85; }
hr { border: 0; border-top: 1px solid rgba(127,127,127,.35); }
a { color: #4c8dff; }
.mdz-left-out { display: inline-block; padding: 2px 8px; border: 1px dashed rgba(127,127,127,.6); border-radius: 4px; font-size: .9em; opacity: .8; }
.mdz-note { margin-top: 2em; padding: 10px 14px; border-radius: 6px; background: rgba(255,170,0,.15); }
</style>`

// Each picture is in the page once, however often the document shows it (a
// chat export repeats its avatars hundreds of times), and this script puts it
// in place. Only it runs: the policy allows no other script, the document's
// own included, and no network.
const PAGE_SCRIPT = `const data = JSON.parse(document.getElementById('mdz-pics').textContent);
for (const el of document.querySelectorAll('[data-mdz-src],[data-mdz-poster],[data-mdz-srcset]')) {
  for (const attr of ['src', 'poster', 'srcset']) {
    const value = el.getAttribute('data-mdz-' + attr);
    if (value === null) continue;
    el.removeAttribute('data-mdz-' + attr);
    const hash = value.indexOf('#');
    const key = hash < 0 ? value : value.slice(0, hash);
    const uri = data.pics[key];
    if (uri) {
      el.setAttribute(attr, uri + (hash < 0 ? '' : value.slice(hash)));
    } else {
      const note = document.createElement('span');
      note.className = 'mdz-left-out';
      note.textContent = 'Picture left out to fit the browser pane: ' + (data.names[key] || key);
      (el.closest('picture, video, audio') || el).replaceWith(note);
      break;
    }
  }
}`

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
}

function toBase64(bytes: Uint8Array): string {
  return (bytes as unknown as { toBase64(): string }).toBase64()
}

function randomNonce(): string {
  let text = ''
  for (let i = 0; i < 4; i++) text += Math.random().toString(36).slice(2, 10)
  return text
}

/**
 * The text cut at a line that starts a tag, so the page fits in about
 * `maxBytes`; the browser closes what the cut leaves open.
 */
function cutHtml(html: string, maxBytes: number, bytes: number): string {
  const at = html.lastIndexOf('\n<', Math.floor((html.length * maxBytes) / bytes))
  return at > 0 ? html.slice(0, at) : ''
}

export type PageResult = { html: string; title: string | null; entryPoint: string; leftOut: number; cut: boolean }

/**
 * Renders the archive's entry document as one HTML page under PAGE_MAX: the
 * text first (cut short if it alone is too long), then as many pictures as
 * fit, smallest first; the rest show as a note.
 */
export async function buildPage(bytes: Uint8Array, fallbackTitle: string): Promise<PageResult> {
  const encoder = new TextEncoder()
  const size = (text: string) => encoder.encode(text).length
  const nonce = randomNonce()
  const head = (title: string) =>
    `<!DOCTYPE html>\n<html><head><meta charset="utf-8">\n` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; img-src data:; media-src data:; style-src 'unsafe-inline'">\n` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title)}</title>\n${PAGE_STYLE}\n</head>\n<body>\n`

  const render = (inlineLinkedSvg: boolean) =>
    renderMdzPage(bytes, { sanitize: false, inlineLinkedSvg, assetUrl: fileName => PIC_TOKEN + fileName })
  let page = await render(true)
  // A linked SVG drawn into the text can be large: as a picture it can be left out instead.
  if (size(page.html) > PAGE_MAX / 2) page = await render(false)
  const title = page.title ?? fallbackTitle

  const cutNote = `\n<p class="mdz-note">The rest of this document is too long for the browser pane. Open the file in MDZip Studio, or use the preview's text view, to read it all.</p>\n`
  // The picture data and its script, with no pictures yet: a fixed cost.
  const frame = (picsJson: string) =>
    `\n<script type="application/json" id="mdz-pics">${picsJson}</script>\n<script nonce="${nonce}">${PAGE_SCRIPT}</script>\n</body></html>\n`
  const fixed = size(head(title)) + size(frame('{"pics":{},"names":{}}')) + size(cutNote) + 4096

  let text = page.html.replace(new RegExp(`(\\s)(src|poster|srcset)="${PIC_TOKEN}`, 'g'), '$1data-mdz-$2="')
  let cut = false
  const textBytes = size(text)
  if (fixed + textBytes > PAGE_MAX) {
    // A quarter of the room stays for pictures, so a cut chat keeps its avatars.
    const room = Math.floor((PAGE_MAX - fixed) * 0.75)
    let kept = text
    let keptBytes = textBytes
    // The cut is placed by proportion; text of mixed widths (emoji) may need another.
    while (keptBytes > room && kept !== '') {
      kept = cutHtml(kept, room, keptBytes)
      keptBytes = size(kept)
    }
    text = kept + cutNote
    cut = true
  }

  // The pictures the kept text uses, smallest first, while they fit.
  const used = page.assets.filter(asset => text.includes(`="${asset.fileName}`))
  used.sort((a, b) => a.bytes.length - b.bytes.length)
  const pics: Record<string, string> = {}
  const names: Record<string, string> = {}
  for (const asset of used) names[asset.fileName] = `${baseName(asset.archivePath)} (${kb(asset.bytes.length)})`
  // Room for every label up front: a picture left out keeps its label.
  let room = PAGE_MAX - fixed - size(text) - size(JSON.stringify(names))
  let leftOut = 0
  for (const asset of used) {
    const ext = asset.fileName.slice(asset.fileName.lastIndexOf('.') + 1).toLowerCase()
    const cost = Math.ceil(asset.bytes.length / 3) * 4 + 40 + asset.fileName.length * 2
    if (cost > room) {
      leftOut++
      continue
    }
    pics[asset.fileName] = `data:${MEDIA_TYPES[ext] ?? 'application/octet-stream'};base64,${toBase64(asset.bytes)}`
    room -= cost
    delete names[asset.fileName]
  }

  const json = JSON.stringify({ pics, names }).replace(/</g, '\\u003c')
  return { html: head(title) + text + frame(json), title, entryPoint: page.entryPoint, leftOut, cut }
}
