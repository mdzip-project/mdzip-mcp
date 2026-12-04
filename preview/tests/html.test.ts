import { expect, test } from 'claude-code/testing'

import { htmlToMarkdown } from '../hooks/html'

test('a chat export: small avatars go, layout goes, text and photos stay', () => {
  const md = [
    '<div align="right">',
    '',
    '<img src="images/avatars/me.jpg" alt="Me" width="28" height="28" style="border-radius:50%;"> **Me** 9:12 PM',
    '',
    'Finished the new hilt.',
    '',
    '![An attached image](images/photo.jpg)',
    '',
    '</div>',
  ].join('\n')
  const out = htmlToMarkdown(md)
  expect(out).not.toContain('<')
  expect(out).not.toContain('avatars')
  expect(out).toContain('**Me** 9:12 PM')
  expect(out).toContain('![An attached image](images/photo.jpg)')
})

test('a picture with no size, or a large one, becomes a Markdown picture', () => {
  expect(htmlToMarkdown('<img src="a b.png" alt="A [x]">')).toBe('![A x](<a b.png>)')
  expect(htmlToMarkdown('<img src="big.png" width="400" height="300" />')).toBe('![](big.png)')
  expect(htmlToMarkdown('<img src="wide.png" width="28">')).toBe('![](wide.png)')
})

test('inline tags, links, breaks and rules', () => {
  expect(htmlToMarkdown('<b>bold</b> <em>it</em> <del>gone</del>')).toBe('**bold** *it* ~~gone~~')
  expect(htmlToMarkdown('see <a href="https://mdzip.org">the site</a>')).toBe('see [the site](https://mdzip.org)')
  expect(htmlToMarkdown('one<br>two<br/>three')).toBe('one\\\ntwo\\\nthree')
  expect(htmlToMarkdown('a<hr>b')).toBe('a\n\n---\n\nb')
  expect(htmlToMarkdown('<small>fine</small> <mark>print</mark><!-- note -->')).toBe('fine print')
  expect(htmlToMarkdown('<details><summary>More</summary>Hidden</details>')).toBe('\n\n**More**\n\nHidden')
})

test('code and unknown tags are left alone', () => {
  const fenced = ['```html', '<div><b>x</b></div>', '```', '<b>y</b>'].join('\n')
  expect(htmlToMarkdown(fenced)).toBe(['```html', '<div><b>x</b></div>', '```', '**y**'].join('\n'))
  expect(htmlToMarkdown('use `<b>` here <b>now</b>')).toBe('use `<b>` here **now**')
  expect(htmlToMarkdown('by <Arthur Conan Doyle> and <MdzipWorkspace>')).toBe('by <Arthur Conan Doyle> and <MdzipWorkspace>')
  expect(htmlToMarkdown('<table><tr><td>1</td></tr></table>')).toBe('<table><tr><td>1</td></tr></table>')
})
