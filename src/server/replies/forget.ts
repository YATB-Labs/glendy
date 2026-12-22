// What disconnecting an account does to its comment auto-replies (docs/design/auto-replies.md, "Retention"): its
// activity, with every comment text and username, is deleted, and its rules pause, which also lets another brand
// answer the account. Own module, so the disconnect operation can call it without the rest of replies.
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { replyAnswered, replyEvent, replyRule } from '#/server/db/schema'

export async function forgetConnectionReplies(connectionId: string) {
  await db.batch([
    db.delete(replyEvent).where(eq(replyEvent.connectionId, connectionId)),
    db.delete(replyAnswered).where(eq(replyAnswered.connectionId, connectionId)),
    db.update(replyRule).set({ status: 'paused' }).where(eq(replyRule.connectionId, connectionId)),
  ])
}
