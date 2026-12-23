import { describe, expect, it } from 'vitest'
import { agentFor, carouselPrompt, HANDOFF_AGENTS, MCP_PAGE_AGENTS, previewOf } from './agent-handoff'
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

describe('deep links', () => {
  it('carry the whole prompt encoded', () => {
    const prompt = 'a & b?\n“c”'
    for (const id of ['claude', 'chatgpt', 'cursor'] as const) {
      const open = HANDOFF_AGENTS[id].open
      const url = open.kind === 'link' ? open.url(prompt) : ''
      expect(decodeURIComponent(url.split(/[?]\w+=/)[1])).toBe(prompt)
    }
    expect(HANDOFF_AGENTS.claude.open.url('x')).toBe('https://claude.ai/new?q=x')
  })

  it('install Cursor with the MCP url in the config', () => {
    const link = HANDOFF_AGENTS.cursor.connect.steps[0].link.url('https://glendy.ai/api/mcp')
    expect(link).toMatch(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=glendy&config=/)
    expect(JSON.parse(atob(link.split('config=')[1]))).toEqual({ url: 'https://glendy.ai/api/mcp' })
  })
})

describe('connect steps', () => {
  it('every MCP page agent has steps, and the terminal ones carry the endpoint', () => {
    for (const id of MCP_PAGE_AGENTS) expect(HANDOFF_AGENTS[id].connect.steps.length).toBeGreaterThan(0)
    for (const id of ['claudeCode', 'codex'] as const) expect(HANDOFF_AGENTS[id].connect.steps[0].copy.text('https://x.test/api/mcp')).toContain('https://x.test/api/mcp')
  })
})

describe('agentFor', () => {
  it('maps live clients to tabs, Claude Code apart from Claude, in tab order', () => {
    expect(agentFor(['codex-mcp-client', 'Claude Code', 'claude-ai', 'Cursor', 'ChatGPT', 'something else'])).toEqual(['claude', 'chatgpt', 'cursor', 'claudeCode', 'codex'])
    expect(agentFor(['claude-code'])).toEqual(['claudeCode'])
    expect(agentFor([])).toEqual([])
  })
})
