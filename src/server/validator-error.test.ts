import { expect, it } from 'vitest'
import { z } from 'zod'
import { isValidatorRejection } from './validator-error'

it("recognises a validator's rejection in both forms", () => {
  const { error, ...rest } = z.object({ id: z.string() }).safeParse({})
  expect(rest.success).toBe(false)
  expect(isValidatorRejection(error)).toBe(true)
  // As TanStack Start's execValidator throws a standard schema's issues.
  expect(isValidatorRejection(new Error(JSON.stringify(error!.issues, undefined, 2)))).toBe(true)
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
