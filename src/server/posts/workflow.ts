// PostWorkflow (docs/design/video-to-carousel.md): scrapes a post, downloads its files into R2 and, for a video,
// transcribes it and draws its storyboard sheets, saving each stage on the post. One step per external call, so a
// resumed run skips finished work, and each stage first checks for its output, so a retry reuses it.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { MAX_VIDEO_MS, type PostError } from '#/lib/carousel'
import { getRun, runFinished, startRun, type ApifyRun } from '#/server/carousel/apify'
import { hasSheet, hasTranscript, saveProbe, saveSheet, saveTranscript } from '#/server/carousel/analysis'
import { downloadItem, findAsset } from '#/server/carousel/download'
import { ProcessFailure } from '#/server/carousel/failure'
import { AUDIO_CHUNK_S, framesInSheet, probe, sheetCount, storyboardKey, storyboardSheet, transcribeChunk, type TranscriptChunk } from '#/server/carousel/media'
import { APIFY_ACTORS, apifyResult, graphInstagramMedia, graphPageVideo, usesApify, type ScrapedPost, type ScrapeSource } from '#/server/carousel/scrape'
import { captureServerException } from '#/server/posthog'
import { outcome, pollSchedule, RETRY, unwrap } from '#/server/workflows'
import { postForRun, saveScrape, updatePost, type PostForRun, type ProcessParams } from './process'

/** 12 checks, 10 seconds apart. A single-post scrape takes well under a minute. */
const POLLS = 12
/** Signed URLs expire, so a file that won't download gets up to 3 fresh scrapes of the post, after these waits.
 *  The wait comes before the scrape, never between a scrape and its download, so fresh URLs are used at once. */
const RESCRAPE_WAITS = ['30 seconds', '60 seconds', '120 seconds'] as const

type Stage = { error: PostError }

export class PostWorkflow extends WorkflowEntrypoint<Env, ProcessParams> {
  async run(event: WorkflowEvent<ProcessParams>, step: WorkflowStep) {
    const { postId, attempt } = event.payload
    const p = await step.do('load', () => postForRun(postId, attempt))
    if (!p) return { status: 'skipped' }
    // What a step that ran out of retries means, by stage.
    const stage: Stage = { error: 'scrape_failed' }
    const status = (processStatus: 'scraping' | 'downloading' | 'transcribing' | 'storyboarding') =>
      step.do(`status:${processStatus}`, () => updatePost(postId, attempt, { processStatus }))

    try {
      // A video is one file, so one that is already here needs no scrape. A carousel is scraped again, and
      // downloadItem skips the slides it already has.
      const find = () => findAsset(postId, 'video', 0).then((v) => v ?? null)
      let video = await step.do('find-video', find)
      if (!video) {
        await status('scraping')
        const kind = await this.fetchSource(step, p, stage, status)
        if (kind !== 'video') {
          await step.do('ready', () => updatePost(postId, attempt, { processStatus: 'ready' }))
          return { status: 'ready' }
        }
        video = await step.do('find-video:downloaded', find)
        if (!video) throw new ProcessFailure('download_failed', 'no video after the download')
      }
      const { id: assetId, r2Key } = video
      stage.error = 'storyboard_failed'
      // The file's own length and sound, from ffprobe: exact where the scrape's was rounded or missing.
      const { durationMs, hasAudio, fps } = unwrap(await step.do('probe', RETRY, () => outcome(() => probe(r2Key), ProcessFailure)), ProcessFailure)
      await step.do('duration', () => saveProbe(assetId, { durationMs, fps }))
      if (durationMs > MAX_VIDEO_MS) throw new ProcessFailure('too_long', `${durationMs} ms`)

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
          const key = storyboardKey(postId, assetId, sheet)
          const frames = framesInSheet(durationMs, sheet)
          const drawn = await storyboardSheet(r2Key, sheet, frames)
          await env.MEDIA.put(key, drawn.jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
          await saveSheet({ assetId, sheet, r2Key: key, frameCount: frames, tileWidth: drawn.tileWidth, tileHeight: drawn.tileHeight })
        })
      }

