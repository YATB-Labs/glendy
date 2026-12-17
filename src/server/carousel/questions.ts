// Glendy's clarifying questions (src/lib/questions.ts). A turn whose only call is ask_questions saves the questions as
// a carousel_question row and returns its id; the Workflow then waits for the creator's answer (awaitAnswer) and saves
// it as the call's result, so the loop goes on from there. answerQuestions is how any client answers.
import { env, type WorkflowStep } from 'cloudflare:workers'
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { Answer, ASK_QUESTIONS, AskQuestionsInput, answerWords, isAnswered, MAX_QUESTIONS, type QuestionStatus, type QuestionsView } from '#/lib/questions'
import { sha256 } from '#/lib/takes'
import { db } from '#/server/db/client'
import { carouselQuestion } from '#/server/db/schema'
import { instanceId, RETRY } from '#/server/workflows'
import { owned } from './carousels'
import { appendDraftMessage, saveMessage, type ToolCall } from './conversations'
import { notifyCarousel } from './live-room'

type Actor = { userId: string }

/** The event answerQuestions sends the Workflow that asked. */
const ANSWERED = 'questions-answered'

/** Where an ask_questions call was made: its conversation and message, and the ask or draft attempt that runs it. */
export type AskedAt = { carouselId: string; conversationId: string; seq: number; askId: string | null; attempt: number | null }

/**
 * Saves the questions of a turn whose only call is ask_questions, once, and returns their id for the Workflow to wait
 * on. Null for any other turn: its ask_questions calls, if any, are answered with notAsked.
 */
export async function openQuestions(at: AskedAt, calls: ToolCall[]): Promise<string | null> {
  const [call, ...rest] = calls
  if (rest.length || call?.name !== ASK_QUESTIONS) return null
  const parsed = AskQuestionsInput.safeParse(call.input)
  if (!parsed.success) return null
  const id = `cq_${(await sha256(`${at.conversationId}.${call.id}`)).slice(0, 20)}`
  await db
    .insert(carouselQuestion)
    .values({ id, ...at, toolCallId: call.id, ...parsed.data, status: 'waiting' })
    .onConflictDoNothing()
  await notifyCarousel(at.carouselId, { type: 'chat' })
  return id
}

/** Why an ask_questions call was not put to the creator. */
export function notAsked(call: ToolCall, calls: ToolCall[]) {
  if (calls.length > 1) return 'Nothing was asked: call ask_questions alone, with no other tool in the same turn.'
  const parsed = AskQuestionsInput.safeParse(call.input)
  return parsed.success ? 'Nothing was asked.' : `Nothing was asked: that input does not fit ask_questions: ${z.prettifyError(parsed.error)}`
}

const rowOf = (id: string) => db.select().from(carouselQuestion).where(eq(carouselQuestion.id, id)).get()
type Row = NonNullable<Awaited<ReturnType<typeof rowOf>>>

/** The call's result for the model: what the creator said, or that they said nothing. */
function resultText(row: Row) {
  switch (row.status) {
    case 'answered':
      return [
        'The creator answered:',
        ...row.questions.map((q, i) => {
          const a = row.answers?.[i]
          return `${i + 1}. ${q.prompt}\n   ${isAnswered(a) ? answerWords(q, a) : 'No answer: your call.'}`
        }),
      ].join('\n')
    case 'replied':
      return `The creator answered in their own words instead: "${row.reply}"`
    case 'skipped':
      return 'The creator skipped the questions. Go on with your best judgment.'
    default:
      return 'No answer came. Go on with your best judgment.'
  }
}

/**
 * Waits for the creator to answer the questions `id`, at most `timeout`, then saves the answer, or that none came, as
 * the call's result. `n` makes the step names unique within the run.
 */
