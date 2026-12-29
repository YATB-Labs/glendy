import { createServerFn } from '@tanstack/react-start'
import { webActor } from '#/server/session'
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
  restoreStarters,
  restoreStartersInput,
  updateStyle,
  updateStyleInput,
} from './styles'
import {
  addInspirationCarousel,
  addInspirationCarouselInput,
  inspirationCarouselInput,
  removeInspirationCarousel,
  retryInspirationCarousel,
} from './inspiration'
import { carouselStyleLinks, carouselStyleLinksInput, removeMadeCarousel, removeMadeCarouselInput, saveCarouselToStyles, saveCarouselToStylesInput } from './made-carousels'


export const fetchStyles = createServerFn({ method: 'GET' })
  .validator(listStylesInput)
  .handler(async ({ data }) => listStyles(await webActor(), data))

export const fetchStyle = createServerFn({ method: 'GET' })
  .validator(getStyleInput)
  .handler(async ({ data }) => getStyle(await webActor(), data))

export const startStyle = createServerFn({ method: 'POST' })
  .validator(createStyleInput)
  .handler(async ({ data }) => createStyle(await webActor(), data))

export const saveStyle = createServerFn({ method: 'POST' })
  .validator(updateStyleInput)
  .handler(async ({ data }) => updateStyle(await webActor(), data))

export const removeStyle = createServerFn({ method: 'POST' })
  .validator(deleteStyleInput)
  .handler(async ({ data }) => deleteStyle(await webActor(), data))

export const removeImage = createServerFn({ method: 'POST' })
  .validator(removeStyleImageInput)
  .handler(async ({ data }) => removeStyleImage(await webActor(), data))

export const reorderImages = createServerFn({ method: 'POST' })
  .validator(reorderStyleImagesInput)
  .handler(async ({ data }) => reorderStyleImages(await webActor(), data))

export const addCarousel = createServerFn({ method: 'POST' })
  .validator(addInspirationCarouselInput)
  .handler(async ({ data }) => addInspirationCarousel(await webActor(), data))

export const removeCarousel = createServerFn({ method: 'POST' })
  .validator(inspirationCarouselInput)
  .handler(async ({ data }) => removeInspirationCarousel(await webActor(), data))

export const retryCarousel = createServerFn({ method: 'POST' })
  .validator(inspirationCarouselInput)
  .handler(async ({ data }) => retryInspirationCarousel(await webActor(), data))

export const addStarters = createServerFn({ method: 'POST' })
  .validator(restoreStartersInput)
  .handler(async ({ data }) => restoreStarters(await webActor(), data))

export const saveToStyle = createServerFn({ method: 'POST' })
  .validator(saveCarouselToStylesInput)
  .handler(async ({ data }) => saveCarouselToStyles(await webActor(), data))

export const fetchCarouselStyleLinks = createServerFn({ method: 'GET' })
  .validator(carouselStyleLinksInput)
  .handler(async ({ data }) => carouselStyleLinks(await webActor(), data))

export const removeMadeFromStyle = createServerFn({ method: 'POST' })
  .validator(removeMadeCarouselInput)
  .handler(async ({ data }) => removeMadeCarousel(await webActor(), data))
