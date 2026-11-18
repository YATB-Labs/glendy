import { readFileSync } from 'node:fs'
import { z } from 'zod'

export const YK_LABS_ACCOUNT_ID = '32967fffa44c1d38bc86ab6e4e419edb'
export const YATB_ACCOUNT_ID = '2a59d9e0842dc0b3d920f591fe82702c'
export const PRODUCTION_CONFIG = 'wrangler.jsonc'
export const YK_LABS_CONFIG = 'scripts/wrangler.yk-labs-data.json'
export const YATB_CONFIG = '.wrangler-yatb.jsonc'
export const WORKER = 'glendy'

const configSchema = z.looseObject({
  name: z.literal(WORKER),
  account_id: z.string(),
  d1_databases: z.array(z.looseObject({ binding: z.string(), database_id: z.uuid(), database_name: z.string() })),
  r2_buckets: z.array(z.looseObject({ binding: z.string(), bucket_name: z.string() })),
  secrets: z.object({ required: z.array(z.string()).optional() }).optional(),
  vars: z.record(z.string(), z.string()).optional(),
})

export function readWranglerConfig(path: string, accountId: string) {
  // shortcut: no trailing-comma support, add it if the Wrangler config gains one.
  const json = readFileSync(path, 'utf8').replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, str) => str ?? '')
  const config = configSchema.safeParse(JSON.parse(json))
  if (!config.success || config.data.account_id !== accountId) {
    throw new Error(`Expected ${path} to configure Worker "${WORKER}" in account ${accountId}.`)
  }
  return config.data
}
