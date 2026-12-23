import { readFileSync } from 'node:fs'
import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const captured = vi.hoisted(() => [] as { error: Error; source: string; properties: unknown }[])
vi.mock('#/server/posthog', () => {
  // The same once-per-error rule as the real module, so a later catch's report shows up as silent here.
  const seen = new WeakSet<object>()
  return {
    markReported: (error: object) => void seen.add(error),
    captureServerException: (error: Error, source: string, properties: unknown) => {
      if (seen.has(error)) return
      seen.add(error)
      captured.push({ error, source, properties })
    },
  }
})
const { trackWorkflow } = await import('./workflows')

type Callback = (ctx: { attempt: number; config: { retries: { limit: number } } }) => unknown

/** Retries a callback as the engine does, and rejects with a copy that lost the original's class and stack. */
const engine = (over: Partial<Record<'do', (name: string, ...args: unknown[]) => Promise<unknown>>> = {}) =>
  ({
    async do(_name: string, ...args: unknown[]) {
      const callback = args.find((a) => typeof a === 'function') as Callback
      const limit = (args[0] as { retries?: { limit: number } }).retries?.limit ?? 0
      for (let attempt = 1; ; attempt++) {
        try {
          return await callback({ attempt, config: { retries: { limit } } })
        } catch (error) {
          const { name, message } = error as Error
          // eslint-disable-next-line preserve-caught-error -- the engine drops the cause too
          if (attempt > limit || name === 'NonRetryableError') throw new Error(message)
        }
      }
    },
    ...over,
  }) as unknown as WorkflowStep

const THREE = { retries: { limit: 3 } }

function run(body: (step: WorkflowStep) => Promise<unknown>, step = engine()) {
  class Base {
    run(_event: WorkflowEvent<unknown>, s: WorkflowStep) {
      return body(s)
    }
  }
  return new (trackWorkflow(Base))().run({ workflowName: 'glendy-test', payload: {} } as WorkflowEvent<unknown>, step)
}

beforeEach(() => void (captured.length = 0))

describe('trackWorkflow', () => {
  it("reports a step that gave up once, from the callback's own error", async () => {
    const error = new TypeError('boom')
    const work = vi.fn(async () => {
      throw error
    })
    await expect(run((step) => step.do('render', THREE as never, work))).rejects.toThrow('boom')
    expect(work).toHaveBeenCalledTimes(4)
    expect(captured).toEqual([{ error, source: 'workflow', properties: { workflow: 'glendy-test', step: 'render' } }])
  })

  it('says nothing about a step that recovers', async () => {
    let tries = 0
    await run((step) =>
      step.do('render', THREE as never, async () => {
        if (++tries < 3) throw new Error('flaky')
        return 'ok'
      }),
    )
    expect(captured).toEqual([])
  })

  it('reports a NonRetryableError on its first attempt', async () => {
    const error = Object.assign(new Error('stop'), { name: 'NonRetryableError' })
    await expect(
      run((step) =>
        step.do('load', THREE as never, async () => {
          throw error
        }),
      ),
    ).rejects.toThrow()
    expect(captured.map((c) => c.error)).toEqual([error])
  })

  it('says nothing about a cached rejection, which an earlier run reported', async () => {
    const cached = engine({ do: () => Promise.reject(new Error('cached')) })
    await expect(run((step) => step.do('load', async () => 1), cached)).rejects.toThrow('cached')
    expect(captured).toEqual([])
  })

  it('reports a step that times out', async () => {
    const hangs = engine({
      async do(_name, callback) {
        void (callback as () => Promise<unknown>)()
        throw new Error('timeout')
      },
    })
    await expect(run((step) => step.do('download', () => new Promise<never>(() => undefined)), hangs)).rejects.toThrow('timeout')
    expect(captured.map((c) => c.error.message)).toEqual(['timeout'])
  })

  it('reports a crash between steps', async () => {
    const error = new TypeError('between')
    await expect(
      run(async (step) => {
        await step.do('load', async () => 1)
        throw error
      }),
    ).rejects.toBe(error)
    expect(captured).toEqual([{ error, source: 'workflow', properties: { workflow: 'glendy-test' } }])
  })

  it.each(['User called terminate', 'Grace period complete'])('reports nothing when the engine stops or hibernates an instance (%s), in a step or while it sleeps', async (reason) => {
    const stop = new Error(`Aborting engine: ${reason}`)
    const rejects = async (_name: string, ...args: unknown[]) => {
      await (args.at(-1) as Callback)({ attempt: 1, config: { retries: { limit: 3 } } })
      throw stop
    }
    await expect(run((step) => step.do('load', async () => 1), engine({ do: rejects }))).rejects.toBe(stop)
    await expect(run(() => Promise.reject(stop))).rejects.toBe(stop)
    expect(captured).toEqual([])
  })

  it('still reports an engine abort that is a failure', async () => {
    await expect(run(() => Promise.reject(new Error('Aborting engine: Storage limit exceeded')))).rejects.toThrow()
    expect(captured).toHaveLength(1)
  })

  it("does not report a step's failure again from the Workflow's own catch", async () => {
    const { captureServerException } = await import('#/server/posthog')
    await run(async (step) => {
      try {
        await step.do('render', async () => {
          throw new Error('boom')
        })
      } catch (error) {
        captureServerException(error, 'workflow')
      }
    })
    expect(captured).toHaveLength(1)
  })
})

it('tracks every Workflow that wrangler.jsonc runs', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const block = /"workflows"\s*:\s*\[([\s\S]*?)\n\t\]/.exec(read('../../wrangler.jsonc'))![1]!
  const classes = [...block.matchAll(/"class_name"\s*:\s*"(\w+)"/g)].map((m) => m[1]!)
  const tracked = [...read('../server.ts').matchAll(/^export class (\w+) extends trackWorkflow\(\w+\)/gm)].map((m) => m[1]!)
  expect(classes.length).toBeGreaterThan(0)
  expect(tracked.sort()).toEqual(classes.sort())
})
