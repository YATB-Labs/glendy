// Test stand-in for the `cloudflare:workers` module, which only exists inside the Workers runtime.
export const env: Record<string, unknown> = {}
export class WorkflowEntrypoint {}
export class DurableObject {}
const waiting: Promise<unknown>[] = []
export function waitUntil(promise: Promise<unknown>) {
  waiting.push(promise)
}
/** What the code under test left running with `waitUntil`, for a test that checks what came of it. */
export const settled = () => Promise.allSettled(waiting.splice(0))
