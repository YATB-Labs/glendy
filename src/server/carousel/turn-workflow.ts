// TurnWorkflow (docs/design/carousel-boards.md, "Sources"): Glendy's answer to one message. Its first step is the
// server's, not the model's: it has each of the board's sources processed (PostWorkflow downloads, transcribes and
// draws the storyboard, once for every board) and shows each as a call in the chat until it is ready or failed. A
// failed or unsupported source fails the turn. Then the turn hands its carousel to the CAROUSEL Workflow, which drafts
// it and ends the turn.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { postProgress, processPost, type PostProgress } from '#/server/posts/process'
import { RETRY } from '#/server/workflows'
import type { TurnParams } from './chat'
import { beginSources, endSources, failTurn, startDraft, turnForRun, type SourceOutcome } from './turns'

const POLL_INTERVAL = '10 seconds'
/** Long enough for a 30-minute video's 30 transcription chunks and 113 storyboard sheets. */
const POLLS = 360

const settled = (p: PostProgress | null) => p?.status === 'ready' || p?.status === 'failed'

/** How a source's processing ended, from its post: failed with the post's error, not a video, or ready. */
function outcomeOf(sourceId: string, p: PostProgress | null): SourceOutcome {
  if (p?.status === 'failed') return { sourceId, error: { code: p.errorCode ?? 'unknown', detail: p.errorDetail } }
  if (p?.status !== 'ready') return { sourceId, error: { code: 'unknown', detail: `post still ${p?.status ?? 'missing'}` } }
  if (p.mediaType !== 'video') return { sourceId, error: { code: 'not_a_video', detail: `the post is a ${p.mediaType}` } }
  return { sourceId, error: null }
}

export class TurnWorkflow extends WorkflowEntrypoint<Env, TurnParams> {
  async run(event: WorkflowEvent<TurnParams>, step: WorkflowStep) {
    const { turnId, attempt } = event.payload
    try {
      const run = await step.do('load', RETRY, () => turnForRun(turnId, attempt))
      if (!run) return { status: 'skipped' }
      if (run.sources.length === 0) {
        await step.do('failed:no-source', RETRY, () => failTurn(turnId, attempt, 'unknown', 'the board has no source'))
        return { status: 'failed', errorCode: 'unknown' }
      }

      // Processing a post starts once, whichever board asks first, so another board's wait joins it.
      await step.do('sources', RETRY, async () => {
        await beginSources(turnId, attempt, run)
        for (const s of run.sources) await processPost(s.postId)
      })
      const progress = () => Promise.all(run.sources.map((s) => postProgress(s.postId)))
      let posts = await step.do('sources:0', progress)
      for (let n = 1; n <= POLLS && !posts.every(settled); n++) {
        await step.sleep(`sources:${n}:wait`, POLL_INTERVAL)
        posts = await step.do(`sources:${n}`, progress)
      }
      const outcomes = run.sources.map((s, i) => outcomeOf(s.id, posts[i]))
      await step.do('sources:done', RETRY, () => endSources(turnId, attempt, run.boardId, outcomes))
      const failed = outcomes.find((o) => o.error)?.error
      if (failed) {
        await step.do('failed:source', RETRY, () => failTurn(turnId, attempt, failed.code, failed.detail))
        return { status: 'failed', errorCode: failed.code }
      }

      const started = await step.do('draft', RETRY, () => startDraft(turnId, attempt))
      if (!started) await step.do('failed:draft', RETRY, () => failTurn(turnId, attempt, 'cancelled', 'the carousel is not waiting for a draft'))
      return { status: started ? 'drafting' : 'failed' }
    } catch (error) {
      await step.do('failed:error', RETRY, () => failTurn(turnId, attempt, 'unknown', String(error).slice(0, 500)))
      return { status: 'failed', errorCode: 'unknown' }
    }
  }
}
