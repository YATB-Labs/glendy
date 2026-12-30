// The platforms Glendy can publish to.
import type { Platform } from '#/server/social/types'
import type { Publisher } from './platforms'
import { facebookPublisher, instagramPublisher } from './meta'
import { tiktokPublisher } from './tiktok'
import { youtubePublisher } from './youtube'

export const PUBLISHERS: Partial<Record<Platform, Publisher>> = {
  tiktok: tiktokPublisher,
  instagram: instagramPublisher,
  facebook: facebookPublisher,
  youtube: youtubePublisher,
}
