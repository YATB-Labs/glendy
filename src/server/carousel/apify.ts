// The Apify API: start an actor run, check it, read its dataset. Runs are polled from Workflow steps, never
// awaited with run-sync or webhooks. Never log request URLs or headers: they carry the token.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { captureServerException } from '#/server/posthog'
import { ProcessFailure } from './failure'

/** Apify's gateway answers 502/503/504 with HTML when it is busy; that, a network error or a 429 is worth a retry. */
class ApifyUnavailable extends Error {}

const run = z.object({
  data: z.object({
    id: z.string().min(1),
    status: z.string(),
    defaultDatasetId: z.string().min(1),
    usageTotalUsd: z.number().nullish(),
  }),
})
export type ApifyRun = { id: string; status: string; datasetId: string; costUsd: number | null }

const RUNNING = new Set(['READY', 'RUNNING'])
export const runFinished = (status: string) => !RUNNING.has(status)

/** Users see a failed scrape, and Error Tracking the misconfigured token. */
function refused(detail: string) {
  captureServerException(new Error(detail), 'workflow')
  return new ProcessFailure('scrape_failed', detail)
}

async function apify(path: string, init?: RequestInit): Promise<unknown> {
  // A missing or refused token can't pass on retry, so it ends the conversion at once.
  if (!env.APIFY_API_TOKEN) throw refused('APIFY_API_TOKEN is not set')
  const url = new URL(`/v2${path}`, env.APIFY_API_ORIGIN)
  let response: Response
  try {
    response = await fetch(url, { ...init, headers: { authorization: `Bearer ${env.APIFY_API_TOKEN}`, 'content-type': 'application/json' } })
  } catch {
    throw new ApifyUnavailable('network')
  }
  if (response.status >= 500 || response.status === 429) {
    await response.body?.cancel()
    throw new ApifyUnavailable(String(response.status))
  }
  const text = await response.text()
  if (response.status === 401 || response.status === 403) throw refused(`Apify refused the token (${response.status})`)
  if (!response.ok) throw new Error(`Apify ${response.status}: ${text.slice(0, 200)}`)
  return JSON.parse(text)
}

const toRun = ({ data }: z.infer<typeof run>): ApifyRun => ({
  id: data.id,
  status: data.status,
  datasetId: data.defaultDatasetId,
  costUsd: data.usageTotalUsd ?? null,
})

/** `actor` is an actor id or `owner~name`. */
export async function startRun(actor: string, input: unknown) {
  return toRun(run.parse(await apify(`/acts/${encodeURIComponent(actor)}/runs`, { method: 'POST', body: JSON.stringify(input) })))
}

export async function getRun(runId: string) {
  return toRun(run.parse(await apify(`/actor-runs/${encodeURIComponent(runId)}`)))
}

/** The first page of a run's dataset. A single-post scrape has one item, so one page is the whole dataset. */
export async function datasetItems(datasetId: string) {
  return z.array(z.unknown()).parse(await apify(`/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&limit=50`))
}
