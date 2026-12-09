// Glendy's clarifying questions in the chat: the card docked over the composer while they wait, one question at a
// time with number keys, and afterwards an echo of what was asked and what the creator said.
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { GlendyMark } from "#/components/glendy-mark";
import { buttonClass, CARD, TEXTAREA } from "#/components/ui";
import {
  answerWords,
  isAnswered,
  type Answer,
  type Question,
  type QuestionsView,
} from "#/lib/questions";
import { siteConfig } from "#/lib/site";
import { answerGlendyQuestions } from "#/server/carousel/functions";
import { CHIP } from "./glendy-chat";

type Reply =
  | { kind: "answers"; answers: Answer[] }
  | { kind: "reply"; text: string }
  | { kind: "skip" };

const ERRORS: Record<string, string> = {
  not_found: "Those questions are gone. Send a new message instead.",
  invalid_answer:
    "Those answers don't fit the questions. Check them and send again.",
  unreachable: `${siteConfig.name} couldn't get your answers. Try again.`,
};

/**
 * The questions waiting for the creator, and a way to answer them. Questions just answered stop waiting here at once,
 * before the next read says so.
 */
export function useQuestions(
  carouselId: string,
  questions: QuestionsView[],
  onAnswered: () => void,
) {
  const [sent, setSent] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const open =
    questions
      .filter((q) => q.status === "waiting" && !sent.includes(q.id))
      .at(-1) ?? null;
  const answer = async (reply: Reply) => {
    if (!open) return false;
    setError(null);
    const result = await answerGlendyQuestions({
      data: { carouselId, questionsId: open.id, answer: reply },
    }).catch(() => null);
    if (!result?.ok) {
      setError(ERRORS[result?.error ?? "unreachable"]);
      return false;
    }
    setSent((ids) => [...ids, open.id]);
    onAnswered();
    return true;
  };
  return { open, answer, error };
}

/** Glendy's line that carries the questions: the mascot and the intro. */
function Intro({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2">
      <GlendyMark size={28} className="mt-0.5 shrink-0" />
      <p className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-sm text-zinc-800">
        {text}
      </p>
    </div>
  );
}

const SAID: Partial<Record<QuestionsView["status"], string>> = {
  skipped: "Skipped",
  expired: "No answer",
};

