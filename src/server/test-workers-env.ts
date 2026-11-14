// Test stand-in for the `cloudflare:workers` module, which only exists inside the Workers runtime.
export const env: Record<string, unknown> = {}
export class WorkflowEntrypoint {}
