import { env, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureServerException: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async () => [] }))

const { generateImage, generateImageInput, getImageGeneration, refundAbandonedImages } = await import('./generate-image')
const { ImageGenerateWorkflow } = await import('./generate-image-workflow')
const { getWallet, walletBalanceMicros } = await import('#/server/billing/wallet')
const { listBrandAssets } = await import('./assets')
const { executeMcpTool, listMcpTools } = await import('#/server/mcp/tools')

const dana = { userId: 'u1' }
const testEnv = env as unknown as Record<string, unknown>
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

const objects = new Map<string, { bytes: Uint8Array; customMetadata?: Record<string, string> }>()
let started: string[]
/** What the model answers, one per call; the last repeats. */
let model: ReturnType<typeof vi.fn<(name: string, input: Record<string, unknown>) => Promise<unknown>>>

const step = {
  // Two tries for a step that throws, as the engine retries.
  do: async (_name: string, ...args: unknown[]) => {
    const fn = args.at(-1) as () => Promise<unknown>
    return fn().catch(fn)
  },
} as unknown as WorkflowStep
const runWorkflow = (generationId: string) =>
  new (ImageGenerateWorkflow as unknown as new () => InstanceType<typeof ImageGenerateWorkflow>)().run({ workflowName: 'glendy-image-generate', payload: { generationId } } as unknown as WorkflowEvent<{ generationId: string }>, step)

const fund = (cents: number, userId = 'u1') =>
  harness.current.sqlite.exec(`INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('cs_${userId}', 'topup', '${userId}', ${cents * 10_000}, 1)`)
const count = (table: string) => (harness.current.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n

beforeEach(() => {
  objects.clear()
  started = []
  model = vi.fn(async () => ({ state: 'Completed', result: { image: PNG.toString('base64') } }))
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES
      ('as_ref', 'b1', 'u1', 'photo', 'upload', 'ready', 'ref.png', 'image/png', 10, 'ref'),
      ('as_eve', 'b2', 'u2', 'photo', 'upload', 'ready', 'eve.png', 'image/png', 10, 'eve');
  `)
  objects.set('ref', { bytes: PNG })
  Object.assign(testEnv, {
    BILLING_ENABLED: 'true',
    BETTER_AUTH_URL: 'https://glendy.test',
    AI_GATEWAY_BASE_URL: '',
    AI_GATEWAY_TOKEN: 'unit',
    AI_GATEWAY_ID: 'gw',
    // The binding hides the HTTP status unless it is asked for the raw response.
    AI: {
      run: async (name: string, input: Record<string, unknown>, options: { returnRawResponse?: boolean }) => {
        const answer = await model(name, input)
        const response = answer instanceof Response ? answer : Response.json(answer)
        if (options.returnRawResponse) return response
        if (!response.ok) throw new Error(await response.text())
        return response.json()
      },
    },
    ASSET_ANALYZE: { create: async () => {} },
    IMAGE_GENERATE: { create: async ({ id }: { id: string }) => void started.push(id) },
    MEDIA: {
      head: async (key: string) => objects.get(key) ?? null,
      get: async (key: string) => {
        const found = objects.get(key)
        return found ? { size: found.bytes.byteLength, body: new Blob([found.bytes as Uint8Array<ArrayBuffer>]).stream() } : null
      },
      put: async (key: string, bytes: Uint8Array, options: { customMetadata?: Record<string, string> }) => void objects.set(key, { bytes, ...options }),
      delete: async (key: string) => void objects.delete(key),
    },
    IMAGES: { input: () => ({ transform: () => ({ output: async () => ({ response: () => new Response('jpeg') }) }) }) },
  })
})

const ask = async (input: Partial<Parameters<typeof generateImage>[1]> = {}, actor = dana) => generateImage(actor, { prompt: 'a cat', outputFormat: 'png', ...input })
const begun = async (input: Parameters<typeof ask>[0] = {}) => {
  const result = await ask(input)
  if (!result.ok) throw new Error(result.error)
  return result.generation
}
const read = async (generationId: string) => {
  const result = await getImageGeneration(dana, { generationId })
  if (!result.ok) throw new Error(result.error)
  return result.generation
}

// Flare, 1024x1024, medium: 1,449 published output tokens. The hold adds a token for each of the prompt's 5 bytes.
const COST = 43_470
const HOLD = COST + 5 * 5

describe('a generated image', () => {
  it('holds the most it can cost, joins the library, and is charged the published price', async () => {
    fund(500)
    const { generationId, heldUsd, balanceUsd } = await begun()
    expect([heldUsd, balanceUsd]).toEqual([HOLD / 1e6, 5 - HOLD / 1e6])
    expect(started).toEqual([generationId])

    await runWorkflow(generationId)
    expect(model.mock.calls).toEqual([['openai/gpt-image-2.6-flare', { prompt: 'a cat', size: '1024x1024', quality: 'medium', output_format: 'png' }]])
    const done = await read(generationId)
    expect(done).toMatchObject({ status: 'ready', costUsd: 0.04347, balanceUsd: 4.95653, url: `https://glendy.test/api/brands/b1/assets/${done.uploadId}/file` })
    const library = await listBrandAssets(dana, { brandId: 'b1' })
    expect(library.ok && library.assets.find((a) => a.id === done.uploadId)).toMatchObject({ contentType: 'image/png', width: 1, height: 1 })
    expect(await getWallet(dana)).toMatchObject({ wallet: { activity: [{ kind: 'image', status: 'ready', amountMicros: -COST }, { kind: 'topup' }] } })
  })

  it('charges the tokens the provider reports, but never more than the hold', async () => {
    fund(500)
    model.mockResolvedValueOnce({ result: { image: PNG.toString('base64'), usage: { input_tokens_details: { text_tokens: 2, image_tokens: 0 }, output_tokens: 1449 } } })
    model.mockResolvedValueOnce({ result: { image: PNG.toString('base64'), usage: { input_tokens_details: { text_tokens: 2, image_tokens: 0 }, output_tokens: 90_000 } } })
    const [first, second] = [await begun(), await begun()]
    await runWorkflow(first.generationId)
    await runWorkflow(second.generationId)
    expect((await read(first.generationId)).costUsd).toBe((COST + 10) / 1e6)
    expect((await read(second.generationId)).costUsd).toBe(HOLD / 1e6)
  })

  it('sends references from the brand’s library, in the shape each model takes', async () => {
    fund(500)
    const jpeg = `data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`
    await runWorkflow((await begun({ referenceUploadIds: ['as_ref'] })).generationId)
    await runWorkflow((await begun({ model: 'google/nano-banana-3', referenceUploadIds: ['as_ref'], outputFormat: 'png' })).generationId)
    expect(model.mock.calls[0][1]).toMatchObject({ images: [jpeg] })
    expect(model.mock.calls[1]).toEqual(['google/nano-banana-3', { prompt: 'a cat', aspect_ratio: '1:1', resolution: '1K', output_format: 'png', image_input: [jpeg] }])
    expect(await ask({ referenceUploadIds: ['as_eve', 'as_ref'] })).toEqual({ ok: false, error: 'reference_not_found', uploadIds: ['as_eve'] })
  })

  it('asks the model once when a later step runs again', async () => {
    fund(500)
    const { generationId } = await begun()
    const put = vi.spyOn(harness.current.db, 'batch').mockRejectedValueOnce(new Error('D1 is busy'))
    await runWorkflow(generationId)
    put.mockRestore()
    expect(model).toHaveBeenCalledTimes(1)
    await runWorkflow(generationId)
    expect(await walletBalanceMicros('u1')).toBe(5_000_000 - COST)
  })
})

