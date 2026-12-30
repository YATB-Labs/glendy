// How a feature says that something happened. What is told, to whom and when is in ./send.ts.
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { NOTIFICATIONS, type NotificationType } from '#/lib/notifications'
import { db } from '#/server/db/client'
import { brand, notificationEvent } from '#/server/db/schema'

/**
 * The statement that records an event, for the `db.batch` that makes it happen, so that neither is saved without the other.
 * `key` is the same for each try of the same thing, and `when` is true only if it did happen.
 */
export const recordEvent = (type: NotificationType, event: { brandId: string; subjectId: string; itemId: string; key: string }, when: SQL) =>
  db
    .insert(notificationEvent)
    .select(
      db
        .select({
          id: sql<string>`${`${type}:${event.key}`}`.as('id'),
          brandId: brand.id,
          type: sql<NotificationType>`${type}`.as('type'),
          subjectId: sql<string>`${event.subjectId}`.as('subject_id'),
          itemId: sql<string>`${event.itemId}`.as('item_id'),
          batchId: sql<string | null>`NULL`.as('batch_id'),
          dueAt: sql<Date>`${Date.now() + NOTIFICATIONS[type].waitMs}`.as('due_at'),
          createdAt: sql<Date>`${Date.now()}`.as('created_at'),
        })
        .from(brand)
        .where(and(eq(brand.id, event.brandId), when)),
    )
    .onConflictDoNothing()
