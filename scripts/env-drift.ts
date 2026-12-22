// Pure drift comparison for `npm run env:check`. Compares key names only, never values.

export const SOURCES = ['example', 'dev', 'prod', 'worker', 'required'] as const
export type Source = (typeof SOURCES)[number]

export const SOURCE_LABELS: Record<Source, string> = {
  example: '.dev.vars.example',
  dev: 'Infisical dev',
  prod: 'Infisical prod',
  worker: 'Worker secrets (wrangler secret list)',
  required: 'wrangler.jsonc secrets.required',
}

// Keys stored in Infisical that may be absent from the Worker and from `secrets.required`: ones no code
// reads yet, and ones the code treats as optional (vite.config.ts declares those for local dev only).
// A required name with no Worker secret fails `wrangler deploy`, and push skips empty prod values.
// Remove a key from this list when you add it to `secrets.required`.
export const NOT_YET_REQUIRED = new Set<string>(['META_WEBHOOK_VERIFY_TOKEN', 'SLACK_BOT_TOKEN', 'SLACK_ALERTS_CHANNEL_ID', 'STRIPE_CALL_PLAN_PRICE_ID'])

export interface SourceDrift {
  source: Source
  missing: string[]
  extra: string[]
}

export interface Drift {
  sources: SourceDrift[]
  /** Required keys with an empty value in Infisical prod. Push skips them, so the Worker keeps a value Infisical doesn't hold. */
  emptyRequiredInProd: string[]
  clean: boolean
}

/**
 * The reference set is Infisical (dev and prod), the source of truth. When both are skipped, it is
 * the union of the sources that were read. A source left out of `names` was skipped or unavailable.
 */
export function findDrift(names: Partial<Record<Source, Set<string>>>, emptyInProd: Set<string>): Drift {
  const read = SOURCES.filter((s) => names[s])
  const truthSources = read.some((s) => s === 'dev' || s === 'prod') ? read.filter((s) => s === 'dev' || s === 'prod') : read
  const truth = new Set(truthSources.flatMap((s) => [...names[s]!]))

  const sources = read.map((source) => {
    const have = names[source]!
    const mayLack = source === 'worker' || source === 'required' ? NOT_YET_REQUIRED : new Set<string>()
    return {
      source,
      missing: [...truth].filter((k) => !have.has(k) && !mayLack.has(k)).sort(),
      extra: [...have].filter((k) => !truth.has(k)).sort(),
    }
  })

  const required = names.required ?? new Set<string>()
  const emptyRequiredInProd = names.prod ? [...emptyInProd].filter((k) => required.has(k)).sort() : []
  const clean = sources.every((s) => !s.missing.length && !s.extra.length) && !emptyRequiredInProd.length
  return { sources, emptyRequiredInProd, clean }
}
