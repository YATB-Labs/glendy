import { createServerFn } from '@tanstack/react-start'
import { listReleases, listReleasesInput } from './changelog'

export const fetchReleases = createServerFn({ method: 'GET' })
  .validator(listReleasesInput)
  .handler(({ data }) => listReleases(data))
