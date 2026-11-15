import type { ConversionError } from '#/lib/carousel'

/** A failure with a known cause. The Workflow ends the conversion with `code` instead of retrying. */
export class ConversionFailure extends Error {
  constructor(
    readonly code: ConversionError,
    readonly detail: string | null = null,
  ) {
    super(code)
  }
}
