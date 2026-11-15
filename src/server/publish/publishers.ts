// The platforms Glendy can publish to.
import type { Platform } from '#/server/social/types'
import type { Publisher } from './platforms'
import { tiktokPublisher } from './tiktok'

export const PUBLISHERS: Partial<Record<Platform, Publisher>> = { tiktok: tiktokPublisher }
