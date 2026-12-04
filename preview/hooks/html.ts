// The pane's Markdown element draws HTML as plain text, so the common tags are
// turned into Markdown first. Layout (align, style) has no Markdown form and
// is dropped; code (fenced blocks, inline spans) is never touched.

/** A sized picture this small (both sides, in px) is an icon or avatar: left out. */
const SMALL_PICTURE = 64

const INLINE_MARKS: Record<string, string> = {
  b: '**',
  strong: '**',
  i: '*',
  em: '*',
  del: '~~',
  s: '~~',
  strike: '~~',
}

// Tags whose text is kept and whose markup goes.
const UNWRAP = new Set([
  'abbr', 'article', 'aside', 'big', 'center', 'div', 'figcaption', 'figure', 'font', 'header', 'footer',
  'ins', 'kbd', 'mark', 'nav', 'section', 'small', 'span', 'sub', 'sup', 'u', 'var', 'wbr', 'details',
])

// Tags dropped with nothing left behind.
const DROP = new Set(['meta', 'link', 'source', 'col', 'colgroup'])

function attr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs)
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined
}

function size(value: string | undefined): number | undefined {
  if (value === undefined) return undefined
  const match = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(value)
  return match ? Number(match[1]) : undefined
}

function picture(attrs: string): string {
  const src = attr(attrs, 'src')
  if (src === undefined || src.trim() === '') return ''
  const width = size(attr(attrs, 'width'))
  const height = size(attr(attrs, 'height'))
  if (width !== undefined && height !== undefined && width <= SMALL_PICTURE && height <= SMALL_PICTURE) return ''
  const alt = (attr(attrs, 'alt') ?? '').replace(/[[\]\\]/g, '')
  const target = /[\s()<>]/.test(src) ? `<${src}>` : src
  return `![${alt}](${target})`
}

/** Converts the HTML in a stretch of Markdown text that holds no code. */
function convertProse(text: string): string {
  return (
    text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<img\b([^<>]*?)\/?>/gi, (_, attrs: string) => picture(attrs))
      .replace(/<a\b([^<>]*)>([\s\S]*?)<\/a\s*>/gi, (whole, attrs: string, inner: string) => {
        const href = attr(attrs, 'href')
        const label = inner.trim()
        if (href === undefined || href === '') return inner
        return label === '' ? '' : `[${label}](${/[\s()<>]/.test(href) ? `<${href}>` : href})`
      })
      .replace(/<summary\b[^<>]*>([\s\S]*?)<\/summary\s*>/gi, (_, inner: string) => `\n\n**${inner.trim()}**\n\n`)
      .replace(/<br\s*\/?>\s*/gi, '\\\n')
      .replace(/<hr\b[^<>]*\/?>/gi, '\n\n---\n\n')
      .replace(/<\/?p\b[^<>]*>/gi, '\n\n')
      .replace(/<code\b[^<>]*>([\s\S]*?)<\/code\s*>/gi, (_, inner: string) => (inner.includes('`') ? inner : `\`${inner}\``))
      .replace(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*?)\/?>/gi, (whole, _close: string, rawName: string) => {
        const name = rawName.toLowerCase()
        const mark = INLINE_MARKS[name]
        if (mark !== undefined) return mark
        if (UNWRAP.has(name) || DROP.has(name)) return ''
        return whole
      })
      // A line left holding only spaces by a removed tag.
      .replace(/^[ \t]+$/gm, '')
  )
}

/**
 * Turns the common HTML tags in a Markdown document into Markdown, leaving
 * fenced code, inline code and unknown tags as written.
 */
export function htmlToMarkdown(markdown: string): string {
  const lines = markdown.split(/\r?\n/)
  const out: string[] = []
  let prose: string[] = []
  let fence: string | null = null

  // Prose is converted a stretch at a time, so a tag or comment may span lines;
  // inline code is protected line by line.
  const flush = () => {
    if (prose.length === 0) return
    const protectedSpans: string[] = []
    const text = prose
      .map(line =>
        line.replace(/(`+)[^`]*?\1/g, span => {
          protectedSpans.push(span)
          return `\u0000${protectedSpans.length - 1}\u0000`
        }),
      )
      .join('\n')
    out.push(convertProse(text).replace(/\u0000(\d+)\u0000/g, (_, i: string) => protectedSpans[Number(i)] ?? ''))
    prose = []
  }

  for (const line of lines) {
    const opener = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (fence === null && opener) {
      flush()
      fence = opener[1] ?? null
      out.push(line)
    } else if (fence !== null) {
      out.push(line)
      if (new RegExp(`^\\s{0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`).test(line)) fence = null
    } else {
      prose.push(line)
    }
  }
  flush()
  return out.join('\n')
}

