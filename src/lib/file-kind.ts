/** How the app can show a file: with a player, as a picture, as pages or words, or not at all. */
export type FileKind = 'video' | 'image' | 'audio' | 'pdf' | 'text' | 'other'

// A browser names no type for most of these.
const TEXT = /\.(txt|md|markdown|srt|vtt|ass|csv|tsv|json|ya?ml|xml|fcpxml|edl|log)$/i

export function fileKind(name: string, contentType: string): FileKind {
  const media = /^(video|image|audio)\//.exec(contentType)?.[1] as 'video' | 'image' | 'audio' | undefined
  if (media) return media
  if (contentType === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
  return contentType.startsWith('text/') || contentType === 'application/json' || TEXT.test(name) ? 'text' : 'other'
}
