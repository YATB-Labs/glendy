// Where "Stop these emails" in an email about replies leads. Opening it changes nothing, because mail apps open links to
// check them. It says neither which video nor whose.
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { GlendyMark } from '#/components/glendy-mark'
import { AuthCard, Button, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { stopReplyEmailsFn } from '#/server/videos/functions'

export const Route = createFileRoute('/watch_/stop')({
  validateSearch: z.object({ video: z.string().catch(''), user: z.string().catch(''), expires: z.number().catch(0), sig: z.string().catch('') }),
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('videos.stopEmailsTitle') }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: StopEmails,
})

function StopEmails() {
  const { t } = useI18n()
  const search = Route.useSearch()
  const [state, setState] = useState<'stopping' | 'stopped' | 'failed' | 'invalid' | null>(null)

  async function stop() {
    setState('stopping')
    const result = await stopReplyEmailsFn({ data: search }).catch(() => null)
    setState(result ? (result.ok ? 'stopped' : 'invalid') : 'failed')
  }

  return (
    <main>
      <p role="status" className="sr-only">{state === 'stopped' ? t('videos.emailsStoppedTitle') : null}</p>
      {state === 'stopped' ? (
        <AuthCard title={t('videos.emailsStoppedTitle')} subtitle={t('videos.emailsStoppedBody')}>
          <GlendyMark size={96} mood="happy" className="mx-auto" />
        </AuthCard>
      ) : (
        <AuthCard title={t('videos.stopEmailsTitle')} subtitle={t('videos.stopEmailsBody')}>
          <FormError message={state === 'failed' ? t('videos.saveFailed') : state === 'invalid' ? t('videos.stopEmailsInvalid') : null} />
          <Button type="button" disabled={state === 'stopping'} onClick={() => void stop()}>{t('videos.stopEmails')}</Button>
        </AuthCard>
      )}
    </main>
  )
}
