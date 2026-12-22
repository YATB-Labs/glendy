import { expect, it } from 'vitest'
import { z } from 'zod'
import { isValidatorRejection } from './validator-error'

it("recognises a validator's rejection, and not a handler's own failed parse", () => {
  const { error } = z.object({ id: z.string() }).safeParse({})
  // As TanStack Start's execValidator throws it.
  expect(isValidatorRejection(new Error(JSON.stringify(error!.issues, undefined, 2)))).toBe(true)
  expect(isValidatorRejection(error)).toBe(false)
})

it.each([
  '[object Object] is not a function',
  '[]',
  '[1, 2]',
  '[{"message":"no path"}]',
  '{"message":"x","path":[]}',
  'Cannot read properties of undefined',
])('still reports a crash that says %s', (message) => {
  expect(isValidatorRejection(new Error(message))).toBe(false)
})
