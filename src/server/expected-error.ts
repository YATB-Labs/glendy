// A failure the app already accounts for (a quota, a refusal by a platform or a model, a missing resource, signed out).
// Where one wraps a fault of ours, such as a refused token, capture that fault before throwing it.
// Error Tracking never gets one. No imports, so posthog.ts stays light.
export class ExpectedError extends Error {}
