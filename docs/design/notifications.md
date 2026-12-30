# Notifications

One place decides who in a team hears about what happens there. A feature says that something happened, and each person
chooses which emails they want, video by video.

An email that someone needs to go on isn't a notification and has no switch: sign-in codes, invites, a link shared with a
guest, and answers to a guest, which have a stop link of their own ([video sharing](video-sharing.md)).

## Types

`NOTIFICATIONS` in `src/lib/notifications.ts` lists them, each with the flag it needs, who it is for, and how long the first
event waits for others.

| Type | For | Waits |
| --- | --- | --- |
| `video_guest_comment`: a guest comments on a video, or replies | everyone in the team | 5 minutes |
| `video_access_request`: someone asks to see a video | owners and admins | no |

Every email starts as on. Each person turns a type off for one subject, such as a video, and its emails about other videos
stay on. A row in `notification_email` is kept only for what someone changed. It goes when they leave the team. Someone who
doesn't have the type's flag gets none of it and has no switch for it.

## From an event to an email

1. The operation puts `recordEvent` in the `db.batch` that makes the thing happen, so that neither is saved without the
   other. The event's id is made from the thing, so a retry adds none.
2. `sendNotifications` runs with the five-minute cron. Once an event is due, it gives all the waiting events of the same type
   about the same subject, such as a video, one `batch_id`, and writes a `notification_delivery` for each receiver. A type
   that doesn't wait is also sent right after its operation, in `waitUntil`.
3. Each delivery is claimed before anything else: its `next_at` becomes the time of the next try. So two runs at once can't
   both send it, and a run that stops halfway is tried again. Null means sent or given up, after 8 tries in about 10 hours. A
   failure holds up nobody else, and new events don't wait for it.
4. PostHog says whether the receiver has the type's flag. No answer isn't a no: it is a failed try.
5. Last, it reads whether the receiver is still one (in the team, with the role, a confirmed address and the email on), and the
   type's `tell` reads what is there now and writes the message. What was deleted or answered since isn't in it, and when
   nothing is left nobody hears anything.
6. Events and deliveries go after a week.

If the Worker stops after a send and before it is noted, that email goes out twice. The other order would lose it.

What people typed is shown as their words: no link is made of a web address in it, and the subject is one line.

## A new type

1. Its entry in `NOTIFICATIONS`, and its row in `notification_type` with a migration.
2. Its switch, where people see the thing it is about, and its label in `src/i18n/locales/en`.
3. `recordEvent` in the operation.
4. Its `tell`, in the feature's own folder and listed in `src/server/notifications/tell.ts`.

## Operations

In `src/server/notifications/settings.ts`, for any member of the team, about their own settings for one video.

| Operation | MCP tool |
| --- | --- |
| `getNotificationSettings`: the types that the person hears about the video, and whether each is on | `get_notification_settings` |
| `setNotificationEmail` | `set_notification_email` |

For videos the switches are in the Share window (`EmailMe` in `src/components/video-share.tsx`), and every email has a link that opens
it. There is no page with the emails of all videos.

The MCP tools use no MCP calls, and MCP analytics record only their outcome.