export async function awaitAnswer(step: WorkflowStep, id: string, n: number, timeout: '10 minutes' | '1 day') {
  const waiting = await step.do(`asked-${n}`, RETRY, async () => (await rowOf(id))?.status === 'waiting')
  if (waiting) {
    // A timeout throws: the next step finds the questions still waiting and expires them.
    await step.waitForEvent(`answer-${n}`, { type: ANSWERED, timeout }).catch(() => null)
  }
  await step.do(`answered-${n}`, RETRY, async () => {
    await db.update(carouselQuestion).set({ status: 'expired' }).where(and(eq(carouselQuestion.id, id), eq(carouselQuestion.status, 'waiting')))
    const row = await rowOf(id)
    if (!row) throw new Error(`questions ${id} are gone`)
    const content = [{ role: 'tool' as const, toolCallId: row.toolCallId, content: [{ type: 'text' as const, content: resultText(row) }] }]
    const message = { seq: row.seq + 1, role: 'user' as const, content }
    if (row.askId) await saveMessage(row.conversationId, message)
    else if (row.attempt !== null) await appendDraftMessage(row.carouselId, row.attempt, message)
    await notifyCarousel(row.carouselId, { type: 'chat' })
  })
}

/** Every question Glendy asked on a carousel, oldest first. */
export async function questionsOf(carouselId: string): Promise<(QuestionsView & { attempt: number | null })[]> {
  const rows = await db.select().from(carouselQuestion).where(eq(carouselQuestion.carouselId, carouselId)).orderBy(asc(carouselQuestion.createdAt), asc(carouselQuestion.seq))
  return rows.map((r) => ({ id: r.id, askId: r.askId, attempt: r.attempt, seq: r.seq, intro: r.intro, questions: r.questions, status: r.status, answers: r.answers, reply: r.reply }))
}

export const answerQuestionsInput = z.object({
  carouselId: z.string().min(1),
  questionsId: z.string().min(1),
  answer: z.discriminatedUnion('kind', [
    /** One answer per question, in order. A question left blank is Glendy's call. */
    z.object({ kind: z.literal('answers'), answers: z.array(Answer).max(MAX_QUESTIONS) }),
    /** The creator's own words instead of answers. */
    z.object({ kind: z.literal('reply'), text: z.string().trim().min(1).max(1000) }),
    z.object({ kind: z.literal('skip') }),
  ]),
})

/**
 * The creator answers Glendy's questions, replies in their own words, or skips them, and the Workflow that asked goes
 * on. Questions already settled keep their first answer: the result has their status.
 */
export async function answerQuestions(
  actor: Actor,
  input: z.input<typeof answerQuestionsInput>,
): Promise<{ ok: true; status: QuestionStatus } | { ok: false; error: 'not_found' | 'invalid_answer' }> {
  const { carouselId, questionsId, answer } = answerQuestionsInput.parse(input)
  if (!(await owned(actor, carouselId))) return { ok: false, error: 'not_found' }
  const row = await rowOf(questionsId)
  if (row?.carouselId !== carouselId) return { ok: false, error: 'not_found' }
  if (row.status === 'waiting') {
    if (answer.kind === 'answers') {
      const fits =
        answer.answers.length === row.questions.length &&
        answer.answers.every((a, i) => {
          const q = row.questions[i]
          const picks = new Set(a.picked)
          return picks.size === a.picked.length && a.picked.every((p) => p < q.options.length) && (q.kind === 'multi' || a.picked.length <= 1) && (q.kind !== 'text' || !a.picked.length)
        })
      if (!fits) return { ok: false, error: 'invalid_answer' }
    }
    const set =
      answer.kind === 'answers'
        ? { status: 'answered' as const, answers: answer.answers }
        : answer.kind === 'reply'
          ? { status: 'replied' as const, reply: answer.text }
          : { status: 'skipped' as const }
    await db.update(carouselQuestion).set(set).where(and(eq(carouselQuestion.id, row.id), eq(carouselQuestion.status, 'waiting')))
    await notifyCarousel(carouselId, { type: 'chat' })
  }
  // Sent again on a retry, in case the first send was lost. The Workflow also reads the row before it waits.
  try {
    const workflow = row.askId ? await env.CAROUSEL_ASK.get(row.askId) : await env.CAROUSEL.get(instanceId(row.carouselId, row.attempt ?? 0))
    await workflow.sendEvent({ type: ANSWERED, payload: { questionsId: row.id } })
  } catch (error) {
    console.error('Answer event failed', { questionsId: row.id, error: String(error) })
  }
  const now = await rowOf(row.id)
  return { ok: true, status: now?.status ?? row.status }
}
