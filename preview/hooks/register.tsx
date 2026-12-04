import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { PreviewView } from '../types'
import { htmlToMarkdown } from './html'
import { buildPage } from './page'
import { MdzArchiveCore } from './vendor/mdzip-render.js'
import type { MdzArchiveEntryInfo } from './vendor/mdzip-render.js'

// The preview's pane: folders to pick from, then documents and pictures.
const PANE = 'mdzip-preview'
// Change the tag when PreviewView's fields change: it declines a value an
// earlier version stored, which outlives a reload.
const view = atom({ plugin: 'mdzip-preview', key: 'view' } as const, null, { shape: 'view-2' })
// A folder listing shows at most this many entries.
const LIST_MAX = 200

// One drawing holds at most 100000 characters, pictures (as base64) included.
// Keep room for the header, the document list and the engine's own framing.
const DRAW_BUDGET = 90_000
// $.fs.read answers at most 4 MiB a call; larger files are read by ranges.
const READ_CHUNK = 4 * 1024 * 1024
// Pressing these links is handled here; the app never opens them as files.
const DOC_PATH = '/mdzip-preview/doc/'
const PIC_PATH = '/mdzip-preview/pic/'
const DOC_LINK = 'file://' + DOC_PATH
const PIC_LINK = 'file://' + PIC_PATH

type Opened = {
  key: string
  archive: MdzArchiveCore
  entry: string
  mode: string
  title: string
  docs: string[]
  info: Map<string, MdzArchiveEntryInfo>
}

// The last few archives opened, so a redraw doesn't unzip again.
const cache = new Map<string, Opened>()

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function baseName(path: string): string {
  return path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path
}

function kb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

function base64Length(bytes: number): number {
  return Math.ceil(bytes / 3) * 4 + 40
}

function fromBase64(s: string): Uint8Array {
  return (Uint8Array as unknown as { fromBase64(s: string): Uint8Array }).fromBase64(s)
}

