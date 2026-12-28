// The platforms Glendy can publish to. YouTube isn't one yet: its accounts are for viewing.
import type { Platform } from '#/server/social/types'
import type { Publisher } from './platforms'
import { facebookPublisher, instagramPublisher } from './meta'
import { tiktokPublisher } from './tiktok'

export const PUBLISHERS: Partial<Record<Platform, Publisher>> = {
  tiktok: tiktokPublisher,
  instagram: instagramPublisher,
  facebook: facebookPublisher,
}
