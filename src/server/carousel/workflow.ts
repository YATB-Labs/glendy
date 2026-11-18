// ConversionWorkflow (docs/design/video-to-carousel.md): finds the post's files, downloads them into R2, transcribes
// the video and draws its storyboard sheets, saving each stage on the conversion row. One step per external call, so
// a resumed run skips finished work, and each stage first checks for its output, so a retry or a second brand reuses it.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { MAX_VIDEO_MS, type ConversionError } from '#/lib/carousel'
import { getRun, runFinished, startRun, type ApifyRun } from './apify'
import { startFirstCarousel } from './carousels'
import { conversionForRun, updateConversion, type ConversionForRun } from './conversions'
import { hasSheet, hasTranscript, saveProbe, saveSheet, saveTranscript } from './analysis'
import { downloadItem, findAsset } from './download'
import { AUDIO_CHUNK_S, framesInSheet, probe, sheetCount, storyboardKey, storyboardSheet, transcribeChunk, type TranscriptChunk } from './media'
import { ConversionFailure } from './failure'
import { APIFY_ACTORS, apifyResult, graphInstagramMedia, graphPageVideo, usesApify, type ScrapedPost, type ScrapeSource } from './scrape'

export type ConversionParams = { conversionId: string; attempt: number }

const RETRY = { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' } } as const
const POLL_INTERVAL = '10 seconds'
/** 12 checks, 10 seconds apart. A single-post scrape takes well under a minute. */
const POLLS = 12
/** Signed URLs expire, so a video that won't download gets up to 3 fresh scrapes of the post, after these waits.
 *  The wait comes before the scrape, never between a scrape and its download, so fresh URLs are used at once. */
const RESCRAPE_WAITS = ['30 seconds', '60 seconds', '120 seconds'] as const

type Outcome<T> = { ok: true; value: T } | { ok: false; code: ConversionError; detail: string | null }

/** Returns a known failure instead of throwing it, so Workflows doesn't retry what can't pass. */
async function outcome<T>(fn: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await fn() }
  } catch (error) {
    if (error instanceof ConversionFailure) return { ok: false, code: error.code, detail: error.detail }
    throw error
  }
}

function unwrap<T>(result: Outcome<T>): T {
  if (!result.ok) throw new ConversionFailure(result.code, result.detail)
  return result.value
}

