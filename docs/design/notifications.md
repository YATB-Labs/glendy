# Notifications

One place decides who in a team hears about what happens there. A feature says that something happened, each person chooses
which emails they want, and owners and admins choose what is posted to the team's webhooks, such as a Slack channel.

An email that someone needs to go on isn't a notification and has no switch: sign-in codes, invites, a link shared with a
guest, and answers to a guest, which have a stop link of their own ([video sharing](video-sharing.md)).

## Types

`NOTIFICATIONS` in `src/lib/notifications.ts` lists them, each with the flag it needs, who it is for, and how long the first
event waits for others.

| Type | For | Waits |
| --- | --- | --- |
| `video_guest_comment`: a guest comments on a video, or replies | everyone in the team | 5 minutes |
| `video_access_request`: someone asks to see a video | owners and admins | no |

Every email starts as on. A row in `notification_email` is kept only for what someone changed, for one team and one type. It
goes when they leave the team. Someone who doesn't have the type's flag gets none of it and has no switch for it.

## From an event to a message

1. The operation puts `recordEvent` in the `db.batch` that makes the thing happen, so that neither is saved without the
   other. The event's id is made from the thing, so a retry adds none.
2. `sendNotifications` runs with the five-minute cron. Once an event is due, it gives all the waiting events of the same type
   about the same subject, such as a video, one `batch_id`, and writes a `notification_delivery` for each receiver: a
   person or a webhook. A type that doesn't wait is also sent right after its operation, in `waitUntil`.
3. Each delivery is claimed before anything else: its `next_at` becomes the time of the next try. So two runs at once can't
   both send it, and a run that stops halfway is tried again. Null means sent or given up, after 8 tries in about 10 hours. A
   failure holds up nobody else, and new events don't wait for it.
4. PostHog says whether a person has the type's flag. No answer isn't a no: it is a failed try. A webhook isn't asked about,
   because something happened in the feature.
5. Last, it reads whether the receiver is still one (in the team, with the role, a confirmed address and the email on, or a
   webhook with the type on), and the
   type's `tell` reads what is there now and writes the message. What was deleted or answered since isn't in it, and when
   nothing is left nobody hears anything.
6. Events and deliveries go after a week.

If the Worker stops after a send and before it is noted, that message goes out twice. The other order would lose it.

What people typed is shown as their words: no link is made of a web address in it, and the subject is one line.

## Webhooks

`src/server/notifications/webhook.ts` posts to them, and `webhooks.ts` has the operations. A team has up to 10.

- The host of the address picks the format: `hooks.slack.com` gets Slack blocks, `discord.com` a Discord message, and any
  other address this JSON: `id`, `type`, `createdAt`, `team`, `title`, `text` and `url`. `id` stays the same when a message is
  tried again, so a receiver can drop a second one. The first message has the type `webhook_connected`.
- Whoever has the address can post there, so it is a secret. It is sealed with `TOKEN_ENCRYPTION_KEY`, bound to its row, and
  never returned or logged. `site` is all that is shown: the last two parts of its host, because at some services the rest of
  the host is the secret.
- Only public https addresses that aren't this deployment are allowed, checked when it is saved and before each message. No
  redirect is followed, and an answer must come within 5 seconds.
- A webhook is saved only once a first message arrived. Its id is made from the team and the address, so the same address
  again finds the first one.
- No more than 4 are posted to at once. A Worker has 6 connections, and webhooks that never answer would keep all of them.
- No answer, 408, 425, 429 and 5xx are tried again like an email. Any other refusal isn't. `failed_at` says that the last
  message didn't arrive.
- What strangers typed can't make a link, a mention or formatting in Slack or Discord. Someone who has
  no name and goes by their email address is “Someone”, because more people read a channel than may see it in the app.
- A new webhook gets every type that the whole team hears about. One for owners and admins only, such as access requests, and
  a type added later start as off.

## A new type

1. Its entry in `NOTIFICATIONS`, and its row in `notification_type` with a migration.
2. Its label in `src/i18n/locales/en/notifications.ts`, and in `LABEL` in `src/routes/_app/notifications.tsx`.
3. `recordEvent` in the operation.
4. Its `tell`, in the feature's own folder and listed in `src/server/notifications/tell.ts`.

## Operations

The first two are in `src/server/notifications/settings.ts`, for any member of the team, about their own emails. The rest are
in `webhooks.ts`, for owners and admins.

| Operation | MCP tool |
| --- | --- |
| `getNotificationSettings`: the types that the person hears about, whether each is on, and the webhooks for owners and admins | `get_notification_settings` |
| `setNotificationEmail` | `set_notification_email` |
| `createNotificationWebhook` | `create_notification_webhook` |
| `setNotificationWebhook`: one type, on or off | `set_notification_webhook` |
| `deleteNotificationWebhook` | `delete_notification_webhook` |

The web app has them at `/notifications`, with the webhooks for owners and admins, from the account menu and from every email. `?brand=` picks the team and makes it the one
the app shows. Someone with nothing to choose has no menu entry, and the page isn't found.

The MCP tools use no MCP calls, and MCP analytics record only their outcome.
