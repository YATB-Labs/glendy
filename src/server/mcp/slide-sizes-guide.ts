// The size picker's platform sizes, for agents: the same table, with the names the app shows.
import words from '#/i18n/locales/en/editor'
import { exportSize } from '#/lib/carousel-doc'
import { PLATFORM_SIZES, type SizeUse } from '#/lib/slide-sizes'

export const SLIDE_SIZES_URI = 'glendy://guide/slide-sizes'

const nameOf = (use: SizeUse) => words[use.slice('editor.'.length) as keyof typeof words]
const rows = PLATFORM_SIZES.flatMap(({ name, sizes }) =>
  sizes.map(({ use, spec, aspect, times, posts }) => {
    const note = times > 1 ? `${spec} enlarged ${times} times, as slides can't be that small` : spec.includes(':') ? `${spec} ratio` : ''
    return `| ${name} | ${nameOf(use)} | ${exportSize(aspect).join('x')} | ${posts ? 'yes' : 'no, download the slides'} | ${note} |`
  }),
)

export const SLIDE_SIZES_GUIDE = `# Slide sizes by platform

Pass a size as \`aspect\`. Every slide of a carousel has the same size. For a carousel that exists, update_carousel's doc.setAspect resizes it, and duplicate_carousel makes a resized copy.

| Platform | Use | aspect | Posts from here | Note |
| --- | --- | --- | --- | --- |
${rows.join('\n')}
`
