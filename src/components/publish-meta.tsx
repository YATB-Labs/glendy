import { useEffect } from 'react'
import { instagramProblem, NO_SETTINGS } from '#/lib/meta-publish'
import { ERROR_MESSAGE, targetName, type SettingsFormProps } from './publish'

/** Instagram and Facebook take nothing beyond the caption, so the form says where the post goes and checks the
 *  file against Instagram's limits. */
export function MetaSettingsForm({ target, media, onChange }: SettingsFormProps) {
  const problem = target.platform === 'instagram' && media ? instagramProblem(media) : null
  useEffect(() => onChange(problem ? null : NO_SETTINGS), [onChange, problem])
  const where =
    target.platform === 'instagram'
      ? media?.kind === 'video'
        ? 'This video posts as a Reel and shows in your feed.'
        : 'This photo posts to your feed.'
      : media?.kind === 'video'
        ? 'This video posts to the Page.'
        : 'This photo posts to the Page.'
  return (
    <section
      aria-label={`${target.platform === 'instagram' ? 'Instagram' : 'Facebook'} settings`}
      className="space-y-3 rounded-xl border border-zinc-200 p-4 text-sm"
    >
      <p>
        Posting to {target.platform === 'instagram' ? 'Instagram as ' : 'the Facebook Page '}
        <span className="font-semibold">{targetName(target)}</span>
      </p>
      {media && <p className="text-zinc-600">{where}</p>}
      {problem && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-red-700">
          {ERROR_MESSAGE[problem]}
        </p>
      )}
    </section>
  )
}
