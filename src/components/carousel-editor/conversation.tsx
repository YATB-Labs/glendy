// Glendy's panel (docs/design/carousel-editor.md, "Conversations"): the conversation that wrote the carousel as a chat,
// in order: the creator's message, then Glendy's replies, its words and each tool call as a step line with its
// status. Live while the draft is written, with the reply in flight last, and kept in the editor afterwards.
import { Fragment, useEffect, useRef, type ReactNode } from "react";
import type {
  ConversationMessageView,
  ConversationPart,
  StepStatus,
} from "#/lib/carousel";
import { siteConfig } from "#/lib/site";

type ConversationProps = {
  messages: ConversationMessageView[];
  /** "My video · TikTok · 0:48", under the creator's first message. */
  videoLine?: string;
  /** While Glendy works: what it is doing when no reply of its is live, such as "Thinking". Absent once it is done. */
  waiting?: string;
  /** List items that go right after message `seq`, such as the questions it asked. */
  after?: (seq: number) => ReactNode;
  /** More of the chat after the conversation, as list items. */
  children?: ReactNode;
};

type Tone = "active" | "queued" | "done" | "failed";
const TONE: Record<StepStatus, Tone> = {
  writing: "active",
  running: "active",
  queued: "queued",
  done: "done",
  failed: "failed",
};
const MARKS = {
  done: ["bg-emerald-50 text-emerald-700", "m3.5 8.5 3 3 6-7"],
  failed: ["bg-red-50 text-red-700", "M8 4v5m0 3v.01"],
} as const;
const LINE: Record<Tone, string> = {
  active: "font-medium text-zinc-900",
  queued: "text-zinc-500",
  done: "text-zinc-600",
  failed: "text-red-700",
};

function StepIcon({ tone }: { tone: Tone }) {
  if (tone === "active")
    return (
      <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
    );
  if (tone === "queued")
    return (
      <span className="size-5 shrink-0 rounded-full border-2 border-zinc-200" />
    );
  const [look, path] = MARKS[tone];
  return (
    <span
      className={`flex size-5 shrink-0 items-center justify-center rounded-full ${look}`}
    >
      <svg
        viewBox="0 0 16 16"
        className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
      >
        <path d={path} />
      </svg>
    </span>
  );
}

/** A step line: under way with a spinner and an ellipsis, waiting its turn, done, or failed. */
function StepLine({
  label,
  tone,
  detail,
}: {
  label: string;
  tone: Tone;
  detail?: string | null;
}) {
  return (
    <div
      aria-current={tone === "active" ? "step" : undefined}
      data-step={tone}
      className={`flex gap-2.5 text-sm ${LINE[tone]}`}
    >
      <StepIcon tone={tone} />
      <span className="min-w-0 pt-px">
        {tone === "active" ? `${label}…` : label}
        {detail && (
          <span className="block text-xs text-zinc-500">{detail}</span>
        )}
      </span>
    </div>
  );
}

function Part({ part }: { part: ConversationPart }) {
  if (part.type === "text")
    return (
      <p className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-sm text-zinc-800">
        {part.text}
      </p>
    );
  return (
    <StepLine
      label={part.label}
      tone={TONE[part.status]}
      detail={part.detail}
    />
  );
}

const scrollBox = (el: HTMLElement | null) => {
  for (let box = el?.parentElement; box; box = box.parentElement)
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  return null;
};

/** Keeps the panel scrolled to its newest line as the chat grows, unless the creator scrolled up from it. */
function useFollow() {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const box = scrollBox(list.current);
    if (!box || !list.current) return;
    let pinned = true;
    const follow = () => {
      if (pinned) box.scrollTop = box.scrollHeight;
    };
    const onScroll = () =>
      (pinned = box.scrollHeight - box.scrollTop - box.clientHeight < 48);
    const observer = new ResizeObserver(follow);
    observer.observe(list.current);
    observer.observe(box);
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", onScroll);
    };
  }, []);
  return list;
}

export function Conversation({
  messages,
  videoLine,
  waiting,
  after,
  children,
}: ConversationProps) {
  const list = useFollow();
  const thinking = messages.at(-1)?.thinking;
  const under =
    waiting === undefined
      ? null
      : thinking === undefined
        ? waiting
        : thinking
          ? "Thinking"
          : null;
  return (
    <ol
      ref={list}
      aria-label={`Your conversation with ${siteConfig.name}`}
      aria-live="polite"
      className="space-y-3"
    >
      {messages.map((message, i) => (
        <Fragment key={message.seq}>
          {message.role === "user" ? (
            <li className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm">
              {message.parts
                .map((p) => (p.type === "text" ? p.text : ""))
                .join(" ")}
              {i === 0 && videoLine && (
                <span className="mt-0.5 block truncate text-xs text-zinc-500">
                  {videoLine}
                </span>
              )}
            </li>
          ) : (
            <li className="space-y-2">
              {message.parts.map((part, n) => (
                <Part key={part.type === "step" ? part.id : n} part={part} />
              ))}
            </li>
          )}
          {after?.(message.seq)}
        </Fragment>
      ))}
      {under && (
        <li>
          <StepLine label={under} tone="active" />
        </li>
      )}
      {children}
    </ol>
  );
}
