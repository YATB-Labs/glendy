import { z } from 'zod'

// Cursors are `${postedAt or createdAt ms}:${id}`: newest first, ties broken by id.
export const cursor = z.string().regex(/^\d+:.+$/)
export const decode = (c: string) => {
  const at = c.indexOf(':')
  return { at: new Date(Number(c.slice(0, at))), id: c.slice(at + 1) }
}
export const cursorOf = (at: Date, id: string) => `${at.getTime()}:${id}`
