import { describe, expect, it } from 'vitest'
import { sanitizeHtml } from './html'

describe('sanitizeHtml', () => {
  it('keeps inline-styled text and markup as written', () => {
    const html = '<div style="position:absolute;inset:0;background:linear-gradient(#000, #548cff)"><p style="font-family:\'Anton\';font-size:96px"><b>Ship</b> <em>it</em><br />now</p></div>'
    expect(sanitizeHtml(html)).toBe(html)
  })

  it('drops scripts, styles and iframes with their contents, in any case', () => {
    expect(sanitizeHtml('<div>a<script>alert(1)</script><SCRIPT>alert(2)</SCRIPT><style>*{}</style><iframe src="https://x.co"></iframe>b</div>')).toBe('<div>ab</div>')
  })

  it('drops event handlers, classes, ids on html, and links but keeps their text', () => {
    expect(sanitizeHtml('<div onclick="x()" onMouseOver="y()" class="c" id="d"><a href="javascript:alert(1)">tap</a></div>')).toBe('<div>tap</div>')
  })

  it('drops style declarations that load or run something, and keeps the rest', () => {
    const cases = [
      'background:url(https://evil.co/a.png)',
      "background-image:URL('x.png')",
      "background:image-set('https://evil.co/a.png' 1x)",
      'width:expression(alert(1))',
      'background:javascript:alert(1)',
      'behavior:url(x.htc)',
      '-moz-binding:url(x.xml)',
      'background:u\\72l(x.png)',
      'color:re/**/d',
    ]
    for (const bad of cases) expect(sanitizeHtml(`<div style="color:#fff;${bad};font-size:12px"></div>`)).toBe('<div style="color:#fff;font-size:12px"></div>')
    expect(sanitizeHtml('<div style="@import \'x.css\'"></div>')).toBe('<div></div>')
  })

  it('keeps SVG with its camelCase names, local gradient references, and nothing that reaches outside', () => {
    const svg =
      '<svg viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="fade" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#000"></stop></linearGradient></defs><path d="M0 0L10 10" fill="url(#fade)" stroke="#fff" stroke-width="4"></path></svg>'
    expect(sanitizeHtml(svg)).toBe(svg)
    expect(sanitizeHtml('<SVG VIEWBOX="0 0 1 1"><LINEARGRADIENT id="g"></LINEARGRADIENT></SVG>')).toBe('<svg viewBox="0 0 1 1"><linearGradient id="g"></linearGradient></svg>')
    expect(sanitizeHtml('<svg><rect fill="url(https://evil.co/x)" width="10" /><image href="https://evil.co/x.png" /><use href="#a" /><a href="#"><text>hi</text></a><foreignObject><div>x</div></foreignObject></svg>')).toBe(
      '<svg><rect width="10"></rect><text>hi</text><div>x</div></svg>',
    )
  })

  it('keeps an img only when it shows a photo by id', () => {
    expect(sanitizeHtml('<img src="photo:ph_abc12345" alt="Me" style="width:100%" />')).toBe('<img src="photo:ph_abc12345" alt="Me" style="width:100%" />')
    expect(sanitizeHtml("<img src='photo:ph_abc12345'>")).toBe('<img src="photo:ph_abc12345" />')
    expect(sanitizeHtml('<img src=photo:ph_abc12345>')).toBe('<img src="photo:ph_abc12345" />')
    for (const src of ['https://evil.co/a.png', '//evil.co/a.png', 'data:image/png;base64,AAAA', 'javascript:alert(1)', 'photo:nope', 'photo:ph_abc12345 x', 'frame:1200']) {
      expect(sanitizeHtml(`<div><img src="${src}" /></div>`)).toBe('<div></div>')
    }
    expect(sanitizeHtml('<img onerror="alert(1)" />')).toBe('')
  })

  it('is idempotent', () => {
    const once = sanitizeHtml('<div style="color:red;background:url(x)" onclick="y()"><svg viewBox="0 0 1 1"><circle r="1" fill="url(#g)" /></svg><img src="photo:ph_abc12345"></div>')
    expect(sanitizeHtml(once)).toBe(once)
  })
})