describe('the wallet', () => {
  it('refuses an image it cannot cover, and never asks the model', async () => {
    fund(4)
    expect(await ask()).toEqual({ ok: false, error: 'insufficient_balance', requiredUsd: HOLD / 1e6, balanceUsd: 0.04, topUpUrl: 'https://glendy.test/billing' })
    expect([started, count('image_generation'), await walletBalanceMicros('u1')]).toEqual([[], 0, 40_000])
  })

  it('never goes below zero under concurrent requests', async () => {
    fund(10) // two holds fit, a third does not
    const results = await Promise.all(Array.from({ length: 6 }, () => ask()))
    expect(results.filter((r) => r.ok)).toHaveLength(2)
    expect(await walletBalanceMicros('u1')).toBe(100_000 - 2 * HOLD)
  })

  it('pays once for a repeated requestId, and does not show it to another user', async () => {
    fund(500)
    fund(500, 'u2')
    const requestId = crypto.randomUUID()
    const [a, b] = await Promise.all([ask({ requestId }), ask({ requestId })])
    expect([a.ok, b.ok, count('image_generation')]).toEqual([true, true, 1])
    expect(await walletBalanceMicros('u1')).toBe(5_000_000 - HOLD)
    expect((await ask({ requestId }, { userId: 'u2' })).ok).toBe(false)
    expect(await walletBalanceMicros('u2')).toBe(5_000_000)
  })

  const failures: [string, () => void, string][] = [
    ['the provider fails on every try', () => model.mockImplementation(async () => new Response('7005: upstream unavailable', { status: 503 })), 'generation_failed'],
    ['the safety system refuses', () => model.mockImplementation(async () => new Response('Rejected by the safety system', { status: 400 })), 'refused'],
    ['the answer has no image', () => model.mockResolvedValue({ result: {} }), 'generation_failed'],
    ['storage fails', () => Object.assign(testEnv.MEDIA as object, { put: async () => Promise.reject(new Error('R2 is down')) }), 'generation_failed'],
    ['the brand is deleted', () => harness.current.sqlite.exec(`DELETE FROM brand_asset; DELETE FROM brand WHERE id = 'b1'`), 'generation_failed'],
  ]
  it.each(failures)('gives the whole hold back when %s', async (_, breakIt, errorCode) => {
    fund(500)
    const { generationId } = await begun()
    breakIt()
    await runWorkflow(generationId)
    await runWorkflow(generationId)
    expect(await read(generationId)).toMatchObject({ status: 'failed', errorCode, costUsd: 0, balanceUsd: 5, uploadId: null })
    expect([...objects.keys()]).toEqual(['ref'])
  })

  it('asks again after an outage or a rate limit, and not after a refusal', async () => {
    fund(500)
    model.mockImplementationOnce(async () => new Response('2018: rate limited', { status: 429 }))
    const { generationId } = await begun()
    await runWorkflow(generationId)
    expect([(await read(generationId)).status, model.mock.calls.length]).toEqual(['ready', 2])
    model.mockImplementation(async () => new Response('Rejected by the safety system', { status: 400 }))
    await runWorkflow((await begun()).generationId)
    expect(model).toHaveBeenCalledTimes(3)
  })

  it('keeps no image that was refunded while the model was working', async () => {
    fund(500)
    const { generationId } = await begun()
    model.mockImplementationOnce(async () => {
      await refundAbandonedImages(new Date(Date.now() + 61 * 60_000))
      return { result: { image: PNG.toString('base64') } }
    })
    expect(await runWorkflow(generationId)).toEqual({ status: 'failed' })
    expect(await read(generationId)).toMatchObject({ status: 'failed', costUsd: 0, balanceUsd: 5, uploadId: null })
    expect([count('brand_asset'), [...objects.keys()]]).toEqual([2, ['ref']])
  })

  it('does not refund a running image when a repeated request cannot reach Workflows', async () => {
    fund(500)
    const requestId = crypto.randomUUID()
    await ask({ requestId })
    testEnv.IMAGE_GENERATE = { create: async () => Promise.reject(new Error('429')) }
    expect(await begun({ requestId })).toMatchObject({ status: 'generating' })
    await runWorkflow(requestId)
    expect(await read(requestId)).toMatchObject({ status: 'ready', costUsd: COST / 1e6 })
  })

  it('gives the hold back when the Workflow cannot start, or was abandoned', async () => {
    fund(500)
    await begun()
    await refundAbandonedImages()
    expect(await walletBalanceMicros('u1')).toBe(5_000_000 - HOLD)
    await refundAbandonedImages(new Date(Date.now() + 61 * 60_000))
    expect(await walletBalanceMicros('u1')).toBe(5_000_000)
    testEnv.IMAGE_GENERATE = { create: async () => Promise.reject(new Error('Workflows is down')) }
    expect(await begun()).toMatchObject({ status: 'failed', errorCode: 'generation_failed', balanceUsd: 5 })
  })
})

