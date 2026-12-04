import { createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type ComponentType, type ReactNode } from 'react'
import {
  ERROR_MESSAGE,
  JobStatus,
  MediaPicker,
  PLATFORM_LABEL,
  RecentJob,
  targetName,
  type SettingsFormProps,
  useJob,
  useMediaUpload,
} from '#/components/publish'
import { MetaSettingsForm } from '#/components/publish-meta'
import { TiktokSettingsForm } from '#/components/publish-tiktok'
import { Button, CARD, FormError, TEXTAREA } from '#/components/ui'
import type { PublishTarget } from '#/server/publish/jobs'
import { getPublishPage, publishPost } from '#/server/publish/functions'
import type { Platform } from '#/server/social/types'
import { siteConfig } from '#/lib/site'

/** Each platform's settings form, how its caption is labeled, and what to say while it processes. */
const PLATFORM_UI: Record<
  Platform,
  { Form: ComponentType<SettingsFormProps>; captionLabel: string; placeholder: string; processingNote: string }
> = {
  tiktok: {
    Form: TiktokSettingsForm,
    captionLabel: 'Title',
    placeholder: 'Give your video a title',
    processingNote: 'TikTok can take a few minutes to process your video before it shows on your profile.',
  },
  instagram: {
    Form: MetaSettingsForm,
    captionLabel: 'Caption',
    placeholder: 'Write a caption',
    processingNote: 'Instagram is processing your post.',
  },
  facebook: {
    Form: MetaSettingsForm,
    captionLabel: 'Caption',
    placeholder: 'Write a caption',
    processingNote: 'Facebook is processing your post.',
  },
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

/** One part of the composer, under a plain heading. */
function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-sm font-medium text-zinc-900">
        {title}
      </h2>
      {hint && <p className="mt-0.5 text-sm text-zinc-500">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function AccountRow({
  target,
  brandId,
  selected,
  onSelect,
}: {
  target: PublishTarget
  brandId: string
  selected: boolean
  onSelect: () => void
}) {
  const name = targetName(target)
  const reconnect = target.blocked === 'needs_reauth' || target.blocked === 'missing_scope'
  return (
    <li className={`flex items-center transition-colors ${selected ? 'bg-brand-50/60' : ''}`}>
      <label
        className={`flex min-w-0 flex-1 items-center gap-3 px-4 py-3 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-brand-500 ${
          target.blocked ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-zinc-50'
        }`}
      >
        <input
          type="radio"
          name="account"
          className="sr-only"
          checked={selected}
          disabled={Boolean(target.blocked)}
          onChange={onSelect}
        />
        {target.avatarUrl ? (
          <img
            src={target.avatarUrl}
            alt=""
            referrerPolicy="no-referrer"
            className={`size-8 shrink-0 rounded-full bg-zinc-100 object-cover ${target.blocked ? 'opacity-50 grayscale' : ''}`}
          />
        ) : (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-600 uppercase">
            {name.replace('@', '').charAt(0)}
          </span>
        )}
        <span className="min-w-0 flex-1 text-sm">
          <span className={`block truncate font-medium ${target.blocked ? 'text-zinc-500' : 'text-zinc-900'}`}>{name}</span>
          <span className="block truncate text-xs text-zinc-500">
            {PLATFORM_LABEL[target.platform]}
            {target.blocked && ` · ${BLOCKED[target.blocked]}`}
          </span>
        </span>
        {!target.blocked && (
          <span
            aria-hidden
            className={`size-4 shrink-0 rounded-full border transition-[border-width,border-color] ${
              selected ? 'border-[5px] border-brand-600' : 'border-zinc-300'
            }`}
          />
        )}
      </label>
      {reconnect && (
        <a
          href={
            target.reconnectFeatures
              ? `/api/auth/${target.platform}?${new URLSearchParams([
                  ['brand', brandId],
                  ['return', 'app'],
                  ['connection', target.connectionId],
                  ...target.reconnectFeatures.map((f) => ['feature', f]),
                ])}`
              : '/posts'
          }
          className="mr-4 shrink-0 text-sm font-medium text-brand-700 hover:underline"
        >
          Reconnect
        </a>
      )}
    </li>
  )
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
  // TikTok posts videos only; say so before Post rather than after the server refuses it.
  const wrongKind = target && media && !target.kinds.includes(media.kind) ? media.kind : null
  const canPost = Boolean(target && !target.blocked && media && !wrongKind && settings !== null && !pending)
  const waitingFor = !target ? 'Choose an account to post to.' : !media ? 'Add a video or photo.' : settings === null ? 'Finish the settings above.' : null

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
    <main className="mx-auto max-w-xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Publish a post</h1>
      <p className="mt-1 text-sm text-zinc-600">Post a video or photo to {brand.name}'s accounts.</p>

      <div className="mt-10 space-y-10">
        <Section id="account" title="Account">
          {targets.length === 0 ? (
            <p className="rounded-3xl border-2 border-dashed border-zinc-200 p-6 text-center text-sm text-zinc-500">
              No connected accounts yet. Connect one, and it shows up here.
            </p>
          ) : (
            <ul className={`divide-y divide-zinc-100 overflow-hidden ${CARD}`}>
              {targets.map((t) => (
                <AccountRow
                  key={t.accountId}
                  target={t}
                  brandId={brand.id}
                  selected={accountId === t.accountId}
                  onSelect={() => choose(t.accountId)}
                />
              ))}
            </ul>
          )}
        </Section>

        <Section id="media" title="Media" hint={`It uploads to ${siteConfig.name} first. Nothing reaches the platform until you post.`}>
          <MediaPicker upload={upload} pick={(file) => void pick(file)} />
          {target && wrongKind && (
            <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
              {PLATFORM_LABEL[target.platform]} can't post a {wrongKind === 'image' ? 'photo' : 'video'}. Pick a{' '}
              {wrongKind === 'image' ? 'video' : 'photo'} instead.
            </p>
          )}
        </Section>

        <Section id="details" title="Details" hint={target ? undefined : 'Choose an account to see its options.'}>
          {target && ui && (
            <div className="space-y-6">
              <label className="block text-sm">
                <span className="mb-1.5 block font-medium text-zinc-700">{ui.captionLabel}</span>
                <textarea
                  value={caption}
                  maxLength={2200}
                  rows={3}
                  placeholder={ui.placeholder}
                  onChange={(e) => setCaption(e.target.value)}
                  className={`resize-y ${TEXTAREA}`}
                />
                <span className="mt-1 block text-right text-xs text-zinc-400 tabular-nums">{caption.length} / 2200</span>
              </label>
              <ui.Form key={target.accountId} brandId={brand.id} target={target} media={media} onChange={setSettings} />
            </div>
          )}
        </Section>

        <div className="space-y-3 border-t border-zinc-200 pt-6">
          <FormError message={error} />
          {job && (
            <section aria-label="This post">
              <JobStatus job={job} processingNote={ui?.processingNote} />
            </section>
          )}
          <Button type="button" onClick={submit} disabled={!canPost}>
            {pending ? 'Posting…' : target ? `Post to ${PLATFORM_LABEL[target.platform]}` : 'Post'}
          </Button>
          {!canPost && !pending && waitingFor && <p className="text-center text-xs text-zinc-500">{waitingFor}</p>}
        </div>

        {jobs.length > 0 && (
          <section aria-labelledby="recent">
            <h2 id="recent" className="text-sm font-medium text-zinc-900">
              Recent posts
            </h2>
            <ul className="mt-2 divide-y divide-zinc-100">
              {jobs.map((j) => (
                <RecentJob key={j.id} job={j} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  )
}
