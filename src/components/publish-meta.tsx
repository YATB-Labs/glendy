import { useEffect } from 'react'
import { NO_SETTINGS } from '#/lib/meta-publish'
import { whatAccountGets } from '#/lib/publish-rules'
import { ERROR_MESSAGE, targetName, type SettingsFormProps } from './publish'

/** Instagram and Facebook take nothing beyond the caption, so the form says where the post goes and checks the
 *  file against the platform's limits. */
export function MetaSettingsForm({ target, media, onChange }: SettingsFormProps) {
  const gets = media ? whatAccountGets(target.platform, [media]) : null
  const problem = gets && !gets.ok ? gets.reason : null
  useEffect(() => onChange(problem ? null : NO_SETTINGS), [onChange, problem])
  const where =
    target.platform === 'instagram'
      ? media?.kind === 'video'
        ? 'This video posts as a Reel and shows in your feed.'
        : 'This photo posts to your feed.'
      : media?.kind === 'video'
        ? 'This video posts to the Page as a Reel.'
        : 'This photo posts to the Page.'
  return (
    <section aria-label={`${target.platform === 'instagram' ? 'Instagram' : 'Facebook'} settings`} className="space-y-3 text-sm">
      <div className="text-zinc-600">
        <p>
          Posting to {target.platform === 'instagram' ? 'Instagram as ' : 'the Facebook Page '}
          <span className="font-medium text-zinc-900">{targetName(target)}</span>
        </p>
        {media && <p className="text-zinc-500">{where}</p>}
      </div>
      {problem && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
          {ERROR_MESSAGE[problem]}
        </p>
      )}
    </section>
  )
}
