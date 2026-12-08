// The slide takes Workflows (docs/design/slide-takes.md). TakeRequestWorkflow plans one ask: Glendy's answer and the
// takes it makes, then starts a TakeWorkflow for each. TakeWorkflow writes one attempt of one take: write, render,
// one check, and a second render only when the check rewrote the slide, so the stored picture is always of the saved
// slide. Model failures are returned, not thrown, so a step doesn't pay for them again.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { TakeError } from '#/lib/carousel'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { AiFailure } from './ai'
import {
  checkTake,
  commitPlan,
  failRequest,
  failTake,
  finishTake,
  planRequest,
  renderTake,
  requestForRun,
  startTakes,
  takeForRun,
  writeTakeSlide,
  type TakeParams,
  type TakeRequestParams,
} from './takes'

const detail = (error: unknown) => (error instanceof AiFailure ? error.detail : String(error).slice(0, 500))

export class TakeRequestWorkflow extends WorkflowEntrypoint<Env, TakeRequestParams> {
  async run(event: WorkflowEvent<TakeRequestParams>, step: WorkflowStep) {
    const { requestId } = event.payload
    try {
      const run = await step.do('load', RETRY, () => requestForRun(requestId))
      if (!run) return { status: 'skipped' }
      const plan = unwrap(await step.do('plan', RETRY, () => outcome(() => planRequest(run), AiFailure)), AiFailure)
      const takeIds = await step.do('commit', RETRY, () => commitPlan(run, plan))
      await step.do('start', RETRY, () => startTakes(takeIds))
      return { status: 'planned', takes: takeIds.length }
    } catch (error) {
      console.error('Take request failed', { requestId, detail: detail(error) })
      await step.do('failed', () => failRequest(requestId, 'takes_failed'))
      return { status: 'failed' }
    }
  }
}

export class TakeWorkflow extends WorkflowEntrypoint<Env, TakeParams> {
  async run(event: WorkflowEvent<TakeParams>, step: WorkflowStep) {
    const { takeId, attempt } = event.payload
    let code: TakeError = 'takes_failed'
    try {
      const run = await step.do('load', RETRY, () => takeForRun(takeId, attempt))
      if (!run) return { status: 'skipped' }
      unwrap(await step.do('write', RETRY, () => outcome(() => writeTakeSlide(run), AiFailure)), AiFailure)
      code = 'render_failed'
      await step.do('render', RETRY, () => renderTake(run))
      code = 'takes_failed'
      if (unwrap(await step.do('check', RETRY, () => outcome(() => checkTake(run), AiFailure)), AiFailure)) {
        code = 'render_failed'
        await step.do('render again', RETRY, () => renderTake(run))
      }
      return { status: await step.do('finish', RETRY, () => finishTake(run)) }
    } catch (error) {
      console.error('Take failed', { takeId, attempt, code, detail: detail(error) })
      await step.do('failed', () => failTake(takeId, attempt, code))
      return { status: 'failed', errorCode: code }
    }
  }
}
