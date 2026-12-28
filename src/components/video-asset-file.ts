import type { ViewerFile } from '#/components/file-viewer'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { fileKind } from '#/lib/file-kind'
import { fileSize } from '#/lib/format'
import { videoFilePath, type VideoAssetKind } from '#/lib/videos'
import type { VideoAssetView } from '#/server/videos/videos'

const KIND = {
  raw_footage: 'videos.kindRawFootage',
  audio: 'videos.kindAudio',
  image: 'videos.kindImage',
  document: 'videos.kindDocument',
  other: 'videos.kindOther',
} as const satisfies Record<VideoAssetKind, PlainKey>

/** A video's asset, or a file attached to a comment, as the file viewer takes it. */
export function useAssetFile() {
  const { t, locale } = useI18n()
  return (asset: VideoAssetView) => {
    const src = videoFilePath({ type: 'asset', fileId: asset.id })
    return {
      id: asset.id,
      name: asset.fileName,
      kind: fileKind(asset.fileName, asset.contentType),
      sizeBytes: asset.sizeBytes,
      src,
      download: `${src}?download=1`,
      detail: `${t(KIND[asset.kind])} · ${fileSize(asset.sizeBytes, locale)}`,
    } satisfies ViewerFile
  }
}
