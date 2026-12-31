// BrandCleanupWorkflow: deletes what a deleted brand leaves outside the cascade in D1 (./delete.ts).
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { and, eq, ne } from 'drizzle-orm'
import { deleteAll } from '#/server/carousel/keys'
import { db } from '#/server/db/client'
import { brand, imageGeneration } from '#/server/db/schema'
import { libraryKey } from '#/server/library/assets'
import { RETRY } from '#/server/workflows'

/** Hours of tries, because nothing else ever deletes these. */
const PATIENT = { retries: { ...RETRY.retries, limit: 10 } } as const

export type BrandCleanupParams = { brandId: string }

/** The ids of the brand's uploads that still have a file. The file's key ends with the id. */
async function uploadIds(brandId: string) {
  const prefix = libraryKey(brandId, '')
  const ids: string[] = []
  let cursor: string | undefined
  do {
    const page = await env.MEDIA.list({ prefix, cursor })
    // Its small copy and storyboard are beside it, as `<id>.small.webp` and `<id>.storyboard/…`.
    ids.push(...page.objects.map((o) => o.key.slice(prefix.length)).filter((id) => !id.includes('.')))
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return ids
}

/** Takes uploads out of the search index, where each has its own id. Vectorize takes 100 at a time. */
async function forgetVectors(ids: string[]) {
  for (let i = 0; i < ids.length; i += 100) await env.ASSET_INDEX.deleteByIds(ids.slice(i, i + 100))
}

async function forgetFiles(brandId: string) {
  await deleteAll(`brands/${brandId}/`)
  await deleteAll(`staging/${brandId}/`)
}

/** An image's row stays, as the record of what the wallet paid for. What the person asked for goes. */
const forgetPrompts = (brandId: string) =>
  db
    .update(imageGeneration)
    .set({ prompt: '', referenceAssetIds: [] })
    .where(and(eq(imageGeneration.brandId, brandId), ne(imageGeneration.status, 'generating')))

export class BrandCleanupWorkflow extends WorkflowEntrypoint<Env, BrandCleanupParams> {
  async run(event: WorkflowEvent<BrandCleanupParams>, step: WorkflowStep) {
    const { brandId } = event.payload
    // The delete comes right after this starts, and D1 ends any query within 30 seconds.
    await step.sleep('delete', '1 minute')
    const kept = await step.do('kept', PATIENT, async () => Boolean(await db.select({ id: brand.id }).from(brand).where(eq(brand.id, brandId)).get()))
    if (kept) return { status: 'skipped' }
    // Kept for the late round, which tries every vector again: the files that name them are gone by then.
    const uploads: string[] = []
    for (const round of ['now', 'late']) {
      // The files go even when this or the search index fails. Nothing reaches a vector whose upload is gone.
      // shortcut: a step returns at most 1 MiB, about 50,000 ids. Page it when a brand has more uploads.
      uploads.push(...(await step.do(`uploads:${round}`, PATIENT, () => uploadIds(brandId)).catch(() => [])))
      await step.do(`vectors:${round}`, RETRY, () => forgetVectors(uploads)).catch(() => {})
      await step.do(`files:${round}`, PATIENT, () => forgetFiles(brandId))
      await step.do(`prompts:${round}`, PATIENT, async () => void (await forgetPrompts(brandId)))
      // An import, an edit or an image already running when the brand went can still save its file.
      if (round === 'now') await step.sleep('running work', '1 day')
    }
    return { status: 'deleted' }
  }
}
