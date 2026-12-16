import { describe, expect, it } from 'vitest'
import { MAX_HTML } from './carousel-doc'
import { extractHtmlColors, extractHtmlTextSlots, hasHtmlText, replaceHtmlColor, setHtmlTextSlot } from './html-layer'

describe('extractHtmlTextSlots and setHtmlTextSlot', () => {
  it('reads and updates a headline with <br /> and an inline italic span without touching tags or styles', () => {
    const html = '<div style="color:#0b0b0b">4 pasta<br /><span style="font-style:italic;color:#2f5bff">mistakes</span> you’re<br />probably making</div>'
    const slots = extractHtmlTextSlots(html)
    expect(slots.map((s) => s.text)).toEqual(['4 pasta', 'mistakes', 'you’re\nprobably making'])

    const next = setHtmlTextSlot(html, 1, 'habits')
    expect(next).toBe('<div style="color:#0b0b0b">4 pasta<br /><span style="font-style:italic;color:#2f5bff">habits</span> you’re<br />probably making</div>')

    const withBreak = setHtmlTextSlot(next!, 2, 'always\nforgetting')
    expect(withBreak).toBe('<div style="color:#0b0b0b">4 pasta<br /><span style="font-style:italic;color:#2f5bff">habits</span> always<br />forgetting</div>')
  })

  it('handles flex pills with decorative empty spans, SVG text, and pure-visual layers', () => {
    const pill = '<div style="display:flex"><span style="width:28px;height:28px;background:#2f5bff"></span>Salting the water</div>'
    expect(extractHtmlTextSlots(pill).map((s) => s.text)).toEqual(['Salting the water'])
    expect(setHtmlTextSlot(pill, 0, 'Boiling the water')).toBe(
      '<div style="display:flex"><span style="width:28px;height:28px;background:#2f5bff"></span>Boiling the water</div>',
    )

    const svg = '<svg viewBox="0 0 100 40"><rect fill="#000" width="100" height="40" /><text x="10" y="20" fill="#fff">Hello</text></svg>'
    expect(extractHtmlTextSlots(svg).map((s) => s.text)).toEqual(['Hello'])
    expect(setHtmlTextSlot(svg, 0, 'World')).toBe(
      '<svg viewBox="0 0 100 40"><rect fill="#000" width="100" height="40" /><text x="10" y="20" fill="#fff">World</text></svg>',
    )

    const bg = '<div style="width:100%;height:100%;background:#ffffff"></div>'
    expect(extractHtmlTextSlots(bg)).toEqual([])
    expect(hasHtmlText(bg)).toBe(false)
  })

  it('decodes entities for display and escapes tags, quotes, and photo-like strings on write', () => {
    const html = '<div>Salt &amp; &quot;pepper&quot; &#39;now&#39;</div>'
    expect(extractHtmlTextSlots(html).map((s) => s.text)).toEqual(['Salt & "pepper" \'now\''])

    const injected = setHtmlTextSlot(html, 0, '<script>alert(1)</script> src="photo:ph_other0001" id="x"')
    expect(injected).toBe('<div>&lt;script&gt;alert(1)&lt;/script&gt; src=&quot;photo:ph_other0001&quot; id=&quot;x&quot;</div>')
  })

  it('returns null when the slot is missing or the edit exceeds MAX_HTML', () => {
    expect(setHtmlTextSlot('<div>Hi</div>', 3, 'Bye')).toBeNull()
    expect(setHtmlTextSlot('<div>Hi</div>', 0, 'a'.repeat(MAX_HTML))).toBeNull()
  })
})

describe('extractHtmlColors and replaceHtmlColor', () => {
  it('extracts unique solid colors from inline styles and SVG paint attributes, skipping rgba alpha and text', () => {
    const html =
      '<div style="background:#fff;border:2px solid #0b0b0b;box-shadow:0 24px 50px rgba(0,0,0,0.12);color:rgb(47, 91, 255)">Use #ff0000 in text</div>' +
      '<svg><defs><linearGradient id="g"><stop offset="0" stop-color="#2F5BFF" /></linearGradient></defs><rect fill="url(#g)" stroke="#6b7280" /></svg>'
    expect(extractHtmlColors(html)).toEqual([
      { hex: '#ffffff', label: 'Background' },
      { hex: '#0b0b0b', label: 'Border' },
      { hex: '#2f5bff', label: 'Text' },
      { hex: '#6b7280', label: 'Stroke' },
    ])
  })

  it('leaves a gradient reference whose id looks like hex alone', () => {
    const html = '<svg><rect fill="url(#abc)" stroke="#abc" /></svg>'
    expect(extractHtmlColors(html)).toEqual([{ hex: '#aabbcc', label: 'Stroke' }])
    expect(replaceHtmlColor(html, '#aabbcc', '#000000')).toBe('<svg><rect fill="url(#abc)" stroke="#000000" /></svg>')
  })

  it('numbers duplicate roles and replaces only attribute colors, never text content', () => {
    const html = '<div style="background:#fff;color:#0b0b0b"><span style="background:#2f5bff"></span>#fff stays #fff</div>'
    expect(extractHtmlColors(html)).toEqual([
      { hex: '#ffffff', label: 'Background 1' },
      { hex: '#0b0b0b', label: 'Text' },
      { hex: '#2f5bff', label: 'Background 2' },
    ])
    expect(replaceHtmlColor(html, '#ffffff', '#f4f4f5')).toBe(
      '<div style="background:#f4f4f5;color:#0b0b0b"><span style="background:#2f5bff"></span>#fff stays #fff</div>',
    )
  })

  it('rejects invalid hex values', () => {
    expect(replaceHtmlColor('<div style="color:#fff">Hi</div>', '#ffffff', 'red')).toBeNull()
    expect(replaceHtmlColor('<div style="color:#fff">Hi</div>', '#ffffff', '#123456;background:url(x)')).toBeNull()
  })
})