export class ConversionWorkflow extends WorkflowEntrypoint<Env, ConversionParams> {
  async run(event: WorkflowEvent<ConversionParams>, step: WorkflowStep) {
    const { conversionId, attempt } = event.payload
    const conversion = await step.do('load', () => conversionForRun(conversionId, attempt))
    if (!conversion) return { status: 'skipped' }
    // What a step that ran out of retries means, by stage.
    const stage: { error: ConversionError } = { error: 'scrape_failed' }
    const status = (status: 'downloading' | 'transcribing' | 'storyboarding') =>
      step.do(`status:${status}`, () => updateConversion(conversionId, attempt, { status }))

    try {
      await status('downloading')
      const find = () => findAsset(conversion.postId, 'video', 0).then((v) => v ?? null)
      let video = await step.do('find-video', find)
      if (!video) {
        await this.fetchSource(step, conversion, stage)
        video = await step.do('find-video:downloaded', find)
        if (!video) throw new ConversionFailure('download_failed', 'no video after the download')
      }
      const { id: assetId, r2Key } = video
      stage.error = 'storyboard_failed'
      // The file's own length and sound, from ffprobe: exact where the scrape's was rounded or missing.
      const { durationMs, hasAudio, fps } = unwrap(await step.do('probe', RETRY, () => outcome(() => probe(r2Key))))
      await step.do('duration', () => saveProbe(assetId, { durationMs, fps }))
      if (durationMs > MAX_VIDEO_MS) throw new ConversionFailure('too_long', `${durationMs} ms`)

      stage.error = 'transcribe_failed'
      await status('transcribing')
      if (!(await step.do('has-transcript', () => hasTranscript(assetId)))) {
        const chunks: TranscriptChunk[] = []
        for (let n = 0; hasAudio && n * AUDIO_CHUNK_S * 1000 < durationMs; n++) {
          chunks.push(await step.do(`transcribe:${n}`, RETRY, () => transcribeChunk(r2Key, n)))
        }
        await step.do('transcript', () => saveTranscript(assetId, chunks))
      }

      stage.error = 'storyboard_failed'
      await status('storyboarding')
      for (let sheet = 0; sheet < sheetCount(durationMs); sheet++) {
        await step.do(`storyboard:${sheet}`, RETRY, async () => {
          if (await hasSheet(assetId, sheet)) return
          const key = storyboardKey(conversion.accountId, conversion.postId, assetId, sheet)
          const frames = framesInSheet(durationMs, sheet)
          const drawn = await storyboardSheet(r2Key, sheet, frames)
          await env.MEDIA.put(key, drawn.jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
          await saveSheet({ assetId, sheet, r2Key: key, frameCount: frames, tileWidth: drawn.tileWidth, tileHeight: drawn.tileHeight })
        })
      }

      await step.do('ready', () => updateConversion(conversionId, attempt, { status: 'ready' }))
      // The creator picked this video to get a carousel, so Glendy writes the first one now. Its own failures show on
      // the carousel; the conversion stays ready.
      await step.do('carousel', RETRY, () => startFirstCarousel(conversionId)).catch((error: unknown) =>
        console.error('Could not start the first carousel', { conversionId, error: String(error) }),
      )
      return { status: 'ready' }
    } catch (error) {
      const failure = error instanceof ConversionFailure ? error : new ConversionFailure(stage.error, String(error).slice(0, 500))
      await step.do('finished', () =>
        updateConversion(conversionId, attempt, { status: 'failed', errorCode: failure.code, errorDetail: failure.detail }),
      )
      return { status: 'failed', errorCode: failure.code }
    }
  }

  /** Scrapes the post and downloads its files, scraping again when the URLs went stale. */
  private async fetchSource(step: WorkflowStep, c: ConversionForRun, stage: { error: ConversionError }) {
    let costUsd = 0
    for (let round = 0; round <= RESCRAPE_WAITS.length; round++) {
      if (round > 0) await step.sleep(`rescrape:${round}:wait`, RESCRAPE_WAITS[round - 1])
      const { scraped, source } = await this.scrape(step, c, round, (cost) => (costUsd += cost))
      if (scraped.kind !== 'video') throw new ConversionFailure('not_a_video', `scraped a ${scraped.kind}`)
      const durationMs = scraped.durationMs ?? c.durationMs
      if (durationMs !== null && durationMs > MAX_VIDEO_MS) throw new ConversionFailure('too_long', `${durationMs} ms`)
      stage.error = 'download_failed'

      let expired = false
      for (const item of scraped.items) {
        const name = `download:${round}:${item.role}:${item.ordinal}`
        const download = () =>
          step.do(name, RETRY, () => outcome(() => downloadItem({ accountId: c.accountId, postId: c.postId, source }, scraped, item)))
        if (item.role === 'cover' || item.role === 'audio') {
          // Nice to have: a cover or music track that won't download never fails the conversion.
          await download().catch((error: unknown) => console.warn('Skipped an asset', { name, error: String(error) }))
          continue
        }
        // A known failure (too large) ends the conversion; a download that ran out of retries gets fresh URLs.
        const result = await download().then(unwrap, (error: unknown) => {
          console.warn('Video download failed; scraping again', { name, error: String(error) })
          return { expired: true } as const
        })
        if ('expired' in result) {
          expired = true
          break
        }
      }
      if (!expired) return
    }
    throw new ConversionFailure('download_failed', `the video would not download after ${RESCRAPE_WAITS.length} fresh scrapes`)
  }

  private async scrape(
    step: WorkflowStep,
    c: ConversionForRun,
    round: number,
    addCost: (usd: number) => number,
  ): Promise<{ scraped: ScrapedPost; source: ScrapeSource }> {
    if (!usesApify(c.platform)) {
      const scraped = unwrap(await step.do(`scrape:${round}:graph`, RETRY, () => outcome(() => graphPageVideo(c.accountId, c.platformAccountId, c.platformPostId))))
      return { scraped, source: 'graph' }
    }
    // Instagram's own API first: free when Meta gives the file URLs, which it doesn't for Reels with copyrighted music.
    if (c.platform === 'instagram') {
      const official = await step.do(`scrape:${round}:instagram-api`, () => graphInstagramMedia(c.accountId, c.platformPostId))
      if (official) return { scraped: official, source: 'graph' }
    }
    const { actor, input } = APIFY_ACTORS[c.platform]
    const started = unwrap(
      await step.do(`scrape:${round}:start`, RETRY, () =>
        outcome(async () => {
          const run = await startRun(actor, input(c.permalink))
          await updateConversion(c.id, c.attempt, { scrapeRunId: run.id })
          return run
        }),
      ),
    )
    let run: ApifyRun = started
    for (let n = 0; n < POLLS && !runFinished(run.status); n++) {
      await step.sleep(`scrape:${round}:wait:${n}`, POLL_INTERVAL)
      run = unwrap(await step.do(`scrape:${round}:poll:${n}`, RETRY, () => outcome(() => getRun(started.id))))
    }
    if (!runFinished(run.status)) throw new ConversionFailure('scrape_failed', `run ${run.id} still ${run.status}`)
    const total = addCost(run.costUsd ?? 0)
    console.log('Apify run finished', { conversionId: c.id, runId: run.id, status: run.status, usageTotalUsd: run.costUsd })
    await step.do(`scrape:${round}:cost`, () => updateConversion(c.id, c.attempt, { scrapeRunId: run.id, scrapeCostUsd: total }))
    if (run.status !== 'SUCCEEDED') throw new ConversionFailure('scrape_failed', `run ${run.id} ended ${run.status}`)
    const platform = c.platform
    const scraped = unwrap(await step.do(`scrape:${round}:result`, RETRY, () => outcome(() => apifyResult(platform, run.datasetId))))
    return { scraped, source: 'apify' }
  }
}