/** A path typed after /mdz, selected, or a link's href, as a file path; null for a web address. */
function cleanPath(raw: string): string | null {
  let text = raw.trim().replace(/^["'<]+|["'>]+$/g, '')
  if (/^https?:/i.test(text)) return null
  if (/^file:/i.test(text)) {
    text = text.replace(/^file:\/\/(localhost)?/i, '')
    // file:///C:/x.mdz → C:/x.mdz
    if (/^\/[A-Za-z]:/.test(text)) text = text.slice(1)
    text = text.replace(/[?#].*$/, '')
    try {
      text = decodeURIComponent(text)
    } catch {
      // keep as written
    }
  }
  text = text.replace(/\\/g, '/')
  return text === '' ? null : text
}

/** The same, kept only when it names an .mdz file. */
function toMdzPath(raw: string): string | null {
  const text = cleanPath(raw)
  return text !== null && /\.mdz$/i.test(text) ? text : null
}

/** The folder a path is in; a drive's root (`F:/`) is its own parent. */
function parentDir(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const at = trimmed.lastIndexOf('/')
  if (at < 0) return trimmed
  const parent = trimmed.slice(0, at)
  return parent === '' ? '/' : /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : `${dir}/${name}`
}

/** The path made absolute (the session's folder for a relative one), with forward slashes. */
async function absolute($: EngineInterface, path: string): Promise<string> {
  const stat = await $.fs.stat(path, { resolve: true })
  return (stat.realPath ?? path).replace(/\\/g, '/')
}

async function readAll($: EngineInterface, path: string, size: number): Promise<Uint8Array> {
  if (size <= READ_CHUNK) {
    const { base64 } = await $.fs.read(path, { as: 'bytes' })
    return fromBase64(base64)
  }
  const out = new Uint8Array(size)
  for (let offset = 0; offset < size; offset += READ_CHUNK) {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length: Math.min(READ_CHUNK, size - offset) })
    out.set(fromBase64(base64), offset)
  }
  return out
}

async function openArchive($: EngineInterface, path: string): Promise<Opened> {
  const stat = await $.fs.stat(path)
  if (stat.kind !== 'file') throw new Error(`Not a file: ${path}`)
  const key = `${path}|${stat.size}|${stat.mtimeMs}`
  const hit = cache.get(path)
  if (hit?.key === key) return hit

  const archive = await MdzArchiveCore.open(await readAll($, path, stat.size))
  const entry = await archive.resolveEntryPoint()
  const mode = await archive.resolveMode()
  const manifest = await archive.readManifest()
  const entries = archive.listEntries()
  const info = new Map(entries.map(one => [one.path, one]))
  const docs = entries.filter(one => one.isMarkdown && !one.isDirectory).map(one => one.path)
  docs.sort((a, b) => (a === entry ? -1 : b === entry ? 1 : a.localeCompare(b)))
  const title = typeof manifest?.title === 'string' && manifest.title.trim() ? manifest.title.trim() : baseName(path)

  const opened: Opened = { key, archive, entry, mode, title, docs, info }
  cache.set(path, opened)
  if (cache.size > 3) cache.delete(cache.keys().next().value as string)
  return opened
}

// `![alt](target "title")` or `[text](target)`, one level of nested brackets in the text.
const LINK_RE = /(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g

type Prepared = { markdown: string; pressable: string[]; held: number }

/**
 * Makes a document drawable: pictures inline as data: URLs while they fit the
 * drawing's budget (the rest become links that open the picture alone), and
 * links to other entries become links the pane follows itself.
 */
async function prepare(opened: Opened, doc: string, text: string, room: number): Promise<Prepared> {
  const { archive, info } = opened
  const pressable = new Set<string>()
  let budget = room - text.length
  let held = 0
  const parts: (string | Promise<string>)[] = []
  let last = 0

  for (const match of text.matchAll(LINK_RE)) {
    const [whole, bang, label, rawTarget] = match
    const at = match.index ?? 0
    parts.push(text.slice(last, at))
    last = at + whole.length

    const target = (rawTarget ?? '').replace(/^<|>$/g, '')
    let path: string | null = null
    if (!/^[a-z][a-z0-9+.-]*:/i.test(target) && !target.startsWith('#') && target !== '') {
      try {
        path = MdzArchiveCore.resolvePath(doc, target)
      } catch {
        path = null
      }
    }
    const entry = path === null ? undefined : info.get(path)
    if (path === null || entry === undefined || entry.isDirectory) {
      parts.push(whole)
      continue
    }

    if (bang === '!' && entry.isImage) {
      const cost = base64Length(entry.byteSize ?? Number.MAX_SAFE_INTEGER)
      if (cost <= budget) {
        budget -= cost
        const resolved = path
        parts.push(archive.readDataUri(resolved).then(uri => `![${label ?? ''}](${uri})`))
      } else {
        held += 1
        const href = PIC_LINK + encodeURIComponent(path)
        pressable.add(href)
        const size = entry.byteSize === undefined ? '' : `, ${kb(entry.byteSize)}`
        parts.push(`[🖼 ${label || baseName(path)}${size} — show picture](${href})`)
      }
      continue
    }

    const href = entry.isMarkdown ? DOC_LINK + encodeURIComponent(path) : entry.isImage ? PIC_LINK + encodeURIComponent(path) : null
    if (href === null) {
      parts.push(whole)
      continue
    }
    pressable.add(href)
    parts.push(`${bang}[${label ?? ''}](${href})`)
  }
  parts.push(text.slice(last))

  return { markdown: (await Promise.all(parts)).join(''), pressable: [...pressable], held }
}

/**
 * Renders the archive's entry-point document as an HTML page with the MDZip
 * renderer and opens it in the app's browser pane. Returns a message for the
 * person.
 */
async function openInBrowser($: EngineInterface, archivePath: string): Promise<string> {
  const stat = await $.fs.stat(archivePath)
  const bytes = await readAll($, archivePath, stat.size)
  const temp = ((await $.env.get('TEMP')) ?? (await $.env.get('TMPDIR')) ?? '/tmp').replace(/\\/g, '/')
  const stem = baseName(archivePath).replace(/\.mdz$/i, '').replace(/[^\w.-]+/g, '-')
  const file = `${temp.replace(/\/+$/, '')}/mdzip-preview/${stem}/index.html`

  const page = await buildPage(bytes, baseName(archivePath))
  await $.fs.write(file, page.html)

  const url = `file:///${file.replace(/^\/+/, '')}`.replace(/ /g, '%20').replace(/#/g, '%23')
  const opened = await $.tool.call({ tool: 'mcp__Claude_Browser__navigate', url })
  if (opened.deny !== undefined) return `The browser pane refused it: ${opened.deny}`
  if (opened.isError) return `The browser pane couldn't open it: ${String(opened.text ?? '')}`
  const notes: string[] = []
  if (page.cut) notes.push('it was cut short to fit the browser pane')
  if (page.leftOut > 0) notes.push(`${page.leftOut === 1 ? '1 picture was' : `${page.leftOut} pictures were`} left out to fit`)
  return `Opened ${page.entryPoint} in the browser pane${notes.length > 0 ? `; ${notes.join(', and ')}.` : '.'}`
}

/** openInBrowser with its failure turned into a message. */
async function browse($: EngineInterface, archivePath: string): Promise<string> {
  try {
    return await openInBrowser($, archivePath)
  } catch (err) {
    return `Couldn't open ${baseName(archivePath)} in the browser pane: ${errText(err)}`
  }
}

function paneTitle(target: PreviewView): string {
  return baseName(target.path ?? target.folder) || target.folder
}

/** Shows a view, bringing the pane forward: it may sit behind another tab. */
async function show($: EngineInterface, target: PreviewView): Promise<void> {
  await update($, view, () => target)
  await $.ui.open({ id: PANE, title: paneTitle(target), focus: true })
}

/** The view for a folder or an .mdz file; a message when the path is neither. */
async function viewFor($: EngineInterface, raw: string): Promise<PreviewView | string> {
  const cleaned = cleanPath(raw)
  if (cleaned === null) return `Not a local path: ${raw}`
  let path: string
  let kind: string
  try {
    path = await absolute($, cleaned)
    kind = (await $.fs.stat(path)).kind
  } catch (err) {
    return `Can't open ${cleaned}: ${errText(err)}`
  }
  if (kind === 'dir') return { folder: path, path: null, doc: null, picture: null }
  if (kind === 'file' && /\.mdz$/i.test(path)) return { folder: parentDir(path), path, doc: null, picture: null }
  return `Not a folder or an .mdz file: ${path}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'mdz',
      description: 'Open an .mdz file in the browser pane, or pick one from a folder: /mdz [file or folder]',
    })
    return next(e)
  })

  on('command.run', { command: 'mdz' }, async ($, e) => {
    const args = e.args.trim()
    if (args === '') {
      const current = await read($, view)
      if (current !== null) {
        await $.ui.open({ id: PANE, title: paneTitle(current), focus: true })
        return { text: `MDZip preview reopened: ${current.path ?? current.folder}` }
      }
    }
    // No argument and nothing open yet: browse the session's folder.
    const target = await viewFor($, args === '' ? '.' : args)
    if (typeof target === 'string') return { text: target }
    if (target.path !== null) {
      // A file goes straight to the browser pane; the picker remembers its folder.
      await update($, view, () => ({ ...target, path: null }))
      return { text: await browse($, target.path) }
    }
    await show($, target)
    return { text: `Browsing ${target.folder}` }
  })

  // Right-click a selected .mdz path in the desktop app. A path the app draws
  // as a file link (as it does most paths) gets the app's own menu, which asks
  // no mod; this covers the rest: selected text, inline code, other links.
  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const oneLine = (text: string | undefined) => {
      const t = text?.trim() ?? ''
      return t !== '' && !t.includes('\n') ? toMdzPath(t) : null
    }
    const path =
      (e.props.code && !e.props.code.isBlock ? oneLine(e.props.code.text) : null) ??
      oneLine(e.props.selection?.text) ??
      (e.props.link ? toMdzPath(e.props.link.href) : null)
    if (path === null) return next(e)

    const { Button, Text } = $.ui.resolve(e)
    return (
      <Button
        key="view-mdz"
        onPress={async () => {
          const target = await viewFor($, path)
          if (typeof target === 'string') $.ui.toast(target)
          else if (target.path !== null) $.ui.toast(await browse($, target.path))
          else await show($, target)
        }}
      >
        Open in MDZip preview <Text dimColor>{baseName(path)}</Text>
      </Button>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Markdown } = $.ui.resolve(e)
    const current = await read($, view)

    if (current === null) {
      return (
        <Box flexDirection="column">
          <Text bold>MDZip preview</Text>
          <Text>Type /mdz followed by an .mdz file to open it in the browser pane, or a folder to pick one from.</Text>
        </Box>
      )
    }

    // Browsing a folder: its subfolders and .mdz files.
    if (current.path === null) {
      const folder = current.folder
      const go = (change: Partial<PreviewView>) => show($, { ...current, doc: null, picture: null, ...change })
      let listed: { name: string; kind: string; size: number }[]
      try {
        listed = await $.fs.list(folder)
      } catch (err) {
        return (
          <Box flexDirection="column">
            <Text bold>Couldn't list {folder}</Text>
            <Text>{errText(err)}</Text>
          </Box>
        )
      }
      const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
      const dirs = listed.filter(one => one.kind === 'dir' && !one.name.startsWith('.') && one.name !== 'node_modules').sort(byName)
      const files = listed.filter(one => one.kind === 'file' && /\.mdz$/i.test(one.name)).sort(byName)
      const shownDirs = dirs.slice(0, LIST_MAX)
      const shownFiles = files.slice(0, Math.max(0, LIST_MAX - shownDirs.length))
      const parent = parentDir(folder)
      return (
        <Box flexDirection="column" gap={1}>
          <Box flexDirection="column">
            <Text bold>{baseName(folder) || folder}</Text>
            <Text dimColor>{folder}</Text>
          </Box>
          {parent !== folder && (
            <Button key="up" onPress={() => go({ folder: parent, path: null })}>
              ↑ {baseName(parent) || parent}
            </Button>
          )}
          {shownFiles.length > 0 && (
            <Box flexDirection="column">
              {shownFiles.map(one => (
                <Box key={`row:${one.name}`} flexDirection="row" gap={1}>
                  <Button key={`file:${one.name}`} onPress={async () => $.ui.toast(await browse($, joinPath(folder, one.name)))}>
                    {one.name} <Text dimColor>{kb(one.size)}</Text>
                  </Button>
                  <Button key={`text:${one.name}`} onPress={() => go({ path: joinPath(folder, one.name) })}>
                    <Text dimColor>text view</Text>
                  </Button>
                </Box>
              ))}
            </Box>
          )}
          {shownFiles.length === 0 && <Text dimColor>No .mdz files in this folder.</Text>}
          {shownDirs.length > 0 && (
            <Box flexDirection="row" flexWrap="wrap" gap={1}>
              {shownDirs.map(one => (
                <Button key={`dir:${one.name}`} onPress={() => go({ folder: joinPath(folder, one.name), path: null })}>
                  📁 {one.name}
                </Button>
              ))}
            </Box>
          )}
          {dirs.length + files.length > shownDirs.length + shownFiles.length && (
            <Text dimColor>Showing the first {LIST_MAX} entries.</Text>
          )}
        </Box>
      )
    }

    const toFolder = (
      <Button key="folder" onPress={() => show($, { ...current, path: null, doc: null, picture: null })}>
        ← {baseName(current.folder) || current.folder}
      </Button>
    )

    let opened: Opened
    try {
      opened = await openArchive($, current.path)
    } catch (err) {
      return (
        <Box flexDirection="column" gap={1}>
          {toFolder}
          <Text bold>Couldn't open {baseName(current.path)}</Text>
          <Text>{errText(err)}</Text>
          <Text dimColor>{current.path}</Text>
        </Box>
      )
    }
    const archivePath = current.path

    const doc = current.doc !== null && opened.info.has(current.doc) ? current.doc : opened.entry
    const goDoc = (path: string) => update($, view, v => (v === null ? v : { ...v, doc: path, picture: null }))
    const goPic = (path: string | null) => update($, view, v => (v === null ? v : { ...v, picture: path }))

    const header = (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" gap={1}>
          {toFolder}
          <Button
            key="browser"
            onPress={async () => $.ui.toast(await browse($, archivePath))}
          >
            Open in browser pane <Text dimColor>full HTML</Text>
          </Button>
        </Box>
        <Box flexDirection="column">
          <Text bold>{opened.title}</Text>
          <Text dimColor>
            {baseName(archivePath)} · {opened.mode} · {doc}
          </Text>
        </Box>
      </Box>
    )

    // One picture on its own.
    if (current.picture !== null) {
      const entry = opened.info.get(current.picture)
      const size = entry?.byteSize ?? 0
      const fits = entry !== undefined && base64Length(size) <= DRAW_BUDGET
      const uri = fits ? await opened.archive.readDataUri(current.picture) : ''
      return (
        <Box flexDirection="column" gap={1}>
          {header}
          <Button key="back" onPress={() => goPic(null)}>
            ← Back to the document
          </Button>
          <Text>
            {baseName(current.picture)} · {kb(size)}
          </Text>
          {fits ? (
            <Markdown text={`![${baseName(current.picture)}](${uri})`} />
          ) : (
            <Text>
              Too large to show here: this pane can hold about {kb((DRAW_BUDGET / 4) * 3)} of pictures at once. Open
              the file in MDZip Studio to see it.
            </Text>
          )}
        </Box>
      )
    }

    // The document list, for archives with more than one Markdown file.
    const listed = opened.docs.slice(0, 40)
    const nav =
      opened.docs.length > 1 ? (
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          {listed.map(path => (
            <Button key={`doc:${path}`} onPress={() => goDoc(path)}>
              {path === doc ? <Text bold>{path}</Text> : <Text dimColor>{path}</Text>}
            </Button>
          ))}
          {opened.docs.length > listed.length && <Text dimColor>+{opened.docs.length - listed.length} more</Text>}
        </Box>
      ) : null

    let text: string
    try {
      text = htmlToMarkdown(await opened.archive.readText(doc))
    } catch (err) {
      text = `*Couldn't read ${doc}: ${errText(err)}*`
    }
    let cut = false
    if (text.length > DRAW_BUDGET) {
      text = text.slice(0, DRAW_BUDGET)
      cut = true
    }
    const navChars = listed.reduce((n, path) => n + path.length + 16, 0)
    const prepared = await prepare(opened, doc, text, DRAW_BUDGET - navChars)

    return (
      <Box flexDirection="column" gap={1}>
        {header}
        {nav}
        <Markdown
          key="doc"
          text={prepared.markdown}
          pressableLinks={prepared.pressable.length > 0 ? prepared.pressable : undefined}
          onLinkPress={
            prepared.pressable.length > 0
              ? link => {
                  const href = link.href
                  if (href.includes(DOC_PATH)) {
                    return goDoc(decodeURIComponent(href.slice(href.indexOf(DOC_PATH) + DOC_PATH.length)))
                  }
                  if (href.includes(PIC_PATH)) {
                    return goPic(decodeURIComponent(href.slice(href.indexOf(PIC_PATH) + PIC_PATH.length)))
                  }
                  return undefined
                }
              : undefined
          }
        />
        {prepared.held > 0 && (
          <Text dimColor>
            {prepared.held === 1
              ? '1 picture is too large to draw inline; press its link to see it alone.'
              : `${prepared.held} pictures are too large to draw inline; press a link to see that picture alone.`}
          </Text>
        )}
        {cut && <Text dimColor>This document is longer than the pane can draw; the rest is cut off.</Text>}
      </Box>
    )
  })
}