      await step.do('ready', () => updatePost(postId, attempt, { processStatus: 'ready' }))
      return { status: 'ready' }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      const failure = error instanceof ProcessFailure ? error : new ProcessFailure(stage.error, String(error).slice(0, 500))
      await step.do('finished', () =>
        updatePost(postId, attempt, { processStatus: 'failed', processErrorCode: failure.code, processErrorDetail: failure.detail }),
      )
      return { status: 'failed', errorCode: failure.code }
    }
  }

  /** Scrapes the post and downloads its files, scraping again when the URLs went stale. Returns what the post is. */
  private async fetchSource(step: WorkflowStep, p: PostForRun, stage: Stage, status: (s: 'downloading') => Promise<void>) {
    let costUsd = 0
    for (let round = 0; round <= RESCRAPE_WAITS.length; round++) {
      if (round > 0) await step.sleep(`rescrape:${round}:wait`, RESCRAPE_WAITS[round - 1])
      const { scraped, source } = await this.scrape(step, p, round, (cost) => (costUsd += cost))
      const { kind, author, caption } = scraped
      await step.do(`scrape:${round}:kind`, () => saveScrape(p.id, p.attempt, { mediaType: kind, author, caption }))
      const durationMs = scraped.durationMs ?? p.durationMs
      if (kind === 'video' && durationMs !== null && durationMs > MAX_VIDEO_MS) throw new ProcessFailure('too_long', `${durationMs} ms`)
      stage.error = 'download_failed'
      if (round === 0) await status('downloading')

      let expired = false
      for (const item of scraped.items) {
        const name = `download:${round}:${item.role}:${item.ordinal}`
        const download = () => step.do(name, RETRY, () => outcome(() => downloadItem({ postId: p.id, source }, scraped, item), ProcessFailure))
        if (item.role === 'cover' || item.role === 'audio') {
          // Nice to have: a cover or music track that won't download never fails the post.
          await download().catch((error: unknown) => console.warn('Skipped an asset', { name, error: String(error) }))
          continue
        }
        // A known failure (too large) ends the run; a download that ran out of retries gets fresh URLs.
        const result = await download().then((r) => unwrap(r, ProcessFailure), (error: unknown) => {
          console.warn('Download failed; scraping again', { name, error: String(error) })
          return { expired: true } as const
        })
        if ('expired' in result) {
          expired = true
          break
        }
      }
      if (!expired) return kind
    }
    throw new ProcessFailure('download_failed', `the files would not download after ${RESCRAPE_WAITS.length} fresh scrapes`)
  }

  private async scrape(
    step: WorkflowStep,
    p: PostForRun,
    round: number,
    addCost: (usd: number) => number,
  ): Promise<{ scraped: ScrapedPost; source: ScrapeSource }> {
    const { accountId, platformAccountId } = p
    if (!usesApify(p.platform)) {
      // Facebook Pages only come from a sync, so the Page is connected.
      if (!accountId || !platformAccountId) throw new ProcessFailure('post_unavailable', 'a Facebook post without its Page')
      const scraped = unwrap(await step.do(`scrape:${round}:graph`, RETRY, () => outcome(() => graphPageVideo(accountId, platformAccountId, p.platformPostId), ProcessFailure)), ProcessFailure)
      return { scraped, source: 'graph' }
    }
    // Instagram's own API first when the author is connected: free when Meta gives the file URLs, which it doesn't for
    // Reels with copyrighted music.
    if (p.platform === 'instagram' && accountId) {
      const official = await step.do(`scrape:${round}:instagram-api`, () => graphInstagramMedia(accountId, p.platformPostId))
      if (official) return { scraped: official, source: 'graph' }
    }
    const { actor, input } = APIFY_ACTORS[p.platform]
    const started = unwrap(
      await step.do(`scrape:${round}:start`, RETRY, () =>
        outcome(async () => {
          const run = await startRun(actor, input(p.permalink))
          await updatePost(p.id, p.attempt, { scrapeRunId: run.id })
          return run
        }, ProcessFailure),
      ),
      ProcessFailure,
    )
    let run: ApifyRun = started
    const poll = pollSchedule(POLLS)
    for (let n = 0; n < poll.checks && !runFinished(run.status); n++) {
      await step.sleep(`scrape:${round}:wait:${n}`, poll.waitMs)
      run = unwrap(await step.do(`scrape:${round}:poll:${n}`, RETRY, () => outcome(() => getRun(started.id), ProcessFailure)), ProcessFailure)
    }
    if (!runFinished(run.status)) throw new ProcessFailure('scrape_failed', `run ${run.id} still ${run.status}`)
    const total = addCost(run.costUsd ?? 0)
    console.log('Apify run finished', { postId: p.id, runId: run.id, status: run.status, usageTotalUsd: run.costUsd })
    await step.do(`scrape:${round}:cost`, () => updatePost(p.id, p.attempt, { scrapeRunId: run.id, scrapeCostUsd: total }))
    if (run.status !== 'SUCCEEDED') throw new ProcessFailure('scrape_failed', `run ${run.id} ended ${run.status}`)
    const platform = p.platform
    const scraped = unwrap(await step.do(`scrape:${round}:result`, RETRY, () => outcome(() => apifyResult(platform, run.datasetId), ProcessFailure)), ProcessFailure)
    return { scraped, source: 'apify' }
  }
}
