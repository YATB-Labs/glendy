# TikTok app review: Content Posting API (Direct Post)

This page lists what the Glendy TikTok app requests and how the composer (New post on the content calendar) meets TikTok's Direct Post UX rules. It also gives the steps for the demo video that the audit needs. TikTok's rules are in the [Content Sharing Guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines), last updated August 4, 2026, which were read for this page.

## Apps

| App | Client key | Use |
| --- | --- | --- |
| Glendy (production) | `awd7nfrsdnpme3qy` | Draft. Submit this one. |
| Glendy Dev (sandbox) | `sbawmmvyeppkq1gpz3` | Infisical `prod` and `dev` hold its key and secret until TikTok approves Glendy, so the demo records on `https://glendy.ai`. Redirect URIs: `https://glendy.ai/api/auth/tiktok/callback` and `https://dev.glendy.ai/api/auth/tiktok/callback`. |

## Products and scopes to request

| Product | Scope | Why Glendy needs it |
| --- | --- | --- |
| Login Kit | `user.info.basic` | Identify the connected account (open_id, union_id, avatar, display name). |
| Login Kit | `user.info.profile` | Username, bio, profile link and verified badge on the creator's profile. |
| Login Kit | `user.info.stats` | Follower, following, likes and video counts for analytics. |
| Display API | `video.list` | Import the creator's public videos and their metrics. |
| Content Posting API (Direct Post) | `video.publish` | Post a video the creator uploads to Glendy directly to their TikTok profile, with the settings they pick. |
| Content Posting API | `video.upload` | Requested with `video.publish`, so the grant covers both Content Posting scopes the app has. Glendy posts with Direct Post and sends no drafts. |

Glendy uploads every video with `FILE_UPLOAD` and never uses `PULL_FROM_URL`, so no URL property has to be verified. Photo posts need `PULL_FROM_URL`, so Glendy doesn't offer them on TikTok: the publish page asks for a video.

`video.publish` is optional at connect. A creator who unticks it on the consent screen still connects. The publish page then shows "Reconnect and allow posting".

## Turning it on

`video.publish` and `video.upload` are requested only while `TIKTOK_PUBLISH_ENABLED` is `"true"`. TikTok refuses the whole authorization when an app asks for a scope it lacks. It is `"true"` in `wrangler.jsonc` and `.dev.vars`, because both point at Glendy Dev, which has the Content Posting API.

1. Reconnect each TikTok account after the scopes change. A connection keeps the scopes it was granted, so older connections show "Reconnect and allow posting".
2. After TikTok approves the Glendy app, set `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` in Infisical `prod` to Glendy's own, run `npm run env:push:prod`, and reconnect the accounts. The code names neither key.
3. Point the flag back at `"false"` only for an app without the Content Posting API.

## How Glendy meets each Direct Post rule

| Guideline | Where in Glendy |
| --- | --- |
| 1a. Show the creator's nickname. | "Posting to TikTok as **{creator_nickname}** (@username)" with the avatar, from `creator_info/query`, at the top of the TikTok settings. |
| 1b. Stop when the creator can't post now. | `spam_risk_too_many_posts`, `spam_risk_user_banned_from_posting` and `reached_active_user_cap` replace the form with "TikTok says this account can't post right now. Try again later." The server checks `creator_info` again when the job is created and again right before upload. |
| 1c. Check the duration against `max_video_post_duration_sec`. | The browser reads the video's duration. The form says "This video is m:ss long. … can post videos up to m:ss" and disables Post. The server refuses `video_too_long` too. |
| 2a. Editable title. | The caption in the TikTok account's tab, which starts as the post's shared caption the creator typed and can be changed for TikTok alone. Glendy never pre-fills it. |
| 2b. Privacy from `privacy_level_options`, no default. | "Who can view this video" lists exactly the options creator_info returned. It starts on a disabled "Choose who can view" placeholder, and Post stays disabled until the creator picks one. |
| 2c. Comment, Duet, Stitch. None on by default; grey out the ones creator_info disables. | Three checkboxes, all unchecked. A setting disabled in TikTok is greyed out with "… is off for this account in TikTok." |
| 3a. Content disclosure, off by default, with "Your brand" and "Branded content". | "Disclose video content" switch, off. When on, it shows both checkboxes. With neither chosen, it shows "You need to indicate if your content promotes yourself, a third party, or both." and Post is disabled. The label line reads "Your video will be labeled as 'Promotional content'" (Your brand) or "… 'Paid partnership'" (Branded content, alone or with Your brand). |
| 3b. Branded content can't be private. | With Branded content checked, "Only me" is disabled with "Branded content visibility cannot be set to private." With "Only me" chosen, Branded content is disabled with the same text. The server refuses the combination. |
| 4. Consent declaration. | "By posting, you agree to TikTok's Music Usage Confirmation." With Branded content checked, it reads "By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation." Both are links to TikTok's pages. |
| 5a. Preview. | The uploaded file shows as a tile at the top of the composer, the video with its first frame and length. |
| 5b. No watermarks; preset text editable. | Glendy sends the creator's file unchanged and pre-fills nothing. |
| 5c. No bytes to TikTok before consent. | The file goes only to Glendy's storage until the creator presses Post ("Post to TikTok", or "Post to N accounts" with others picked). |
| 5d. Say processing takes a few minutes. | After Post, TikTok's row reads "Posted · video. It can take a few minutes to show on your profile." |
| 5e. Poll the publish status. | The `glendy-publish` Workflow polls `/v2/post/publish/status/fetch/` every 10 seconds for up to 15 minutes. The account's row shows each status until "Posted" and "View post ↗". |

