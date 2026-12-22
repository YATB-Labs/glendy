import type { PostError } from '#/lib/carousel'
import { ExpectedError } from '#/server/expected-error'

/** A failure with a known cause. The PROCESS Workflow ends the post's processing with `code` instead of retrying. */
export class ProcessFailure extends ExpectedError {
  constructor(
    readonly code: PostError,
    readonly detail: string | null = null,
  ) {
    super(code)
  }
}
