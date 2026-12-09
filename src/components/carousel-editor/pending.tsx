// The editor while the video is prepped and the draft is written, or after either failed (docs/design/carousel-editor.md,
// "States and failures"): Glendy's conversation live in its panel, the prep step while the video gets ready, the slides
// built in front of the creator from carousel.progress, each layer drawn by Glendy's cursor as the model writes it,
// and the layers of the slide Glendy is on.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useNavSlot } from "#/components/app-nav";
import {
  CarouselFailedCard,
  ConversionFailedCard,
  Cover,
  STEPS,
  STEP_OF,
} from "#/components/carousel";
import { CARD, buttonClass } from "#/components/ui";
import {
  isFinal,
  type CarouselProgress,
  type ConversationMessageView,
  type ConversionError,
  type ConversionStatus,
} from "#/lib/carousel";
import type { QuestionsView } from "#/lib/questions";
import type { CarouselView } from "#/server/carousel/carousels";
import type { PostSummary } from "#/server/carousel/conversions";
import { fetchDraftLive } from "#/server/carousel/functions";
import { EditorPage, TopBar } from "./chrome";
import { Conversation } from "./conversation";
import { draftEchoes, QuestionsCard, useQuestions } from "./questions";
import { LayerFeed, LIVE_MS, Slots, chipOf } from "./live-slots";

type PendingProps = {
  carousel: CarouselView;
  /** The draft's conversation so far, empty before it starts. */
  messages: ConversationMessageView[];
  /** The video's post, whose cover shows while Glendy watches it. */
  post: PostSummary;
  /** The video's prep: the first carousel waits here until its video is ready. */
  conversion: { status: ConversionStatus; errorCode: ConversionError | null };
  /** "My video · TikTok · 0:48", in the request. */
  videoLine: string;
};

type Live = {
  progress: CarouselProgress | null;
  messages: ConversationMessageView[];
  conversion: PendingProps["conversion"];
  questions: QuestionsView[];
};

/**
 * The draft's progress, its conversation with Glendy's live reply, and the video's prep, read together every LIVE_MS
 * while the draft waits or is written; the page reloads once the video's prep ends or the draft is done or failed. An
 * unchanged read keeps the state it had, so the slides render only when something changed.
 */
function useDraftLive({
  carousel,
  messages,
  conversion,
}: Pick<PendingProps, "carousel" | "messages" | "conversion">) {
  const router = useRouter();
  const [live, setLive] = useState<(Live & { key: string }) | null>(null);
  // A reload's data is newer than the last read, as after Try again on a failed video.
  const [loaded, setLoaded] = useState(conversion);
  if (loaded !== conversion) {
    setLoaded(conversion);
    setLive(null);
  }
  const prepping = !isFinal(conversion.status);
  useEffect(() => {
    if (carousel.status !== "generating") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const read = async () => {
      const result = await fetchDraftLive({
        data: { conversionId: carousel.conversionId, carouselId: carousel.id },
      }).catch(() => null);
      if (stopped) return;
      if (result?.ok) {
        const next = {
          progress: result.carousel.progress,
          messages: result.messages,
          conversion: result.conversion,
          questions: result.questions,
        };
        const key = JSON.stringify(next);
        setLive((now) => (now?.key === key ? now : { ...next, key }));
        if (
          result.carousel.status !== "generating" ||
          (prepping && isFinal(result.conversion.status))
        )
          return void router.invalidate();
      }
      timer = setTimeout(() => void read(), LIVE_MS);
    };
    timer = setTimeout(() => void read(), LIVE_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [carousel.id, carousel.conversionId, carousel.status, prepping, router]);
  return (
    live ?? { progress: carousel.progress, messages, conversion, questions: [] }
  );
}

/** Before the outline: the video's cover, once downloaded, with a scan line passing over it, while Glendy preps and watches it. */
function Reading({
  progress,
  post,
  prep,
}: {
  progress: CarouselProgress | null;
  post: Pick<PostSummary, "id" | "hasCover">;
  prep: string | null;
}) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 text-center">
      <div className="relative w-56 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
        <Cover post={post} className="w-full opacity-90" />
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan"
        />
      </div>
      <p className="text-sm text-zinc-600">
        {progress
          ? "Planning the story from what you said."
          : prep
            ? `${prep}.`
            : "Watching your video from start to finish."}
      </p>
    </div>
  );
}

export function Pending({
  carousel,
  messages,
  post,
  videoLine,
  conversion: loaded,
}: PendingProps) {
  const live = useDraftLive({ carousel, messages, conversion: loaded });
  const { progress, conversion } = live;
  const videoFailed = conversion.status === "failed";
  const failed = videoFailed || carousel.status === "failed";
  const prep = isFinal(conversion.status)
    ? null
    : STEPS[STEP_OF[conversion.status]];
  const { navShown } = useNavSlot();
  const asked = useQuestions(carousel.id, live.questions, () => {});
  const waiting = asked.open
    ? undefined
    : live.messages.length > 1
      ? "Thinking"
      : "Watching your video and reading your style";
  const conversation = (
    <Conversation
      messages={live.messages}
      videoLine={videoLine}
      waiting={waiting}
      after={draftEchoes(live.messages, live.questions)}
    />
  );
  // No composer while the draft is written: "Reply in chat" has nowhere to go.
  const card = asked.open && (
    <QuestionsCard
      key={asked.open.id}
      view={asked.open}
      onAnswer={asked.answer}
      error={asked.error}
    />
  );
  const panel = (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{conversation}</div>
      {card}
    </div>
  );
  return (
    <EditorPage
      mood={failed ? "idle" : "thinking"}
      panel={failed ? null : panel}
    >
      <TopBar
        carousel={carousel}
        title={
          carousel.title ||
          progress?.plan?.title ||
          (failed ? "Untitled carousel" : "Writing your slides…")
        }
      >
        {!failed && (
          <>
            <span
              role="status"
              className="ml-auto min-w-0 truncate rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 max-sm:max-w-40"
            >
              {chipOf(progress, prep)}
            </span>
            <button
              type="button"
              disabled
              className={buttonClass("primary", "sm")}
            >
              Export
            </button>
          </>
        )}
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section
          aria-label="Slides"
          className="min-w-0 flex-1 overflow-y-auto bg-zinc-50 p-4 sm:p-8"
        >
          {failed ? (
            <div className="flex min-h-full items-center justify-center">
              {videoFailed ? (
                <ConversionFailedCard
                  brandId={carousel.brandId}
                  post={post}
                  errorCode={conversion.errorCode}
                  className="max-w-xl"
                />
              ) : (
                <CarouselFailedCard carousel={carousel} className="max-w-md" />
              )}
            </div>
          ) : (
            <>
              <div
                className={`mx-auto mb-6 max-h-80 max-w-3xl overflow-y-auto p-4 ${CARD} ${navShown ? "" : "lg:hidden"}`}
              >
                {conversation}
              </div>
              {card && (
                <div
                  className={`mx-auto mb-6 max-w-3xl ${navShown ? "" : "lg:hidden"}`}
                >
                  {card}
                </div>
              )}
              {progress?.plan ? (
                <Slots progress={progress} />
              ) : (
                <Reading progress={progress} post={post} prep={prep} />
              )}
              <p className="mt-8 text-center text-sm text-zinc-500">
                A few minutes. You can leave this page.
              </p>
            </>
          )}
        </section>
        {!failed && (
          <aside
            aria-label="Layers"
            className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4 lg:block"
          >
            <LayerFeed progress={progress} />
          </aside>
        )}
      </div>
    </EditorPage>
  );
}
