import { describe, expect, it } from 'vitest'
import { carouselPrompt, previewOf, setupPrompt } from './agent-handoff'
import { shellQuote } from './format'

describe('carouselPrompt', () => {
  const post = { id: 'p1', caption: "3 things I'd tell new founders", permalink: 'https://www.tiktok.com/@dana/video/1' }
  const base = { brandId: 'b1', post, requestId: 'c1b2' }

  it('has the agent start the conversion, then show the board before it waits or designs', () => {
    const prompt = carouselPrompt({ ...base, style: null })
    expect(prompt).toContain(post.permalink)
    const order = ['convert_post {"brandId":"b1","postId":"p1","requestId":"c1b2"}', 'open the url', 'send me the url as a link now', 'videoStatus is "ready"', 'get_transcript', 'create_frame']
    const at = order.map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  it('names the video and the style it was given', () => {
    const prompt = carouselPrompt({ ...base, style: { id: 'st_1', title: 'Verify voice' } })
    expect(prompt).toContain('“3 things I\'d tell new founders”')
    expect(prompt).toContain('in my style “Verify voice”. get_style {"styleId":"st_1"}')
  })

  it('lets the agent pick a look without a style, and keeps a long caption to one short line', () => {
    const prompt = carouselPrompt({ ...base, post: { ...post, caption: `${'word '.repeat(60)}\nsecond line` }, style: null })
    expect(prompt).toContain('in a look that fits the video. list_styles')
    expect(prompt.split('\n')[0].length).toBeLessThan(220)
  })
})

describe('previewOf', () => {
  it('keeps a short prompt whole and the first paragraph when it fits', () => {
    expect(previewOf('short')).toBe('short')
    expect(previewOf('first\n\nsecond')).toBe('first')
  })

  it('cuts at a word and marks the cut', () => {
    const cut = previewOf('alpha beta gamma delta '.repeat(30), 50)
    expect(cut.endsWith(' …')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(52)
    expect(cut).toMatch(/(alpha|beta|gamma|delta) …$/)
  })
})

describe('shellQuote', () => {
  it('survives quotes in the prompt', () => {
    expect(shellQuote("it's “fine”")).toBe(`'it'\\''s “fine”'`)
  })
})

describe('setupPrompt', () => {
  it('has any agent add the server, sign in, then call verify_connection, and names no app', () => {
    const prompt = setupPrompt('https://x.test/api/mcp')
    const at = ['https://x.test/api/mcp', '2. Add the server', '3. Sign in', '4. Call verify_connection'].map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).not.toMatch(/claude|chatgpt|codex|cursor/i)
  })
})