FILE_UPLOAD note: the guidelines prefer `PULL_FROM_URL` for files already on a server. Glendy uses `FILE_UPLOAD`, streaming the creator's upload from Glendy's private storage in 10 MB chunks, because `PULL_FROM_URL` needs a verified URL prefix and an unverified one fails with `url_ownership_unverified`. After `glendy.ai` is verified as a URL property, switching is a small change in `src/server/publish/tiktok.ts`.

## Demo video script

Record on `https://glendy.ai`, which uses the Glendy Dev sandbox app until approval, at 1080p, with the browser's address bar visible. Unaudited clients can post only to a **private** account and only as "Only me" (SELF_ONLY). Before recording, add the test account to the sandbox's Target users (Glendy → Sandbox → Glendy Dev → Target users, then Apply changes). Any other account gets `non_sandbox_target` from TikTok at login. Set the test account to private in the TikTok app. Keep the video short: aim for 2 to 3 minutes.

1. **Sign in.** Open `https://glendy.ai`, log in, and show the home page.
2. **Connect TikTok.** Use a fresh test account (see `.claude/skills/verify/features/tiktok.md`, "Start from a clean account"). On `/analytics`, choose "Manage accounts", then "+ Add a TikTok account" (a user still in onboarding uses the Connect step). Show TikTok's consent screen with every permission listed, including the one to post videos, then approve. Show "@handle is connected."
3. **Open the composer.** Choose Content calendar in the sidebar, then "+ New post".
4. **Upload.** Drop a short MP4 under the account's maximum duration. Show the progress bar and the video tile.
5. **Account.** Leave only the TikTok account picked, and type a caption with a hashtag. It becomes the title.
6. **Creator info.** Open the TikTok account's tab and pause on "Posting to TikTok as {nickname}".
7. **Privacy.** Open "Who can view this video". Show that nothing is selected and that "Post to TikTok" is disabled. Show the options, which come from TikTok. Choose "Only me".
8. **Interactions.** Show Comment, Duet and Stitch unchecked. If one is greyed out, hover it. Check "Comment".
9. **Disclosure.**
   1. Turn on "Disclose video content". Show the hint and that Post is disabled.
   2. Check "Your brand" and show "Your video will be labeled as 'Promotional content'".
   3. Hover "Branded content", which is disabled while "Only me" is chosen, and show the tooltip.
   4. Optionally switch privacy to "Friends", check "Branded content", show the "Paid partnership" label and the Branded Content Policy link, and show "Only me" disabled in the dropdown. Then switch back to "Only me" with Branded content unchecked, as the sandbox requires.
   5. Turn disclosure off again.
10. **Consent.** Point at "By posting, you agree to TikTok's Music Usage Confirmation".
11. **Post.** Press "Post to TikTok". Show the row's status moving through the upload and "TikTok is processing the video", and the note that TikTok can take a few minutes.
12. **Result.** Wait for "Posted". Open the TikTok app or profile on screen and show the new private video with the title.
13. **Calendar.** Press "See it in your calendar" and show the post on today.

## Checklist before submitting

- [ ] Content Posting API with Direct Post on, and `video.publish` added, on the Glendy production app.
- [ ] `https://glendy.ai/api/auth/tiktok/callback` registered as a redirect URI, and the Terms and Privacy URLs set.
- [ ] The demo video uploaded, recorded per the script above.
- [ ] The use-case text names who posts: creators and their managers posting their own videos from Glendy. TikTok rejects tools for posting to accounts only you or your team manage, so describe the creator-facing product.
