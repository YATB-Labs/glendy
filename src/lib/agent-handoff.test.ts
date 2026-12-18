import { describe, expect, it } from 'vitest'
import { agentFor, carouselPrompt, HANDOFF_AGENTS, previewOf, remixPrompt } from './agent-handoff'
import { shellQuote } from './format'

describe('carouselPrompt', () => {
  const base = { video: "3 things I'd tell new founders", carouselId: 'c1b2' }

  it('names only the board it made, and the style it was given', () => {
    const prompt = carouselPrompt({ ...base, style: { id: 'st_1', title: 'Verify voice' } })
    expect(prompt).toContain('get_carousel {"carouselId":"c1b2"}')
    expect(prompt).toContain('“3 things I\'d tell new founders”')
    expect(prompt).toContain('in my style “Verify voice”. get_style {"styleId":"st_1"}')
    expect(prompt).not.toContain('create_carousel')
  })

  it('lets the agent pick a look without a style, and keeps a long caption to one short line', () => {
    const prompt = carouselPrompt({ ...base, video: `${'word '.repeat(60)}\nsecond line`, style: null })
    expect(prompt).toContain('in a look that fits the video. list_styles')
    expect(prompt.split('\n')[0].length).toBeLessThan(220)
  })
})

describe('remixPrompt', () => {
  it('starts from the carousel and asks for the revision to undo', () => {
    expect(remixPrompt({ carouselId: 'c1', title: 'Salt', ask: 'Make it punchier.' })).toBe(
      'In glendy, carousel c1 (“Salt”):\nMake it punchier.\nStart with get_carousel. Change slides with update_frame and check each with get_frame. Pass a batchId, and tell me the revision number so I can undo it.',
    )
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
    const link = HANDOFF_AGENTS.cursor.connect.url('https://glendy.ai/api/mcp')
    expect(link).toMatch(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=glendy&config=/)
    expect(JSON.parse(atob(link.split('config=')[1]))).toEqual({ url: 'https://glendy.ai/api/mcp' })
  })
})

describe('agentFor', () => {
  it('maps live clients to tabs, Claude Code apart from Claude, in tab order', () => {
    expect(agentFor(['codex-mcp-client', 'Claude Code', 'claude-ai', 'Cursor', 'ChatGPT', 'something else'])).toEqual(['claude', 'chatgpt', 'cursor', 'claudeCode', 'codex'])
    expect(agentFor(['claude-code'])).toEqual(['claudeCode'])
    expect(agentFor([])).toEqual([])
  })
})
