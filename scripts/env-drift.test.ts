import { describe, expect, it } from 'vitest'
import { findDrift } from './env-drift.ts'

const set = (...k: string[]) => new Set(k)

describe('findDrift', () => {
  it('is clean when every source has the Infisical keys', () => {
    const all = ['A', 'B']
    const drift = findDrift(
      { example: set(...all), dev: set(...all), prod: set(...all), worker: set('A', 'B'), required: set('A', 'B') },
      set(),
    )
    expect(drift.clean).toBe(true)
  })

  it('lets an optional secret be absent from the Worker and secrets.required, but not from .dev.vars.example', () => {
    const all = ['A', 'META_WEBHOOK_VERIFY_TOKEN']
    const drift = findDrift({ example: set('A'), dev: set(...all), prod: set(...all), worker: set('A'), required: set('A') }, set())
    expect(drift.sources.map((s) => [s.source, s.missing])).toEqual([
      ['example', ['META_WEBHOOK_VERIFY_TOKEN']],
      ['dev', []],
      ['prod', []],
      ['worker', []],
      ['required', []],
    ])
  })

  it('reports missing and extra names per source, and required keys empty in prod', () => {
    const drift = findDrift(
      { example: set('A'), dev: set('A', 'B'), prod: set('A'), worker: set('A', 'OLD'), required: set('A', 'B') },
      set('A'),
    )
    expect(drift.clean).toBe(false)
    expect(drift.sources).toEqual([
      { source: 'example', missing: ['B'], extra: [] },
      { source: 'dev', missing: [], extra: [] },
      { source: 'prod', missing: ['B'], extra: [] },
      { source: 'worker', missing: ['B'], extra: ['OLD'] },
      { source: 'required', missing: [], extra: [] },
    ])
    expect(drift.emptyRequiredInProd).toEqual(['A'])
  })

  it('compares the sources it could read when Infisical is skipped', () => {
    const drift = findDrift({ example: set('A', 'B'), required: set('A') }, set())
    expect(drift.sources).toEqual([
      { source: 'example', missing: [], extra: [] },
      { source: 'required', missing: ['B'], extra: [] },
    ])
  })
})