/** In the chat: Glendy's intro, then, once settled, the questions folded into one line and what the creator said. */
export function QuestionsEcho({ view }: { view: QuestionsView }) {
  if (view.status === "waiting")
    return (
      <li>
        <Intro text={view.intro} />
      </li>
    );
  const { questions, answers } = view;
  return (
    <>
      <li className="space-y-1.5">
        <Intro text={view.intro} />
        <details className="group ml-9 text-xs text-zinc-500">
          <summary className="cursor-pointer list-none rounded-full py-1 hover:text-zinc-800 [&::-webkit-details-marker]:hidden">
            {questions.length === 1
              ? questions[0].prompt
              : `${questions.length} questions`}{" "}
            <span className="inline-block group-open:rotate-90 motion-safe:transition-transform">
              ›
            </span>
          </summary>
          <ul className="mt-1 space-y-0.5 pl-2">
            {questions.map((q, i) => (
              <li key={i}>{q.prompt}</li>
            ))}
          </ul>
        </details>
      </li>
      <li className="ml-auto w-fit max-w-[85%]">
        {view.status === "answered" ? (
          <dl
            aria-label="Your answers"
            className="space-y-1 rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm"
          >
            {questions.map((q, i) => (
              <div key={i} className="flex items-baseline gap-2">
                <dt className={`${CHIP} shrink-0`}>{q.header}</dt>
                <dd className={isAnswered(answers?.[i]) ? "" : "text-zinc-500"}>
                  {isAnswered(answers?.[i])
                    ? answerWords(q, answers?.[i])
                    : "Your call"}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p
            className={`rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm ${view.reply ? "" : "text-zinc-500"}`}
          >
            {view.reply ?? SAID[view.status]}
          </p>
        )}
      </li>
    </>
  );
}

/**
 * The draft's questions for Conversation's `after`: each goes after the newest message shown at or before the one that
 * asked, as a message that only asks shows nothing of its own.
 */
export function draftEchoes(
  messages: { seq: number }[],
  questions: QuestionsView[],
) {
  const draft = questions.filter((q) => q.askId === null);
  const at = (q: QuestionsView) =>
    messages.filter((m) => m.seq <= q.seq).at(-1)?.seq;
  return (seq: number) =>
    draft
      .filter((q) => at(q) === seq)
      .map((q) => <QuestionsEcho key={q.id} view={q} />);
}

// One question as the card holds it: the options picked, OTHER for Something else, and the creator's words.
type Draft = { picked: number[]; text: string };
const OTHER = -1;
const EMPTY: Draft = { picked: [], text: "" };
const done = (q: Question, d: Draft) =>
  q.kind === "text"
    ? !!d.text.trim()
    : d.picked.length > 0 && (!d.picked.includes(OTHER) || !!d.text.trim());
const toAnswer = (q: Question, d: Draft): Answer => ({
  picked: d.picked.filter((p) => p !== OTHER),
  text: q.kind === "text" || d.picked.includes(OTHER) ? d.text.trim() : "",
});

function Indicator({ multi, checked }: { multi: boolean; checked: boolean }) {
  const look = checked
    ? "border-brand-600 bg-brand-600"
    : "border-zinc-300 bg-white";
  if (!multi)
    return (
      <span
        aria-hidden
        className={`flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${look}`}
      >
        {checked && <span className="size-2 rounded-full bg-white" />}
      </span>
    );
  return (
    <span
      aria-hidden
      className={`flex size-5 shrink-0 items-center justify-center rounded-[6px] border-2 ${look}`}
    >
      {checked && (
        <svg
          viewBox="0 0 16 16"
          className="size-3.5 fill-none stroke-white stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]"
        >
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      )}
    </span>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="hidden h-5 min-w-5 items-center justify-center rounded-md border border-zinc-200 px-1 font-sans text-[11px] text-zinc-500 sm:inline-flex">
      {children}
    </kbd>
  );
}

function NumberBadge({ n, on }: { n: number; on: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex size-6 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${on ? "bg-brand-600 text-white" : "bg-zinc-100 text-zinc-500"}`}
    >
      {n}
    </span>
  );
}

/** Moves focus into a new question when the card moves on, so keys keep working, unless focus is elsewhere on the page. */
function useFocusStep(step: number) {
  const ref = useRef<HTMLElement>(null);
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step) return;
    last.current = step;
    if (
      document.activeElement &&
      document.activeElement !== document.body &&
      !ref.current?.contains(document.activeElement)
    )
      return;
    ref.current
      ?.querySelector<HTMLElement>("fieldset input, fieldset textarea")
      ?.focus();
  }, [step]);
  return ref;
}

type CardProps = {
  view: QuestionsView;
  onAnswer: (reply: Reply) => Promise<boolean>;
  error: string | null;
  /** Brings the composer back to answer in the creator's own words. */ onReply?: () => void;
};

/** The questions, docked where the composer was: a tab per question, number keys to pick, Enter for the next, Esc to skip. */
export function QuestionsCard({ view, onAnswer, onReply, error }: CardProps) {
  const { questions } = view;
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    questions.map(() => EMPTY),
  );
  const [tab, setTab] = useState(0);
  const [sending, setSending] = useState(false);
  const box = useFocusStep(tab);
  const field = useRef<HTMLInputElement>(null);
  const q = questions[tab];
  const d = drafts[tab];
  const last = tab === questions.length - 1;
  const update = (patch: Partial<Draft>) =>
    setDrafts((all) => all.map((x, i) => (i === tab ? { ...x, ...patch } : x)));
  const toggle = (option: number) =>
    update({
      picked:
        q.kind === "single"
          ? [option]
          : d.picked.includes(option)
            ? d.picked.filter((p) => p !== option)
            : [...d.picked, option],
    });
  const send = async (reply: Reply) => {
    if (sending) return;
    setSending(true);
    await onAnswer(reply);
    setSending(false);
  };
  const next = () =>
    last
      ? void send({
          kind: "answers",
          answers: questions.map((qq, i) => toAnswer(qq, drafts[i])),
        })
      : setTab(tab + 1);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") return void send({ kind: "skip" });
    const typing =
      e.target instanceof HTMLTextAreaElement ||
      (e.target instanceof HTMLInputElement && e.target.type === "text");
    const n = Number(e.key);
    if (
      !typing &&
      q.kind !== "text" &&
      Number.isInteger(n) &&
      n >= 1 &&
      n <= q.options.length + 1
    ) {
      e.preventDefault();
      // Something else's number puts the caret in its field, which picks it.
      if (n === q.options.length + 1) return field.current?.focus();
      toggle(n - 1);
      if (q.kind === "single" && !last) setTab(tab + 1);
      return;
    }
    if (!typing && e.key === "ArrowRight" && !last) setTab(tab + 1);
    else if (!typing && e.key === "ArrowLeft" && tab > 0) setTab(tab - 1);
    else if (
      e.key === "Enter" &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      (done(q, d) || q.kind === "text")
    ) {
      e.preventDefault();
      next();
    }
  };
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={`${siteConfig.name}'s questions`}
      onKeyDown={onKey}
      className={`space-y-3 p-3 outline-none ${CARD}`}
    >
      {questions.length > 1 && (
        <div
          role="tablist"
          aria-label="Questions"
          className="flex flex-wrap gap-1"
        >
          {questions.map((qq, i) => (
            <button
              key={i}
              role="tab"
              type="button"
              aria-selected={i === tab}
              onClick={() => setTab(i)}
              className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition-colors ${i === tab ? "bg-zinc-900 text-white" : done(qq, drafts[i]) ? "bg-brand-50 text-brand-700" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"}`}
            >
              {done(qq, drafts[i]) && <span aria-label="answered">✓</span>}
              {qq.header}
            </button>
          ))}
        </div>
      )}
      <fieldset key={tab} role="tabpanel" className="space-y-1">
        <legend className="mb-2 px-1 text-sm font-semibold text-zinc-900">
          {q.prompt}
        </legend>
        {q.kind === "text" ? (
          <textarea
            aria-label={q.prompt}
            rows={3}
            value={d.text}
            maxLength={500}
            onChange={(e) => update({ text: e.target.value })}
            placeholder="Type your answer"
            className={`${TEXTAREA} resize-none text-sm`}
          />
        ) : (
          <>
            {q.options.map((label, i) => {
              const checked = d.picked.includes(i);
              return (
                <label
                  key={i}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl px-2 py-1 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-brand-500 ${checked ? "bg-brand-50" : "hover:bg-zinc-50"}`}
                >
                  <input
                    type={q.kind === "multi" ? "checkbox" : "radio"}
                    name={`${view.id}-${tab}`}
                    checked={checked}
                    onChange={() => toggle(i)}
                    className="sr-only"
                  />
                  <NumberBadge n={i + 1} on={checked} />
                  <span className="min-w-0 flex-1 font-medium">{label}</span>
                  <Indicator multi={q.kind === "multi"} checked={checked} />
                </label>
              );
            })}
            <SomethingElse
              q={q}
              d={d}
              update={update}
              n={q.options.length + 1}
              field={field}
            />
          </>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="px-1 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex items-center gap-2 border-t border-zinc-100 pt-3">
        {onReply && (
          <button
            type="button"
            onClick={onReply}
            className="rounded-full px-2 py-1 text-xs font-medium text-zinc-500 hover:text-zinc-900"
          >
            Reply in chat
          </button>
        )}
        <span className="flex-1" />
        <button
          type="button"
          disabled={sending}
          onClick={() => void send({ kind: "skip" })}
          className={buttonClass("secondary", "sm")}
        >
          Skip <Kbd>Esc</Kbd>
        </button>
        <button
          type="button"
          onClick={next}
          disabled={sending || (q.kind !== "text" && !done(q, d))}
          className={buttonClass("primary", "sm")}
        >
          {last ? "Send" : "Next"}
        </button>
      </div>
    </section>
  );
}

/**
 * The "Something else…" row. Clicking it, tabbing into it or pressing its number picks it and puts the caret in the
 * field: on a single-choice question that clears the other pick. Left empty (blur, or Esc), it gives the pick back.
 */
function SomethingElse({
  q,
  d,
  update,
  n,
  field,
}: {
  q: Question;
  d: Draft;
  update: (patch: Partial<Draft>) => void;
  n: number;
  field: RefObject<HTMLInputElement | null>;
}) {
  const on = d.picked.includes(OTHER);
  const before = useRef<number[]>([]);
  const pick = () => {
    if (on) return;
    before.current = d.picked;
    update({ picked: q.kind === "single" ? [OTHER] : [...d.picked, OTHER] });
  };
  const release = () => {
    if (!d.text.trim())
      update({
        picked:
          q.kind === "single"
            ? before.current
            : d.picked.filter((p) => p !== OTHER),
      });
  };
  return (
    <div
      onClick={() => field.current?.focus()}
      className={`flex min-h-11 cursor-text items-center gap-3 rounded-2xl px-2 py-1 text-sm transition-colors ${on ? "bg-brand-50 ring-1 ring-brand-500" : "hover:bg-zinc-50"}`}
    >
      <NumberBadge n={n} on={on} />
      <input
        ref={field}
        aria-label={`Something else: ${q.prompt}`}
        placeholder={on ? "Type your answer" : "Something else…"}
        value={d.text}
        onFocus={pick}
        onBlur={release}
        onChange={(e) => update({ text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // Esc leaves the field first; a second Esc skips the questions.
          e.stopPropagation();
          e.currentTarget.blur();
          e.currentTarget.closest("section")?.focus();
        }}
        maxLength={500}
        className="h-9 min-w-0 flex-1 bg-transparent px-1 font-medium placeholder:font-normal placeholder:text-zinc-400 focus:outline-none"
      />
      <Indicator multi={q.kind === "multi"} checked={on} />
    </div>
  );
}
