// The web app's adapter for the brand media library: server functions that resolve the signed-in user and call the
// operations. Uploads and file bytes go through the API routes, which handle multipart and streaming.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  brandAssetInput,
  deleteBrandAssets,
  deleteBrandAssetsInput,
  getBrandAsset,
  listBrandAssets,
  listBrandAssetsInput,
  deleteBrandAsset,
  renameBrandAsset,
  renameBrandAssetInput,
  searchBrandAssets,
  searchBrandAssetsInput,
} from './assets'
import { startUpload, startUploadInput } from './files'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const listBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(listBrandAssetsInput)
  .handler(async ({ data }) => listBrandAssets(await actor(), data))

export const startUploadFn = createServerFn({ method: 'POST' })
  .validator(startUploadInput)
  .handler(async ({ data }) => startUpload(await actor(), data))

export const deleteBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => deleteBrandAsset(await actor(), data))

export const getBrandAssetFn = createServerFn({ method: 'GET' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => getBrandAsset(await actor(), data))

export const deleteBrandAssetsFn = createServerFn({ method: 'POST' })
  .validator(deleteBrandAssetsInput)
  .handler(async ({ data }) => deleteBrandAssets(await actor(), data))

export const searchBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(searchBrandAssetsInput)
  .handler(async ({ data }) => searchBrandAssets(await actor(), data))

export const renameBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(renameBrandAssetInput)
  .handler(async ({ data }) => renameBrandAsset(await actor(), data))
