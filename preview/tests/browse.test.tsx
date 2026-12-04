import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'mdzip-preview',
  component: 'Pane',
  requestId: 'mdzip-preview',
  props: {
    title: 'Docs',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const FOLDER = 'F:/Shared Docs/Docs'

// Names with spaces and parentheses, as real folders have.
const LISTING: { name: string; kind: 'file' | 'dir' | 'other'; size: number; mtimeMs: number; isLink: boolean }[] = [
  { name: '.hidden', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
  { name: 'big archive (1).mdz', kind: 'file', size: 150 * 1024 * 1024, mtimeMs: 1, isLink: false },
  { name: 'notes.mdz', kind: 'file', size: 2048, mtimeMs: 1, isLink: false },
  { name: 'readme.txt', kind: 'file', size: 10, mtimeMs: 1, isLink: false },
  { name: 'sub folder', kind: 'dir', size: 0, mtimeMs: 0, isLink: false },
]

test('browsing a folder lists its .mdz files and subfolders', async ($, on) => {
  const opened: unknown[] = []
  on('command.register', () => ({ value: { command: 'mdz' } }))
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.stat', () => ({
    value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false, realPath: FOLDER },
  }))
  on('fs.list', () => ({ value: LISTING }))

  await $.session.start({ cwd: 'F:/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run({ command: 'mdz', args: FOLDER } as Parameters<typeof $.command.run>[0])
  expect(ran).toEqual({ text: `Browsing ${FOLDER}` })
  // The pane asks to come forward: it may open behind another tab.
  expect(opened).toEqual([expect.objectContaining({ id: 'mdzip-preview', focus: true })])

  for (const surface of ['desktop', 'terminal'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: FOLDER }))?.text).toBe(FOLDER)
    expect(await ui.find({ type: 'Button', key: 'file:notes.mdz' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'text:notes.mdz' })).toBeTruthy()
    expect(await ui.find({ type: 'Button', key: 'file:big archive (1).mdz' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /MB/ }))?.text).toBe('150 MB')
    expect(await ui.find({ type: 'Button', key: 'dir:sub folder' })).toBeTruthy()
    // Not an .mdz file, and hidden folders stay hidden.
    expect(await ui.find({ type: 'Button', key: 'file:readme.txt' })).toBeFalsy()
    expect(await ui.find({ type: 'Button', key: 'dir:.hidden' })).toBeFalsy()
    await ui.unmount()
  }
})
