import type { PostError } from '#/lib/carousel'

/** A failure with a known cause. The PROCESS Workflow ends the post's processing with `code` instead of retrying. */
export class ProcessFailure extends Error {
  constructor(
    readonly code: PostError,
    readonly detail: string | null = null,
  ) {
    super(code)
  }
}
