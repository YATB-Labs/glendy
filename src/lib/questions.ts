// Glendy's clarifying questions: ask_questions puts 1 to 4 questions to the creator, and the loop that asked waits for
// the answer. Each choice question also takes the creator's own words ("Something else"), so options never need an
// "Other" of their own.
import { z } from 'zod'

export const ASK_QUESTIONS = 'ask_questions'
export const MAX_QUESTIONS = 4
export const MAX_OPTIONS = 6

export const QUESTION_STATUSES = ['waiting', 'answered', 'replied', 'skipped', 'expired'] as const
export type QuestionStatus = (typeof QUESTION_STATUSES)[number]

const Question = z.object({
  header: z.string().trim().min(1).max(24).describe('A one- or two-word label for the question, such as "Slide" or "Tone".'),
  prompt: z.string().trim().min(1).max(200).describe('The question, in one short sentence.'),
  kind: z.enum(['single', 'multi', 'text']).describe('single: the creator picks one option. multi: any number. text: the creator writes an answer.'),
  options: z
    .array(z.string().trim().min(1).max(80))
    .max(MAX_OPTIONS)
    .describe(`2 to ${MAX_OPTIONS} short answers to pick from, empty for text. The creator can always write something else instead.`),
})
export type Question = z.infer<typeof Question>

export const AskQuestionsInput = z.object({
  intro: z.string().trim().min(1).max(300).describe('One short line to the creator before the questions, such as "Two quick things before I start:".'),
  questions: z
    .array(Question)
    .min(1)
    .max(MAX_QUESTIONS)
    .superRefine((questions, ctx) =>
      questions.forEach((q, i) => {
        const fits = q.kind === 'text' ? q.options.length === 0 : q.options.length >= 2
        if (!fits) ctx.addIssue({ code: 'custom', path: [i, 'options'], message: q.kind === 'text' ? 'A text question has no options.' : 'A choice question needs at least 2 options.' })
      }),
    ),
})

/** The creator's answer to one question: the options picked, by index, and their own words (a text answer, or Something else). */
export const Answer = z.object({ picked: z.array(z.number().int().min(0)).max(MAX_OPTIONS), text: z.string().trim().max(500) })
export type Answer = z.infer<typeof Answer>

export type QuestionsView = {
  id: string
  /** The editor ask that asked them, or null for the draft's. */
  askId: string | null
  /** The message of the conversation that asked them. */
  seq: number
  intro: string
  questions: Question[]
  status: QuestionStatus
  /** One per question, in order, once answered. */
  answers: Answer[] | null
  /** The creator's own words instead of answers. */
  reply: string | null
}

export const isAnswered = (a: Answer | undefined) => !!a && (a.picked.length > 0 || a.text.trim() !== '')

/** What the creator answered to one question, in words: the options they picked, then their own words in quotes. */
export function answerWords(q: Question, a: Answer | undefined) {
  if (!a) return ''
  const own = a.text.trim()
  if (q.kind === 'text') return own
  return [...a.picked.map((i) => q.options[i]), ...(own ? [`“${own}”`] : [])].join(', ')
}
