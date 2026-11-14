import { env } from 'cloudflare:workers'
import { drizzle } from 'drizzle-orm/d1'
import * as tables from './schema'

// connection_token is left out so db.query can't reach sealed tokens; only social/tokens.ts reads them.
const { connectionToken, ...schema } = tables

export const db = drizzle(env.DB, { schema })
