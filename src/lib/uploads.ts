/** Where a brand's upload is served, to its signed-in owner. `small` serves its small copy once there is one. */
export const uploadPath = (brandId: string, uploadId: string, small = false) => `/api/brands/${brandId}/assets/${uploadId}/file${small ? '?size=small' : ''}`

/** Where one image of a video's storyboard is served. */
export const storyboardPath = (brandId: string, uploadId: string, sheet: number) => `${uploadPath(brandId, uploadId)}?sheet=${sheet}`

/** Where the parts of a new upload go. */
export const uploadPartsPath = (uploadId: string) => `/api/uploads/${uploadId}`
