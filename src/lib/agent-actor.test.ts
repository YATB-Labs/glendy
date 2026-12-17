import { describe, expect, it } from 'vitest'
import { actorPresentation, GLENDY_ACTOR, parseLiveActor, type LiveActor } from './agent-actor'
import { parseCarouselLiveEvent } from './carousel-live'

describe('actorPresentation', () => {
  it('gives the built-in Glendy agent its brand colors and distinct mascot style', () => {
    const style = actorPresentation(GLENDY_ACTOR)
    expect(style.isGlendy).toBe(true)
    expect(style.id).toBe('glendy')
    expect(style.bg).toBe('bg-brand-600')
    expect(style.ring).toBe('ring-brand-500')
  })

  it('maps known MCP clients (Claude variants, ChatGPT, Cursor) to distinct labels and colors', () => {
    const claudeVariants = ['claude-ai', 'Claude Code', 'claude-desktop']
    for (const name of claudeVariants) {
      const style = actorPresentation({ kind: 'mcp', clientName: name })
      expect(style.id).toBe('claude')
      expect(style.label).toBe('Claude')
      expect(style.isGlendy).toBe(false)
    }
    const claude = actorPresentation({ kind: 'mcp', clientName: 'claude-ai' })
    const chatgpt = actorPresentation({ kind: 'mcp', clientName: 'ChatGPT' })
    const cursor = actorPresentation({ kind: 'mcp', clientName: 'Cursor' })
    expect(chatgpt).toMatchObject({ id: 'chatgpt', label: 'ChatGPT', isGlendy: false })
    expect(cursor).toMatchObject({ id: 'cursor', label: 'Cursor', isGlendy: false })
    expect(new Set([claude.bg, chatgpt.bg, cursor.bg]).size).toBe(3)
  })

  it('gives unknown MCP clients a cleaned label and deterministic fallback color', () => {
    const a1 = actorPresentation({ kind: 'mcp', clientName: 'My Custom Agent' })
    const a2 = actorPresentation({ kind: 'mcp', clientName: '  my custom agent  ' })
    expect(a1.label).toBe('My Custom Agent')
    expect(a1.bg).toBe(a2.bg)
    expect(a1.isGlendy).toBe(false)
  })
})

describe('parseCarouselLiveEvent', () => {
  it('round-trips doc events with actor identity and touched frameIds', () => {
    const actor: LiveActor = { kind: 'mcp', clientName: 'claude-ai', clientVersion: '1.2.3', model: 'claude-sonnet-4' }
    const raw = JSON.stringify({ type: 'doc', revision: 4, batchId: 'b1', actor, frameIds: ['sl_a', 'sl_b'] })
    expect(parseCarouselLiveEvent(raw)).toEqual({ type: 'doc', revision: 4, batchId: 'b1', actor, frameIds: ['sl_a', 'sl_b'] })
  })

  it('parses glendy and web actors and drops invalid actors cleanly', () => {
    expect(parseLiveActor({ kind: 'glendy' })).toEqual(GLENDY_ACTOR)
    expect(parseLiveActor({ kind: 'web' })).toEqual({ kind: 'web' })
    expect(parseLiveActor({ kind: 'mcp', clientName: '   ' })).toBeUndefined()
  })
})
