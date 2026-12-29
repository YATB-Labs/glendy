import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { notBoth, received, zodIssues } from './input-issues'

const issuesOf = (schema: z.ZodType, input: unknown) => {
  const parsed = schema.safeParse(input)
  if (parsed.success) throw new Error('expected a failure')
  return zodIssues(parsed.error, input)
}

describe('input issues', () => {
  it('names the field, the value sent and what fits, for each kind of zod failure', () => {
    const schema = z.object({
      color: z.string().regex(/^#[0-9a-f]{6}$/),
      opacity: z.number().max(1),
      tags: z.array(z.string()).min(1),
      id: z.uuid(),
      layers: z.array(z.object({ x: z.number() })),
    })
    const issues = issuesOf(schema, { color: '#FFFFFF', opacity: 2, tags: [], id: 'nope', layers: [{ x: null }] })
    expect(issues).toEqual([
      { path: 'color', message: expect.any(String), received: '"#FFFFFF"', expected: 'string matching /^#[0-9a-f]{6}$/' },
      { path: 'opacity', message: expect.any(String), received: '2', expected: 'number <= 1' },
      { path: 'tags', message: expect.any(String), received: '[]', expected: 'array with length >= 1' },
      { path: 'id', message: expect.any(String), received: '"nope"', expected: 'uuid string' },
      { path: 'layers.0.x', message: expect.any(String), received: 'null', expected: 'number' },
    ])
    expect(issuesOf(z.object({ name: z.string() }), {})).toEqual([{ path: 'name', message: expect.any(String), received: 'missing', expected: 'string' }])
    expect(issuesOf(z.object({ instructions: z.string().max(4000) }), { instructions: 'x'.repeat(4001) })).toEqual([
      {
        path: 'instructions',
        message: 'instructions is 4001 characters; the limit is 4000. Shorten instructions to 4000 characters or fewer and call again.',
        received: expect.stringContaining('xxxx'),
        expected: 'string with length <= 4000',
      },
    ])
    expect(issuesOf(z.object({}).refine(() => false, 'Never.'), {})).toEqual([{ path: '(root)', message: 'Never.', received: '{}', expected: 'Never.' }])
  })

  it('clips a long value so a big payload does not echo back whole', () => {
    expect(received('x'.repeat(500))).toHaveLength(121)
    expect(notBoth({ carouselId: 'c1', brandId: 'b1' }, 'carouselId', 'brandId')).toEqual({
      path: 'brandId',
      message: 'Give carouselId or brandId, not both.',
      received: '"b1"',
      expected: 'omitted when carouselId is given',
    })
  })
})
