import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type ComponentType } from 'react'
import {
  ERROR_MESSAGE,
  JobStatus,
  LiveJob,
  MediaPreview,
  PLATFORM_LABEL,
  targetName,
  type SettingsFormProps,
  useJob,
  useMediaUpload,
} from '#/components/publish'
import { MetaSettingsForm } from '#/components/publish-meta'
import { TiktokSettingsForm } from '#/components/publish-tiktok'
import { Button, FormError, GlendyMark } from '#/components/ui'
import type { PublishTarget } from '#/server/publish/jobs'
import { getPublishPage, publishPost } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'

/** Each platform's settings form, the label its caption goes by, and what to say while it processes. */
const PLATFORM_UI: Partial<
  Record<Platform, { Form: ComponentType<SettingsFormProps>; captionLabel: string; processingNote?: string }>
> = {
  tiktok: {
    Form: TiktokSettingsForm,
    captionLabel: 'Title',
    processingNote: 'TikTok can take a few minutes to process your video before it shows on your profile.',
  },
  instagram: { Form: MetaSettingsForm, captionLabel: 'Caption', processingNote: 'Instagram is processing your post.' },
  facebook: { Form: MetaSettingsForm, captionLabel: 'Caption', processingNote: 'Facebook is processing your post.' },
}

export const Route = createFileRoute('/_app/publish')({
  head: () => ({ meta: [{ title: 'Publish' }] }),
  loader: () => getPublishPage(),
  gcTime: 0,
  component: PublishPage,
})

const BLOCKED: Record<NonNullable<PublishTarget['blocked']>, string> = {
  needs_reauth: 'Reconnect to post',
  missing_scope: 'Reconnect and allow posting',
  unsupported: 'Posting coming soon',
}

function PublishPage() {
  const { brand, targets, jobs } = Route.useLoaderData()
  const router = useRouter()
  const post = useServerFn(publishPost)
  const { upload, pick } = useMediaUpload(brand.id)
  const [accountId, setAccountId] = useState<string | null>(null)
  const [caption, setCaption] = useState('')
  const [settings, setSettings] = useState<unknown | null>(null)
  const [jobId, setJobId] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [job, setJob] = useJob(null)

  const target = targets.find((t) => t.accountId === accountId) ?? null
  const ui = target ? PLATFORM_UI[target.platform] : undefined
  const media = upload.state === 'ready' ? upload.media : null
  const canPost = Boolean(target && !target.blocked && ui && media && settings !== null && !pending)

  function choose(id: string) {
    setAccountId(id)
    setSettings(null)
    setJob(null)
  }

  async function submit() {
    if (!target || !media) return
    setPending(true)
    setError(null)
    setJob(null)
    const result = await post({
      data: { jobId, brandId: brand.id, accountId: target.accountId, mediaId: media.id, caption, settings },
    }).catch(() => null)
    setPending(false)
    if (!result) return setError(ERROR_MESSAGE.unknown)
    if (!result.ok) return setError(ERROR_MESSAGE[result.error])
    setJob(result.job)
    setJobId(crypto.randomUUID())
    await router.invalidate()
  }

  return (
    <main className="mx-auto max-w-3xl space-y-8 px-4 py-10">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Publish a post</h1>
        <p className="mt-1 text-sm text-zinc-600">Upload a video or photo and post it to one of {brand.name}'s accounts.</p>
      </div>

      {targets.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 p-10 text-center text-sm text-zinc-600">
          <GlendyMark size={56} className="mx-auto mb-4" />
          No connected accounts yet. Connect one, and it shows up here.
        </div>
      ) : (
        <section aria-labelledby="post-to">
          <h2 id="post-to" className="text-sm font-semibold">
            Post to
          </h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {targets.map((t) => (
              <li key={t.accountId}>
                <label
                  className={`flex items-center gap-3 rounded-xl border p-3 text-sm ${
                    accountId === t.accountId ? 'border-brand-500 ring-2 ring-brand-100' : 'border-zinc-200'
                  } ${t.blocked ? 'opacity-60' : 'cursor-pointer hover:bg-zinc-50'}`}
                >
                  <input
                    type="radio"
                    name="account"
                    className="sr-only"
                    checked={accountId === t.accountId}
                    disabled={Boolean(t.blocked)}
                    onChange={() => choose(t.accountId)}
                  />
                  {t.avatarUrl ? (
                    <img src={t.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-9 rounded-full bg-zinc-100" />
                  ) : (
                    <span className="size-9 rounded-full bg-zinc-100" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{targetName(t)}</span>
                    <span className="block text-xs text-zinc-500">
                      {PLATFORM_LABEL[t.platform]}
                      {t.blocked && ` · ${BLOCKED[t.blocked]}`}
                    </span>
                  </span>
                </label>
                {(t.blocked === 'needs_reauth' || t.blocked === 'missing_scope') && (
                  <a
                    href={`/api/auth/${t.platform}?${new URLSearchParams({ brand: brand.id, return: 'app' })}`}
                    className="mt-1 inline-block text-xs font-medium text-brand-700 underline"
                  >
                    Reconnect {PLATFORM_LABEL[t.platform]}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="media" className="space-y-3">
        <h2 id="media" className="text-sm font-semibold">
          Media
        </h2>
        <input
          type="file"
          aria-label="Video or photo"
          accept="video/mp4,video/quicktime,image/*"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void pick(file)
          }}
          className="block w-full text-sm file:mr-3 file:h-10 file:rounded-lg file:border file:border-zinc-300 file:bg-white file:px-4 file:text-sm file:font-medium hover:file:bg-zinc-50"
        />
        {upload.state === 'error' && <FormError message={upload.message} />}
        <MediaPreview upload={upload} />
      </section>

      {target && ui && (
        <>
          <label className="block text-sm">
            <span className="mb-1.5 block font-semibold">{ui.captionLabel}</span>
            <textarea
              value={caption}
              maxLength={2200}
              rows={3}
              onChange={(e) => setCaption(e.target.value)}
              className="block w-full rounded-lg border border-zinc-300 px-3 py-2 text-zinc-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none"
            />
            <span className="mt-1 block text-right text-xs text-zinc-500">{caption.length} / 2200</span>
          </label>
          <ui.Form key={target.accountId} brandId={brand.id} target={target} media={media} onChange={setSettings} />
        </>
      )}

      <div className="space-y-3">
        <FormError message={error} />
        {job && (
          <section aria-label="This post">
            <JobStatus job={job} processingNote={ui?.processingNote} />
          </section>
        )}
        <Button type="button" onClick={submit} disabled={!canPost}>
          {pending ? 'Posting…' : target ? `Post to ${PLATFORM_LABEL[target.platform]}` : 'Post'}
        </Button>
      </div>

      {jobs.length > 0 && (
        <section aria-labelledby="recent">
          <h2 id="recent" className="text-sm font-semibold">
            Recent posts
          </h2>
          <ul className="mt-3 space-y-2">
            {jobs.map((j) => (
              <li key={j.id} className="text-sm">
                <p className="mb-1 truncate text-zinc-600">
                  {j.accountName ?? PLATFORM_LABEL[j.platform]} · {j.caption || `(no caption)`}
                </p>
                <LiveJob job={j} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
