// Whether a connection can answer comments, as SQL for the reads that decide it (the webhook's match and each send).
import { sql } from 'drizzle-orm'
import { socialConnection } from '#/server/db/schema'
import { featureChosen, neededScopes } from '#/server/social/features'

/** SQL: the connection can answer comments: active, with both reply permissions (and what identifies the account), and
 *  its user picked replies. */
export const repliesGranted = () =>
  sql`(${sql.join(
    [
      sql`${socialConnection.status} = 'active'`,
      ...neededScopes('instagram', ['replies']).map((s) => sql`instr(' ' || ${socialConnection.scopes} || ' ', ${` ${s} `}) > 0`),
      featureChosen('replies'),
    ],
    sql` AND `,
  )})`
