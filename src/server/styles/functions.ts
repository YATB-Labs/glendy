// The web app's adapter for Styles: server functions that resolve the signed-in user and call the operations.
// Image bytes go through the route in src/routes/api/styles/. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  createStyle,
  createStyleInput,
  deleteStyle,
  deleteStyleInput,
  getStyle,
  getStyleInput,
  listStyles,
  listStylesInput,
  removeStyleImage,
  removeStyleImageInput,
  reorderStyleImages,
  reorderStyleImagesInput,
  updateStyle,
  updateStyleInput,
} from './styles'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchStyles = createServerFn({ method: 'GET' })
  .validator(listStylesInput)
  .handler(async ({ data }) => listStyles(await actor(), data))

export const fetchStyle = createServerFn({ method: 'GET' })
  .validator(getStyleInput)
  .handler(async ({ data }) => getStyle(await actor(), data))

export const startStyle = createServerFn({ method: 'POST' })
  .validator(createStyleInput)
  .handler(async ({ data }) => createStyle(await actor(), data))

export const saveStyle = createServerFn({ method: 'POST' })
  .validator(updateStyleInput)
  .handler(async ({ data }) => updateStyle(await actor(), data))

export const removeStyle = createServerFn({ method: 'POST' })
  .validator(deleteStyleInput)
  .handler(async ({ data }) => deleteStyle(await actor(), data))

export const removeImage = createServerFn({ method: 'POST' })
  .validator(removeStyleImageInput)
  .handler(async ({ data }) => removeStyleImage(await actor(), data))

export const reorderImages = createServerFn({ method: 'POST' })
  .validator(reorderStyleImagesInput)
  .handler(async ({ data }) => reorderStyleImages(await actor(), data))
