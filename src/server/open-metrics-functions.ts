import { createServerFn } from '@tanstack/react-start'
import { getOpenMetrics } from './open-metrics'

export const fetchOpenMetrics = createServerFn({ method: 'GET' }).handler(() => getOpenMetrics())
