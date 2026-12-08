// The web app's adapter for the brand media library: server functions that resolve the signed-in user and call the
// operations. Uploads and file bytes go through the API routes, which handle multipart and streaming.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  brandAssetInput,
  listBrandAssets,
  listBrandAssetsInput,
  removeBrandAsset,
  renameBrandAsset,
  renameBrandAssetInput,
  restoreBrandAsset,
  searchBrandAssets,
  searchBrandAssetsInput,
} from './assets'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const listBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(listBrandAssetsInput)
  .handler(async ({ data }) => listBrandAssets(await actor(), data))

export const removeBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => removeBrandAsset(await actor(), data))

export const restoreBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => restoreBrandAsset(await actor(), data))

export const searchBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(searchBrandAssetsInput)
  .handler(async ({ data }) => searchBrandAssets(await actor(), data))

export const renameBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(renameBrandAssetInput)
  .handler(async ({ data }) => renameBrandAsset(await actor(), data))
