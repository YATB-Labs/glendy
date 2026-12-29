// The web app's adapter for the brand media library: server functions that resolve the signed-in user and call the
// operations. Uploads and file bytes go through the API routes, which handle multipart and streaming.
import { createServerFn } from '@tanstack/react-start'
import { webActor } from '#/server/session'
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


export const listBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(listBrandAssetsInput)
  .handler(async ({ data }) => listBrandAssets(await webActor(), data))

export const startUploadFn = createServerFn({ method: 'POST' })
  .validator(startUploadInput)
  .handler(async ({ data }) => startUpload(await webActor(), data))

export const deleteBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => deleteBrandAsset(await webActor(), data))

export const getBrandAssetFn = createServerFn({ method: 'GET' })
  .validator(brandAssetInput)
  .handler(async ({ data }) => getBrandAsset(await webActor(), data))

export const deleteBrandAssetsFn = createServerFn({ method: 'POST' })
  .validator(deleteBrandAssetsInput)
  .handler(async ({ data }) => deleteBrandAssets(await webActor(), data))

export const searchBrandAssetsFn = createServerFn({ method: 'GET' })
  .validator(searchBrandAssetsInput)
  .handler(async ({ data }) => searchBrandAssets(await webActor(), data))

export const renameBrandAssetFn = createServerFn({ method: 'POST' })
  .validator(renameBrandAssetInput)
  .handler(async ({ data }) => renameBrandAsset(await webActor(), data))
