// The slide takes Workflows (docs/design/slide-takes.md). CarouselAskWorkflow answers an ask from the editor's chat as a
// tool loop, one model turn per step: Glendy edits slides as new versions, adds, moves and removes slides directly, and
// make_versions starts a TakeRequestWorkflow on a slide, planned already. restyle_carousel starts one on every slide,
// and the ask sleeps between turns until they are written and in the carousel. Its last words are the reply.
// TakeRequestWorkflow plans one ask on one slide: Glendy's answer and the takes it makes, then starts a TakeWorkflow
// for each. TakeWorkflow writes one attempt of one take: write, render, one check, and a second render only when the
// check rewrote the slide, so the stored picture is always of the saved slide. Model failures are returned, not
// thrown, so a step doesn't pay for them again.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { TakeError } from '#/lib/carousel'
import { outcome, RETRY, unwrap } from '#/server/workflows'
import { AiFailure } from './ai'
import { MAX_ASK_TURNS, RESTYLE_POLL } from './ask-agent'
import { awaitAnswer } from './questions'
import {
  askTurn,
  checkTake,
  commitPlan,
  failAsk,
  failRequest,
  failTake,
  finishAsk,
  finishTake,
  openAsk,
  planRequest,
  askForRun,
  renderTake,
  requestForRun,
  startTakes,
  takeForRun,
  writeTakeSlide,
  type CarouselAskParams,
  type TakeParams,
  type TakeRequestParams,
} from './takes'

const detail = (error: unknown) => (error instanceof AiFailure ? error.detail : String(error).slice(0, 500))

export class CarouselAskWorkflow extends WorkflowEntrypoint<Env, CarouselAskParams> {
  async run(event: WorkflowEvent<CarouselAskParams>, step: WorkflowStep) {
    const { askId } = event.payload
    try {
      const run = await step.do('load', RETRY, () => askForRun(askId))
      if (!run) return { status: 'skipped' }
      await step.do('open', RETRY, () => openAsk(run))
      let turns = 0
      while (turns < MAX_ASK_TURNS) {
        turns++
        const turn = (name: string) => step.do(name, RETRY, () => outcome(() => askTurn(run, turns), AiFailure)).then((o) => unwrap(o, AiFailure))
        let next = await turn(`turn-${turns}`)
        for (let look = 1; next.restyling; look++) {
          await step.sleep(`restyle-${turns}-${look}`, RESTYLE_POLL)
          next = await turn(`turn-${turns}-${look}`)
        }
        if (next.done) break
        if (next.waiting) await awaitAnswer(step, next.waiting, turns, '1 day')
      }
      await step.do('finish', RETRY, () => finishAsk(run))
      return { status: 'planned', turns }
    } catch (error) {
      console.error('Ask failed', { askId, detail: detail(error) })
      await step.do('failed', () => failAsk(askId, 'takes_failed'))
      return { status: 'failed' }
    }
  }
}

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
