import { useState, type FormEvent } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { useTurnstile } from '#/components/turnstile'
import { Button, FormError, INPUT } from '#/components/ui'
import { posthog } from '#/lib/posthog'
import { landingCopy } from '#/lib/site'
import type { WaitlistSource } from '#/lib/waitlist'
import { joinWaitlistFn } from '#/server/waitlist/functions'

/**
 * An email field and Join the waitlist, in one row from 640px. Once joined, glendy cheers in its place. `blue` is for
 * a brand-blue background.
 */
export function WaitlistForm({ source, siteKey, blue = false, id }: { source: WaitlistSource; siteKey: string; blue?: boolean; id?: string }) {
  const c = landingCopy.waitlist
  const turnstile = useTurnstile(siteKey, { quiet: true })
  const [pending, setPending] = useState(false)
  const [joined, setJoined] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!turnstile.token) return
    const email = String(new FormData(e.currentTarget).get('email'))
    setPending(true)
    setError(null)
    const result = await joinWaitlistFn({ data: { email, source, token: turnstile.token } }).catch(() => null)
    turnstile.reset()
    setPending(false)
    if (result?.ok) {
      posthog.capture('waitlist_form_succeeded', { source })
      setJoined(true)
      return
    }
    setError(c.errors[result ? result.error : 'failed'])
  }

  if (joined)
    return (
      <p role="status" className={`mx-auto flex max-w-md items-center justify-center gap-3 text-left font-medium ${blue ? 'text-white' : 'text-zinc-900'}`}>
        <span className={`grid size-12 shrink-0 place-items-center rounded-full ${blue ? 'bg-white' : 'bg-brand-50'}`}>
          <GlendyMark size={36} mood="happy" />
        </span>
        {c.joined}
      </p>
    )

  return (
    <form id={id} onSubmit={onSubmit} className="mx-auto w-full max-w-md scroll-mt-24 space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row">
        <label className="sr-only" htmlFor={`waitlist-${source}`}>
          {c.label}
        </label>
        <input id={`waitlist-${source}`} name="email" type="email" required autoComplete="email" placeholder={c.placeholder} className={`${INPUT} text-zinc-900`} />
        <Button type="submit" variant={blue ? 'inverse' : 'primary'} className="shrink-0 sm:w-auto" disabled={pending || !turnstile.token}>
          {c.cta}
        </Button>
      </div>
      {turnstile.widget}
      <FormError message={error} />
    </form>
  )
}
