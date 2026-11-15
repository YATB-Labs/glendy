// The web app's adapter for video to carousel: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  convertPost,
  convertPostInput,
  deleteConversion,
  deleteConversionInput,
  getConversion,
  getConversionInput,
  listConversions,
  listConversionsInput,
  listConvertiblePosts,
  listConvertiblePostsInput,
} from './conversions'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchConversions = createServerFn({ method: 'GET' })
  .validator(listConversionsInput)
  .handler(async ({ data }) => listConversions(await actor(), data))

export const fetchConvertiblePosts = createServerFn({ method: 'GET' })
  .validator(listConvertiblePostsInput)
  .handler(async ({ data }) => listConvertiblePosts(await actor(), data))

export const fetchConversion = createServerFn({ method: 'GET' })
  .validator(getConversionInput)
  .handler(async ({ data }) => getConversion(await actor(), data))

export const startConversion = createServerFn({ method: 'POST' })
  .validator(convertPostInput)
  .handler(async ({ data }) => convertPost(await actor(), data))

export const removeConversion = createServerFn({ method: 'POST' })
  .validator(deleteConversionInput)
  .handler(async ({ data }) => deleteConversion(await actor(), data))