describe('the MCP tools', () => {
  const actor = { userId: 'u1', via: 'mcp' as const, runId: 'run', grantId: 'grant' }
  const names = () => listMcpTools().map((tool) => tool.name)

  it('exist only while billing is on', async () => {
    expect(names()).toEqual(expect.arrayContaining(['generate_image', 'get_image_generation']))
    testEnv.BILLING_ENABLED = 'false'
    expect(names()).not.toContain('generate_image')
    expect(await executeMcpTool(actor, 'generate_image', { prompt: 'a cat' })).toEqual({ kind: 'unknown_tool' })
  })

  it('tells an agent with its own image generation not to call it', () => {
    expect(listMcpTools().find((tool) => tool.name === 'generate_image')?.description).toMatch(/ONLY call this if you, the agent or its host, have no built-in image generation tool/)
  })

  it('answers with the upload and its price, and names the top-up page when the wallet is short', async () => {
    testEnv.IMAGE_GENERATE = { create: async ({ id }: { id: string }) => void (await runWorkflow(id)) }
    expect(await executeMcpTool(actor, 'generate_image', { prompt: 'a cat' })).toMatchObject({ isError: true, result: { error: 'insufficient_balance', topUpUrl: 'https://glendy.test/billing' } })
    fund(500)
    expect(await executeMcpTool(actor, 'generate_image', { prompt: 'a cat', outputFormat: 'png' })).toMatchObject({ isError: false, result: { ok: true, status: 'ready', uploadId: expect.stringMatching(/^as_/), costUsd: 0.04347, balanceUsd: 4.95653 } })
  })
})

it.each([
  { model: 'google/nano-banana-3' as const, quality: 'low' as const },
  { model: 'google/nano-banana-3' as const, resolution: '4K' as const, outputFormat: 'png' as const },
  { size: '1000x1000' },
  { model: 'google/nano-banana-3' as const, referenceUploadIds: Array.from({ length: 15 }, (_, i) => `as_${i}`) },
])('refuses input the model does not take: %o', (input) => {
  expect(generateImageInput.safeParse({ prompt: 'a cat', ...input }).success).toBe(false)
})
