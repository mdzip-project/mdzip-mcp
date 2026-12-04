import { expect, test } from 'claude-code/testing'

// A small DEFLATE archive made with `mdz create`: index.md with two PNGs
// (images/red.png, images/blue.png), a bold word, a link and a manifest.
const ARCHIVE = 'UEsDBBQAAAAIAAA1g12Xsy0+dgAAAI4AAAAIAAAAaW5kZXgubWQ9yjsKAjEQANB+TjFis5si6bcUT6B2yxYJM8ZgfiYTEE8vilg+eHs88jVaYbxwF4ATEzrbFoDd2pi2KSTruZvGpGv2M8AhDsb+GLbxd7k4+N8++L1zSYxKuRJJKRR+CtpMaHGNId+36SZS+2JMoleoujQ/a3gDUEsDBBQAAAAIAAA1g113WtHJWAAAAGIAAAAPAAAAaW1hZ2VzL2JsdWUucG5n6wzwc+flkuJiYGDg9fRwCWJgYJADYQ4mBgaGLUGWXxkYGDQ9XRxDKuYkT5i821n5iEHWlxUXF7v1S9miMMpPmEkxRDHf6DsddmA/AwMDg6ern8s6p4QmAFBLAwQUAAAACAAANYNdzl7CulsAAABeAAAADgAAAGltYWdlcy9yZWQucG5n6wzwc+flkuJiYGDg9fRwCWJgYNBgYGAQ4WBiYGAoUHnxhoGBQdXTxTGkYk7yDmV1c4WOxCuPArvddeW2VsAYEXlHIngYuHdm65W9zfzLwMDA4Onq57LOKaEJAFBLAwQUAAAACAAANYNdVAa0dPEAAAAGAgAADQAAAG1hbmlmZXN0Lmpzb26dkDtvwzAMhHf/CkJzLMuu0QBe07VAhk7ZXIltWFgPyHT6CPLfC0lBggAZio7SHb878lgBiDmgFgMcKwAA4UaLYgBhzQ+FOmurohwwzuRdElvZSSUqgFPSBBNPeWiOxS1C9GbRGK/cMYSJ9MiFUD5v42o90TnrNq1LaXWIeCD8vDqWOCV1zxzmoWneiffLq9TeNqV7iP4DNZ9fCZ4nc2UAoX3Ee02en3YU5Cap98so2f67RKKWFpfj6Ygjo8ls1T3WbVerh5e2H3o1qFb26/Wu3NR6Q2/0Fyc6jt9bT46Tl5zBL2nNhZLXNF4vFh2L6vQLUEsBAhQAFAAAAAgAADWDXZezLT52AAAAjgAAAAgAAAAAAAAAAAAAAAAAAAAAAGluZGV4Lm1kUEsBAhQAFAAAAAgAADWDXXda0clYAAAAYgAAAA8AAAAAAAAAAAAAAAAAnAAAAGltYWdlcy9ibHVlLnBuZ1BLAQIUABQAAAAIAAA1g13OXsK6WwAAAF4AAAAOAAAAAAAAAAAAAAAAACEBAABpbWFnZXMvcmVkLnBuZ1BLAQIUABQAAAAIAAA1g11UBrR08QAAAAYCAAANAAAAAAAAAAAAAAAAAKgBAABtYW5pZmVzdC5qc29uUEsFBgAAAAAEAAQA6gAAAMQCAAAAAA=='
const PATH = 'F:/Docs/deflate test.mdz'

test('/mdz on a file renders it and opens it straight in the browser pane', async ($, on) => {
  const writes: { path: string; data: unknown }[] = []
  const calls: unknown[] = []
  const opened: unknown[] = []
  on('command.register', () => ({ value: { command: 'mdz' } }))
  on('ui.open', (_, e) => {
    opened.push(e)
    return { value: { isPlaced: true } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.stat', (_, e) => ({
    value: { kind: 'file', size: Math.floor((ARCHIVE.length * 3) / 4) - (ARCHIVE.endsWith('==') ? 2 : ARCHIVE.endsWith('=') ? 1 : 0), mtimeMs: 1, isLink: false, realPath: e.path },
  }))
  on('fs.read', () => ({ value: { base64: ARCHIVE } }))
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, data: e.text ?? e.base64 })
    return { value: undefined }
  })
  on('env.get', (_, e) => ({ value: e.name === 'TEMP' ? 'C:/Temp' : undefined }))
  on('tool.call', (_, e) => {
    calls.push(e)
    return { result: {}, text: 'opened' }
  })

  await $.session.start({ cwd: 'F:/', surface: 'desktop', isInteractive: true })
  const ran = await $.command.run({ command: 'mdz', args: PATH } as Parameters<typeof $.command.run>[0])
  expect(ran).toEqual({ text: 'Opened index.md in the browser pane.' })
  // No mod pane in between.
  expect(opened).toEqual([])

  expect(writes.length).toBe(1)
  const page = writes[0]!
  // The engine hands hooks the path in the system's own form.
  expect(page.path.replace(/\\/g, '/')).toBe('C:/Temp/mdzip-preview/deflate-test/index.html')
  const html = String(page.data)
  expect(html).toContain('Content-Security-Policy')
  expect(html).toContain('<strong>bold</strong>')
  // Each picture is in the page once, and its one script (with the policy's
  // nonce) puts it in place; the document's own scripts can't run.
  const nonce = /script-src 'nonce-([a-z0-9]+)'/.exec(html)?.[1]
  expect(nonce).toBeTruthy()
  expect(html).toContain(`<script nonce="${nonce}">`)
  expect(html).toContain('<img data-mdz-src="')
  expect(html).not.toContain('mdz-pic:')
  expect(html.match(/data:image\/png;base64,/g)?.length).toBe(2)
  expect(html.length).toBeLessThan(500_000)
  expect(html).toContain('href="https://mdzip.org"')
  expect(calls).toEqual([expect.objectContaining({ tool: 'mcp__Claude_Browser__navigate', url: 'file:///C:/Temp/mdzip-preview/deflate-test/index.html' })])
})
