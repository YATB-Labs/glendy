# Meta app review: Instagram and Facebook Page publishing, and comment auto-replies

This page lists the permissions the Glendy Meta app requests and how the composer (New post on the content calendar) uses the two publishing permissions. It also gives the screencast steps for each permission. [Comment auto-replies](#comment-auto-replies) are a separate review, with their own configurations, webhook and checklist. Glendy (the product at glendy.ai) uses its own Meta app; a self-hosted deployment creates its own, with the same setup.

## How Glendy connects

Both cards use Facebook Login for Business (the Instagram API with Facebook Login). Each card has its own login configuration, and the configuration sets the permissions, not Glendy's code (`src/server/social/meta.ts`).

| Configuration | Variable with its `config_id` | Permissions |
| --- | --- | --- |
| Instagram | `META_INSTAGRAM_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` |
| Facebook Pages | `META_PAGES_CONFIG_ID` | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` |

### Login configurations

The connect picker (`docs/design/connected-accounts.md`) lets the person add publish posts and manage comments to view
posts, which every Instagram selection includes (a reply rule picks one of the account's posts). Meta ignores a scope
parameter, so each of the four Instagram selections has its own configuration (`metaConfigId` in
`src/server/social/meta.ts`), named in the dashboard after what it asks for. `instagram_basic` is in every one, so glendy can tell
which account it is. A selection whose variable is empty can't be asked for: the picker turns it off, and glendy never
asks for a broader configuration instead. glendy records only the permissions it asked for and the token really carries
(`debug_token`, falling back to `/me/permissions`).

| Selection | Dashboard name | Variable | Permissions | Notes |
| --- | --- | --- | --- | --- |
| View | IG View | `META_INSTAGRAM_VIEW_CONFIG_ID` | `instagram_basic`, `instagram_manage_insights` | |
| View + Publish | IG View Publish | `META_INSTAGRAM_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` | Never add comment or message permissions to it. |
| View + Manage comments | IG View Comments | `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_manage_insights`, `instagram_manage_comments`, `instagram_manage_messages` | Offered to accounts enabled by `comment-auto-reply` |
| View + Publish + Manage comments | IG View Publish Comments | `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `instagram_manage_comments`, `instagram_manage_messages` | Flag on only |
| Facebook Pages | FB Pages View Publish | `META_PAGES_CONFIG_ID` | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` | No picker for Pages yet. |

All of them: login variation General, a system-user access token that never expires, and (Instagram) the Instagram
accounts asset. The comment and message permissions are "Ready for testing" in the Instagram use case, so until App
Review approves them only people with a role on the app can grant them.

Not yet proven live: that `debug_token` (with the app token) and `/me/permissions` both report a Business Integration
System User token's permissions, and that a person can turn a permission off on a configuration's consent screen.

Every configuration returns a system user token that never expires. Instagram calls go to `graph.facebook.com` with the Instagram account id. Page calls use the Page's own token, which the system user token hands out (`GET /{page-id}?fields=access_token`).

Publishing added no permission and no configuration change. Both publishing permissions were already in the configurations.

## Permissions to request in App Review

| Permission | Access | Used for | Screencast |
| --- | --- | --- | --- |
| `instagram_basic` | Advanced | Read the connected account's profile and media list. | [A](#screencast-a-instagram_basic-and-instagram_content_publish) |
| `instagram_content_publish` | Advanced | Publish a photo to the feed, a carousel, or a video as a Reel, from the composer. | [A](#screencast-a-instagram_basic-and-instagram_content_publish) |
| `instagram_manage_insights` | Advanced | Post and account insights on the analytics page. | Analytics thread |
| `pages_show_list` | Advanced | List the Pages the creator shares at login. | [B](#screencast-b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `pages_read_engagement` | Advanced | Read the Page's posts and engagement for analytics, and read a published post or video back after publishing. It is also a dependency of `instagram_content_publish`. | [B](#screencast-b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `pages_manage_posts` | Advanced | Publish a photo, several photos or a video to the Page from the composer. | [B](#screencast-b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `business_management` | Advanced | Facebook Login for Business shares assets through a business portfolio. | [B](#screencast-b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |

Advanced Access needs Business Verification for the business that owns the app.

This review covers analytics and posting only, so the two existing configurations request nothing else: `read_insights`, `instagram_manage_messages`, `instagram_manage_comments`, `ads_management` and `ads_read` were removed from them. `FEATURE_SCOPES` in `src/server/social/features.ts` maps each picker choice to the same permissions. Comment auto-replies are a separate review, on their own configurations: see [Comment auto-replies](#comment-auto-replies).

- Meta's permission reference lists `pages_show_list` and `pages_read_engagement` as dependencies of `instagram_content_publish`. The Pages configuration requests both, so the app as a whole asks for them. If a live Instagram post fails with a permission error (Graph code 10 or 200), add both to the Instagram configuration too.

`publish_video` is not requested. The Reels Publishing guide asks only for `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`.

## What Glendy sends

| Post | Calls (Graph v27.0) | How Glendy finishes it |
| --- | --- | --- |
| Instagram photo | `POST /{ig-id}/media` with `image_url` and `caption` | Polls `GET /{container}?fields=status_code` until `FINISHED`. Then `POST /{ig-id}/media_publish` once, and `GET /{media}?fields=permalink`. |
| Instagram Reel | `POST /{ig-id}/media` with `media_type=REELS`, `video_url`, `share_to_feed=true` and `caption` | Same as the photo. Status `ERROR` or `EXPIRED` fails the job with the subcode. |
| Instagram carousel (2 to 20 photos or videos) | One `POST /{ig-id}/media` per file with `is_carousel_item=true` and `image_url`, or `media_type=VIDEO` and `video_url`. Then one `POST /{ig-id}/media` with `media_type=CAROUSEL`, `children` (the container ids, comma separated, in order) and `caption`. | Polls each child, then the carousel container, until `FINISHED`. Then publishes like the photo. A child that ends `ERROR` or `EXPIRED` fails the job before the carousel container exists. A carousel counts as one post against the 100 a day. |
| Page photo | `POST /{page-id}/photos` with `url`, `caption` and `published=true` | Done when Graph returns `post_id`. Links to `https://www.facebook.com/{post_id}`. |
| Page multi-photo post (2 to 20 photos) | One `POST /{page-id}/photos` per photo with `url` and `published=false`. Then one `POST /{page-id}/feed` with `message` and `attached_media[n]={"media_fbid":"<photo id>"}`, in order. | Done when the feed post returns its `id`. Links to `https://www.facebook.com/{id}`. A refused upload fails the job before the feed post. Facebook deletes unpublished photos that no post attaches after about 24 hours, so a retried upload leaves nothing behind. Meta states no limit on attached photos; Glendy takes 20, like an Instagram carousel. A post of more than one file takes no video. |
| Page Reel (one video) | `POST /{page-id}/video_reels` with `upload_phase=start`, then `POST` the returned `upload_url` (rupload.facebook.com) with headers `Authorization: OAuth <page token>` and `file_url`, then `POST /{page-id}/video_reels` with `upload_phase=finish`, `video_id`, `video_state=PUBLISHED` and `description` | Polls `GET /{video}?fields=status` until the publishing phase completes; a phase error fails the job with Meta's message. Then reads `permalink_url`. A Reel runs 3 to 90 seconds; Meta allows 30 API-published Reels per Page per 24 hours. [Reels Publishing](https://developers.facebook.com/documentation/video-api/guides/reels-publishing) |

Meta fetches every file from a signed Glendy URL that works for one hour (`/api/media/{id}/file`). The bucket stays private. The browser redraws every photo as a JPEG at most 1080 px wide, because Instagram takes only JPEG. Before a job starts, Glendy refuses an Instagram photo (or a carousel with one) outside 4:5 to 1.91:1, and a Reel under 3 seconds, over 15 minutes or over 300 MB. It refuses a Facebook Reel under 3 or over 90 seconds.

A post that Meta may have accepted, but that Glendy couldn't confirm, ends `unconfirmed`, never retried. Examples are a network error on `media_publish` and a video that is still processing after 15 minutes.

## Before recording

1. Use an account with a role on the Glendy app. For Instagram, also add the account as an Instagram Tester and accept the invite (instagram.com, then Settings, then Apps and websites, then Tester Invites). See `.claude/skills/verify/features/meta.md`.
2. Record on production, `https://glendy.ai`. Check that `https://glendy.ai/api/auth/instagram/callback` and `https://glendy.ai/api/auth/facebook/callback` are in the app's Valid OAuth Redirect URIs.
3. Prepare a JPEG or PNG photo between 4:5 and 1.91:1, and an MP4 between 3 seconds and 15 minutes.
4. Start from a clean account, so the screencast shows the full login. Disconnect it under "Manage accounts" on `/accounts` first if it was connected before.
5. Record at 1080p with the address bar visible. Meta reviewers watch without sound, so add captions or on-screen notes that name each permission as it is used.

## Screencast A: instagram_basic and instagram_content_publish

Meta's requirement for `instagram_content_publish` is to "demonstrate the complete Facebook login process", show the user granting the permission, and "demonstrate creating a new photo post and publish the post to the business user's Instagram feed".

1. **Sign in.** Open `https://glendy.ai`, log in and open "Manage accounts" on `/accounts` (a user who hasn't finished onboarding sees the Connect step at `/onboarding/connect` instead).
2. **Log in to Meta.** Choose "+ Add an Instagram account". Show Meta's dialog: the Facebook login, the business portfolio that owns the account, the Instagram account selected, and the permission list, including content publishing. Continue.
3. **Show the account.** Back in Glendy, show "@handle is connected." with the follower count, which comes from `instagram_basic`.
4. **Open Publish.** Choose Publish in the sidebar and select the Instagram account. Point at "Posting to Instagram as @handle".
5. **Photo.** Choose the photo. Show the preview and "This photo posts to your feed." Type a caption.
6. **Publish.** Press "Post to Instagram". Show the status moving from "Sending to the platform" to "The platform is processing it" to "Posted".
7. **Show it on Instagram.** Press "View the post". The Instagram post opens with the photo and the caption. Show it on the account's profile too.
8. **Reel (optional, recommended).** Choose the MP4, show "This video posts as a Reel and shows in your feed.", post it, and open it the same way.

## Screencast B: pages_show_list, pages_read_engagement and pages_manage_posts

1. **Log in to Meta.** In "Manage accounts" on `/accounts` (or the Connect step), choose "+ Add a Facebook Page". Show the Facebook login, the business portfolio (`business_management`), and the list of Pages with one selected (`pages_show_list`). Show the permission list and continue.
2. **Show the Page.** Show "{Page name} is connected." with its follower count.
3. **Read engagement.** On `/accounts`, show the Page's imported posts and their share counts. Reaction and comment totals need `pages_read_user_content`, which Glendy doesn't request. The published post read back with its link in step 6 also uses `pages_read_engagement`.
4. **Open Publish.** Choose Publish in the sidebar and select the Page. Point at "Posting to the Facebook Page {name}".
5. **Photo post.** Choose the photo, type a caption and press "Post to Facebook". Wait for "Posted".
6. **Show it on Facebook.** Press "View the post" and show the post on the Page with the photo and caption.
7. **Video post.** Choose the MP4 and post it. Show "The platform is processing it", then "Posted". Open the video on the Page.

## Checklist before submitting

- [ ] Business Verification complete for the business that owns the app.
- [ ] `https://glendy.ai/api/auth/instagram/callback` and `https://glendy.ai/api/auth/facebook/callback` in the Valid OAuth Redirect URIs.
- [ ] Privacy Policy URL, Terms URL, a data deletion URL or callback, an app icon and a category set on the app.
- [ ] One live post of each kind (Instagram photo, Instagram Reel, Page photo, Page Reel) on the dev tunnel (done) and again on production. This confirms the system user token can publish and settles the `publish_video` and dependency questions above.
- [ ] Screencasts A and B recorded, plus the analytics thread's screencast for `instagram_manage_insights` and `pages_read_engagement`.
- [ ] Test credentials in the submission: a Glendy login and a Facebook test user, or an account with a role on the app, that can reach a Page and an Instagram professional account.

## Comment auto-replies

A creator writes a rule on `/replies`: when someone comments a keyword (or anything) on their Instagram post, glendy
posts one of their replies under the comment, sends that person one private message with an optional link, or both.
"Ask first" sends a message with a button, and the link once the person taps it. How it works:
[docs/design/auto-replies.md](../design/auto-replies.md). The PostHog flag `comment-auto-reply` limits production access
to the Meta App Review account.

Done in the Meta App Dashboard: `instagram_manage_comments` and `instagram_manage_messages` added to the Instagram use
case ("Ready for testing"), and the two comment configurations created (IG View Comments, IG View Publish Comments in
[Login configurations](#login-configurations)), with their ids in the deployment's environment (`.env.example`; they are `vars`, not secrets).
Both comment configurations keep Assets Instagram-only so they stay `Instagram Login Compatible`, and request only the
Instagram scopes (no `pages_manage_metadata` needed under Unified Login).
Never add a comment or message permission to `META_INSTAGRAM_CONFIG_ID`.

### Review history

| Submitted | Permission | Result |
| --- | --- | --- |
| December 7, 2026 | `instagram_manage_messages` | Approved December 23, 2026 |
| December 7, 2026 | `instagram_manage_comments` | Rejected December 23, 2026: "Screencast Not Aligned with Use Case Details", Developer Policy 1.6 |

Meta allowed the use case and rejected the screencast. It asked for a new one that shows:

1. The complete Meta login flow.
2. A user granting the app the permission.
3. The end-to-end experience of the use case.
4. English as the app's language, with captions and tooltips that explain the buttons.
5. If the app is server-to-server or uses a system user token, a statement of that in the submission.

The reviewer added: "We need to see a complete comment moderation loop. Please re-record: add a comment from your app,
edit that comment, and delete it, then open the native client to confirm the final state on that post."

Screencast C showed only a rule's automatic reply, without captions, and glendy had no way to edit or delete a reply.
Activity now has Reply, Edit and Delete ([Changing a reply](../design/auto-replies.md#changing-a-reply)), and
[Screencast D](#screencast-d-instagram_manage_comments) shows the loop.

### Webhook

| Setting | Value |
| --- | --- |
| Product | Webhooks, object `Instagram` (the app's Instagram webhook, not Page) |
| Callback URL | `https://glendy.ai/api/webhooks/instagram` |
| Verify token | The value of the secret `META_WEBHOOK_VERIFY_TOKEN` |
| Fields | `comments`, `messages`, `messaging_postbacks` |
| Signature | `x-hub-signature-256`, HMAC-SHA256 of the raw body with `META_APP_SECRET` |

glendy also subscribes each account itself when replies are allowed: `POST /{ig-id}/subscribed_apps` with
`subscribed_fields=comments,messages,messaging_postbacks` and the connection's own token.
Plain messages are ignored and never stored.

### Variables and secrets (names only)

| Name | Kind | Purpose |
| --- | --- | --- |
| `COMMENT_AUTO_REPLY_ENABLED` | var | `"true"` enables the feature for local development and tests |
| `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID`, `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | var | The two comment configurations above |
| `META_WEBHOOK_VERIFY_TOKEN` | secret, optional | The webhook's verify token. Not in `secrets.required`, so deploys never wait for it; while it is unset the webhook's verification answers 403. **Add it to Infisical `dev` and `prod` and run `npm run env:push:prod` before the webhook is pointed at production or `COMMENT_AUTO_REPLY_ENABLED` is turned on**. It never blocks a merge |
| `META_APP_SECRET` | secret, existing | Verifies each delivery's signature |
| `BETTER_AUTH_SECRET` | secret, existing | Signs Ask first's button payload (HMAC over the account and the event) |

Bindings: Workflow `REPLY` (`glendy-reply`) and the five-minute Cron Trigger, both in `wrangler.jsonc`.

### Permissions to request

| Permission | Access | Used for |
| --- | --- | --- |
| `instagram_manage_comments` | Advanced | Receive the `comments` webhook for the creator's posts and post the creator's reply under a comment (`POST /{comment-id}/replies`), read that reply to edit it (`GET /{comment-id}?fields=text`) and delete it (`DELETE /{comment-id}`). |
| `instagram_manage_messages` | Advanced | Send one private reply to the comment's author (`POST /{ig-id}/messages` with `recipient={"comment_id": …}`), receive the button tap (`messaging_postbacks`), and send the link in the conversation the tap opened (`recipient={"id": …}`). |

`instagram_basic` is already requested. Both permissions need Business Verification, which publishing needs too.

### Use-case text for the submission

**`instagram_manage_comments`.** glendy is a content assistant for creators. A creator who asks followers to comment a
keyword (for example "recipe") writes an auto-reply rule in glendy: one post, all posts or the next post, some keywords or any
comment, and one or more short replies. When a follower comments that keyword, Instagram sends glendy the comment through the comments webhook, and
glendy posts one of the creator's replies under it. In Activity, the creator sees each matched comment and manages the
reply under it: write one, edit it, or delete it. glendy reads only comments on the connected account's own posts,
never answers replies, and never its own replies. Comment text and usernames are shown to the creator in an activity
list and deleted after 30 days, or at once when the account is disconnected.

**`instagram_manage_messages`.** The same rule can send the follower one private reply to their comment, with the link
they asked for, using Instagram's private replies (one per comment, within 7 days). The creator can instead choose
"Ask first": the private reply carries a button, and only when the follower taps it does glendy send the link, within
24 hours of the tap. glendy never sends messages the creator didn't write, never messages anyone who didn't comment,
and never reads or stores other messages in the inbox.

### Screencast C: instagram_manage_comments and instagram_manage_messages

Record on production as the account targeted by `comment-auto-reply`. Record at 1080p with the address bar visible
and captions naming each permission as it is used. Use the creator's professional account and three commenter accounts (A, B and C).

1. **Connect with comments.** Open "Auto replies" in the sidebar and press "Allow replies" on the Instagram account
   (or tick "Manage comments" when adding the account). Show Meta's dialog listing the comment and message
   permissions, and continue. Back on `/replies`, the account shows "Replies on".
2. **Write a rule.** Press "New rule": All posts, keyword `recipe`, the three replies, and a private message with a
   link. Show the preview, then save.
3. **Comment.** From commenter A, comment "recipe please" on one of the creator's posts.
4. **Public reply (`instagram_manage_comments`).** Refresh the post on Instagram: the creator's reply is under the
   comment. In glendy, Activity shows "Replied".
5. **Private reply (`instagram_manage_messages`).** As commenter A, open the message from the creator with the text and
   the link. Activity shows "Message sent".
6. **Ask first (optional, once it works live).** Edit the rule to "Ask first". From commenter B, comment "recipe" on
   the post. Tap the button in the message B receives, and show the link message arriving. Activity shows "Link sent".
7. **Turn it off.** Pause the rule. From commenter C, comment "recipe" on the post, and show that nothing is sent.
   (A new commenter, because glendy answers each person once per post.)

### Screencast D: instagram_manage_comments

For the resubmission of `instagram_manage_comments` alone. Meta's points above are the requirements, so record it in one
take, in English, with a caption on every step.

Before recording:

- Deploy the version with Reply, Edit and Delete in Activity, and run the whole loop once on production.
- Set glendy and Instagram to English. Disconnect the creator's Instagram account in glendy, so the login shows in full.
  This deletes its activity and pauses its rules, so turn the rule back on after step 2.
- Log out of Facebook in the recording browser, so the login page shows.
- Have a second browser or a phone ready with Instagram open on the creator's post, and a commenter who hasn't
  commented on that post before.

| Step | Show | Caption |
| --- | --- | --- |
| 1 | Log in to glendy. Open "Manage accounts" on `/accounts`, choose "+ Add an Instagram account" and tick "Manage comments". | "The creator connects Instagram and asks glendy to manage comments." |
| 2 | Meta's whole login: the Facebook email and password page, the business portfolio, the Instagram account, and the permission list with comments on it. Hold on that list for a few seconds, then approve. | "The creator grants instagram_manage_comments." |
| 3 | `/replies` with "Replies on", and the rule: its keyword and its replies. Turn it on. | "The rule: when someone comments this keyword, glendy replies." |
| 4 | As the commenter, comment the keyword on the post in Instagram. | "A follower comments on the creator's post." |
| 5 | Activity in glendy: the comment, and "Replied". | "**Add**: glendy posted the creator's reply with instagram_manage_comments." |
| 6 | Reload the post in Instagram. The reply is under the comment. | "The reply on Instagram." |
| 7 | In Activity, press Edit, change the text, and press Reply. | "**Edit**: the creator changes the reply. Instagram's API can't edit a comment, so glendy posts the new text and deletes the old reply." |
| 8 | Reload the post in Instagram. Only the new text is there. | "The edited reply on Instagram." |
| 9 | In Activity, press Delete and confirm. The row shows "Reply deleted". | "**Delete**: the creator deletes the reply." |
| 10 | Press Reply on the same row, write a reply, and press Reply again. Reload Instagram to show it. Then delete it again. | "The creator can also write a reply by hand." |
| 11 | Open the post in the Instagram app. The follower's comment is there without a reply. | "Final state in the Instagram app: the reply is gone." |

Send these notes with it, after the use-case text:

> This screencast shows the complete loop you asked for: Meta login, granting instagram_manage_comments, then adding,
> editing and deleting a reply from our app, with the result on Instagram after each step.
>
> Our app uses Facebook Login for Business and calls the API from our server with a Business Integration System User
> access token. The login and the permission grant are visible in the screencast at 0:00. The API calls after it are
> server-to-server.
>
> The Instagram API can't change the text of a comment. When the creator edits a reply, our app publishes the new reply
> with POST /{comment-id}/replies and deletes the old one with DELETE /{comment-id}.
>
> To test: log in with the credentials below, open Auto replies, then Activity. Each row has Reply, or Edit and Delete.

Replace 0:00 with the time of the login. Name only permissions the app requests. The December 7 notes said
`pages_manage_metadata` delivers the button taps, but no configuration requests it.

Any call that uses the permission counts as the required test call, such as the `POST /{comment-id}/replies` of an auto
reply. Meta says it can take 24 hours to show and is valid for 30 days. Before submitting, check that the app's Testing
page shows `instagram_manage_comments` as completed.

### Test accounts

- The creator: an Instagram professional (Business or Creator) account linked to a Facebook Page in a business
  portfolio, with a role on the Glendy app or accepted as an Instagram Tester, and "Allow access to messages" turned on in
  the Instagram app's message settings.
- Commenters: three ordinary Instagram accounts (A, B and C in the screencast). Meta's documentation says an app in
  Development mode gets webhooks only for people with a role on it; whether an Instagram Tester role on a commenter is
  enough under Unified Login is unproven, so check it on the dev tunnel first.
- The creator's account must be public: Instagram sends no comment webhooks for private accounts.
- Reviewer credentials: a glendy login whose brand already has the creator's account connected with "Manage comments",
  plus the commenter account's login, in the submission's notes.

### Proposed privacy policy and terms updates

Applied to `src/routes/privacy.tsx` and `src/routes/terms.tsx`. Since December 22, 2026 their sentences about posting also
name scheduled posts and posts from an AI agent the creator connected. Since December 23, 2026 they also name
the replies the creator, or that agent, writes, replaces or deletes in Activity.

Privacy policy (`src/routes/privacy.tsx`):

- **Introduction**, the short version: "{name} posts to your accounts only when you press Post. It never posts, comments or messages
  on its own." Replace with: "{name} posts to your accounts only when you press Post, and replies to comments only by
  the auto-reply rules you write and turn on. It never posts, comments or messages otherwise."
- **Instagram accounts and Facebook Pages you connect**, add to the permission list: "instagram_manage_comments, to
  receive comments on your posts and post the replies you wrote in your auto-reply rules." and
  "instagram_manage_messages, to send the private message you wrote to a person who commented, and, with Ask first,
  the link after they tap its button."
- The sentence below that list, "{name} does not read or send your direct messages." Replace with: "{name} sends
  messages only by your auto-reply rules, and only to people who commented on your posts. It does not read your
  inbox or store any other message."
- **How we use information**, add: "To send the replies and private messages your auto-reply rules describe, when a
  comment on your Instagram post matches one."
- **How we share information**, the TikTok and Meta item, after "sends them the media, caption and settings of each
  post you submit": add "and, for your auto-reply rules, the replies and messages you wrote and the comment they
  answer"
- **Access tokens**, "use them only to read the data above and to publish the posts you submit." Replace with: "use
  them only to read the data above, to publish the posts you submit, and to send the replies and messages your
  auto-reply rules describe."
- **Information we collect**, a new item: "Comments that match your auto-reply rules. We store the comment's text (up to 300
  characters), the commenter's username and Instagram id, and what we sent, to show you in Activity. We don't store
  comments that match no rule."
- **How long we keep information**, add: "Auto-reply activity, with the comments and usernames in it, is deleted 30 days after
  the comment, and at once when you disconnect the account."
- **Data deletion**, "1. Disconnect an account", add to the list: "deletes the account's auto-reply activity and
  pauses its rules;".

Terms (`src/routes/terms.tsx`), **Connected accounts and posting**:

- "…and, if you grant posting permissions, to publish on that account's behalf." Add: "If you grant comment and
  message permissions and turn on auto replies, you also allow {name} to reply to comments and send messages on that
  account's behalf, as your rules describe."
- "{name} publishes only when you press Post, … It never posts on its own." Replace with: "{name} publishes only when
  you press Post, and only the media, caption and settings you chose, to the account you chose. With auto replies on,
  it also posts the replies and sends the messages you wrote in your rules, when a comment matches one. It never posts
  or messages on its own otherwise. You are responsible for your posts, replies and messages, including Instagram's
  rules on messaging, just as if you had sent them on the platform directly."

### Not proven live

- Unified Login webhook ids: that `entry.id` is the Instagram professional account id (`platform_account_id`), and
  that `from.id` and the private reply's `recipient_id` relate as they do on Instagram Login.
- `POST /{ig-id}/subscribed_apps` and `POST /{comment-id}/replies` on `graph.facebook.com` with a Unified Login system
  user token from a comment configuration, which holds no Page permission. Meta's reference may also want
  `pages_show_list` or `pages_read_engagement` (as it does for publishing); if a call fails with code 10 or 200, add
  them to the two comment configurations.
- `GET /{comment-id}?fields=text` and `DELETE /{comment-id}` with a system user token. Meta's reference says only the
  owner of the media can delete a comment on it, which the creator is.
- Private replies and the button template on `graph.facebook.com/{ig-id}/messages` with a system user token. An earlier
  app proved them on `graph.instagram.com` only.
- The postback: its `mid` (it can differ from the message id), `recipient.id`, its timestamp's
  format, and which envelope (`messaging[]` or a `messaging_postbacks` change) Unified Login uses.
- The code and words of Instagram refusing a button on a private reply (glendy then sends the link as text).
- `debug_token` and `/me/permissions` on system user tokens, for recording the real grant.
- Which roles a commenter needs for Development-mode webhooks.

### Go-live checklist

The Meta app has one Instagram webhook callback. Verify it before recording the production walkthrough.

- [x] Create the comment configurations and set their variables in the deployment's environment.
- [ ] Add `META_WEBHOOK_VERIFY_TOKEN` to Infisical `dev` (done) and `prod` (`npm run env:pull` brings `dev`'s into `.dev.vars`).
- [ ] **Dev tunnel first.** Point the Meta app's Instagram webhook at `https://<dev-host>/api/webhooks/instagram`
      with Infisical `dev`'s verify token, and check that Meta's verification succeeds. With the flag on locally:
      connect with "Manage comments", comment from a tester, and check the public reply, the private reply and an Ask
      first tap end to end. Settle each item under "Not proven live".
- [x] Apply the privacy and terms updates.
- [ ] Merge and deploy with the PostHog flag scoped to the App Review account.
- [ ] `npm run env:push:prod` (try `-- --dry-run` first), so the deployed Worker has `META_WEBHOOK_VERIFY_TOKEN`.
- [ ] Point the webhook at `https://glendy.ai/api/webhooks/instagram` with `prod`'s verify token and check the
      verification succeeds.
- [ ] Confirm the App Review account can open Auto replies at `https://glendy.ai`. Keep that account targeted through
      Meta's review.
- [x] Record Screencast C and submit `instagram_manage_comments` and `instagram_manage_messages` with the use-case
      text and the reviewer credentials.
- [ ] Record [Screencast D](#screencast-d-instagram_manage_comments) and submit `instagram_manage_comments` again with
      its notes.
- [ ] If Meta refuses, pause the review rules and disable `comment-auto-reply` in PostHog.
- [ ] Open questions to decide: a permission picker for Facebook Pages (today fixed to view and publish), and whether a
      second brand connecting the same Instagram account should ever answer its comments (today it can't while another
      brand has an active rule).
