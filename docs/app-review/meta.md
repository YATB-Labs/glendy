# Meta app review: Instagram and Facebook Page publishing

This page lists the permissions the Glendy Meta app requests and how `/publish` uses the two publishing permissions. It also gives the screencast steps for each permission. The app is **Glendy**, app ID `1158787256848622`, in Development mode.

## How Glendy connects

Both cards use Facebook Login for Business (the Instagram API with Facebook Login). Each card has its own login configuration, and the configuration sets the permissions, not Glendy's code (`src/server/social/meta.ts`).

| Configuration | `config_id` | Permissions |
| --- | --- | --- |
| Instagram | `29104111085865103` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` |
| Facebook Pages | `2085548838749913` | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` |

### Login configurations

The connect picker (`docs/design/connected-accounts.md`) lets the person pick any non-empty selection of view posts,
publish posts and manage comments, and Meta ignores a scope parameter, so each Instagram selection has its own
configuration (`metaConfigId` in `src/server/social/meta.ts`). `instagram_basic` is in every one, so glendy can tell
which account it is. A selection whose variable is empty can't be asked for: the picker turns it off, and glendy never
asks for a broader configuration instead. glendy records only the permissions it asked for and the token really carries
(`debug_token`, falling back to `/me/permissions`).

| Selection | Variable | Permissions | Status |
| --- | --- | --- | --- |
| View | `META_INSTAGRAM_VIEW_CONFIG_ID` | `instagram_basic`, `instagram_manage_insights` | To create |
| Publish | `META_INSTAGRAM_PUBLISH_CONFIG_ID` | `instagram_basic`, `instagram_content_publish` | To create |
| View + Publish | `META_INSTAGRAM_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights` | Exists (`29104111085865103`). Never add comment or message permissions to it. |
| Manage comments | `META_INSTAGRAM_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_manage_comments`, `instagram_manage_messages` | To create; offered only while `COMMENT_AUTO_REPLY_ENABLED` is on |
| View + Manage comments | `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_manage_insights`, `instagram_manage_comments`, `instagram_manage_messages` | To create; flag on only |
| Publish + Manage comments | `META_INSTAGRAM_PUBLISH_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages` | To create; flag on only |
| View + Publish + Manage comments | `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `instagram_manage_comments`, `instagram_manage_messages` | To create; flag on only |
| Facebook Pages | `META_PAGES_CONFIG_ID` | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` | Exists (`2085548838749913`). No picker for Pages yet. |

Not yet proven live: that `debug_token` (with the app token) and `/me/permissions` both report a Business Integration
System User token's permissions, and that a person can turn a permission off on a configuration's consent screen.

Every configuration returns a system user token that never expires. Instagram calls go to `graph.facebook.com` with the Instagram account id. Page calls use the Page's own token, which the system user token hands out (`GET /{page-id}?fields=access_token`).

Publishing added no permission and no configuration change. Both publishing permissions were already in the configurations.

## Permissions to request in App Review

| Permission | Access | Used for | Screencast |
| --- | --- | --- | --- |
| `instagram_basic` | Advanced | Read the connected account's profile and media list. | [A](#a-instagram_basic-and-instagram_content_publish) |
| `instagram_content_publish` | Advanced | Publish a photo to the feed, or a video as a Reel, from `/publish`. | [A](#a-instagram_basic-and-instagram_content_publish) |
| `instagram_manage_insights` | Advanced | Post and account insights on the analytics page. | Analytics thread |
| `pages_show_list` | Advanced | List the Pages the creator shares at login. | [B](#b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `pages_read_engagement` | Advanced | Read the Page's posts and engagement for analytics, and read a published post or video back after publishing. It is also a dependency of `instagram_content_publish`. | [B](#b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `pages_manage_posts` | Advanced | Publish a photo or a video to the Page from `/publish`. | [B](#b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |
| `business_management` | Advanced | Facebook Login for Business shares assets through a business portfolio. | [B](#b-pages_show_list-pages_read_engagement-and-pages_manage_posts) |

Advanced Access needs Business Verification for the business that owns the app.

This review covers analytics and posting only, so the two existing configurations request nothing else: `read_insights`, `instagram_manage_messages`, `instagram_manage_comments`, `ads_management` and `ads_read` were removed from them. `FEATURE_SCOPES` in `src/server/social/features.ts` maps each picker choice to the same permissions. Comment auto-replies are a separate review, on their own configurations.

- Meta's permission reference lists `pages_show_list` and `pages_read_engagement` as dependencies of `instagram_content_publish`. The Pages configuration requests both, so the app as a whole asks for them. If a live Instagram post fails with a permission error (Graph code 10 or 200), add both to the Instagram configuration too.

`publish_video` is not requested. Meta's Pages guide mentions it for video, but the `/{page-id}/videos` reference requires only `pages_manage_posts`, and Meta's permission reference describes `publish_video` as covering live video. A live Page video post is the test. If it fails with a permission error, add `publish_video`.

## What Glendy sends

| Post | Calls (Graph v27.0) | How Glendy finishes it |
| --- | --- | --- |
| Instagram photo | `POST /{ig-id}/media` with `image_url` and `caption` | Polls `GET /{container}?fields=status_code` until `FINISHED`. Then `POST /{ig-id}/media_publish` once, and `GET /{media}?fields=permalink`. |
| Instagram Reel | `POST /{ig-id}/media` with `media_type=REELS`, `video_url`, `share_to_feed=true` and `caption` | Same as the photo. Status `ERROR` or `EXPIRED` fails the job with the subcode. |
| Page photo | `POST /{page-id}/photos` with `url`, `caption` and `published=true` | Done when Graph returns `post_id`. Links to `https://www.facebook.com/{post_id}`. |
| Page video | `POST /{page-id}/videos` with `file_url`, `description` and `published=true` | Polls `GET /{video}?fields=status,permalink_url` until `video_status=ready` and the publishing phase is complete. |

Meta fetches every file from a signed Glendy URL that works for one hour (`/api/media/{id}/file`). The bucket stays private. The browser redraws every photo as a JPEG at most 1440 px wide, because Instagram takes only JPEG. Before a job starts, Glendy refuses an Instagram photo outside 4:5 to 1.91:1, and a Reel under 3 seconds, over 15 minutes or over 300 MB.

A post that Meta may have accepted, but that Glendy couldn't confirm, ends `unconfirmed`, never retried. Examples are a network error on `media_publish` and a video that is still processing after 15 minutes.

## Before recording

1. Use an account with a role on the Glendy app. For Instagram, also add the account as an Instagram Tester and accept the invite (instagram.com, then Settings, then Apps and websites, then Tester Invites). See `.claude/skills/verify/features/meta.md`.
2. Record on production, `https://glendy.ai`. Check that `https://glendy.ai/api/auth/instagram/callback` and `https://glendy.ai/api/auth/facebook/callback` are in the app's Valid OAuth Redirect URIs.
3. Prepare a JPEG or PNG photo between 4:5 and 1.91:1, and an MP4 between 3 seconds and 15 minutes.
4. Start from a clean account, so the screencast shows the full login. Disconnect it under "Manage accounts" on `/analytics` first if it was connected before.
5. Record at 1080p with the address bar visible. Meta reviewers watch without sound, so add captions or on-screen notes that name each permission as it is used.

## Screencast A: instagram_basic and instagram_content_publish

Meta's requirement for `instagram_content_publish` is to "demonstrate the complete Facebook login process", show the user granting the permission, and "demonstrate creating a new photo post and publish the post to the business user's Instagram feed".

1. **Sign in.** Open `https://glendy.ai`, log in and open "Manage accounts" on `/analytics` (a user who hasn't finished onboarding sees the Connect step at `/onboarding/connect` instead).
2. **Log in to Meta.** Choose "+ Add an Instagram account". Show Meta's dialog: the Facebook login, the business portfolio that owns the account, the Instagram account selected, and the permission list, including content publishing. Continue.
3. **Show the account.** Back in Glendy, show "@handle is connected." with the follower count, which comes from `instagram_basic`.
4. **Open Publish.** Choose Publish in the sidebar and select the Instagram account. Point at "Posting to Instagram as @handle".
5. **Photo.** Choose the photo. Show the preview and "This photo posts to your feed." Type a caption.
6. **Publish.** Press "Post to Instagram". Show the status moving from "Sending to the platform" to "The platform is processing it" to "Posted".
7. **Show it on Instagram.** Press "View the post". The Instagram post opens with the photo and the caption. Show it on the account's profile too.
8. **Reel (optional, recommended).** Choose the MP4, show "This video posts as a Reel and shows in your feed.", post it, and open it the same way.

## Screencast B: pages_show_list, pages_read_engagement and pages_manage_posts

1. **Log in to Meta.** In "Manage accounts" on `/analytics` (or the Connect step), choose "+ Add a Facebook Page". Show the Facebook login, the business portfolio (`business_management`), and the list of Pages with one selected (`pages_show_list`). Show the permission list and continue.
2. **Show the Page.** Show "{Page name} is connected." with its follower count.
3. **Read engagement.** On `/analytics`, show the Page's imported posts and their share counts. Reaction and comment totals need `pages_read_user_content`, which Glendy doesn't request. The published post read back with its link in step 6 also uses `pages_read_engagement`.
4. **Open Publish.** Choose Publish in the sidebar and select the Page. Point at "Posting to the Facebook Page {name}".
5. **Photo post.** Choose the photo, type a caption and press "Post to Facebook". Wait for "Posted".
6. **Show it on Facebook.** Press "View the post" and show the post on the Page with the photo and caption.
7. **Video post.** Choose the MP4 and post it. Show "The platform is processing it", then "Posted". Open the video on the Page.

## Checklist before submitting

- [ ] Business Verification complete for the business that owns the app.
- [ ] `https://glendy.ai/api/auth/instagram/callback` and `https://glendy.ai/api/auth/facebook/callback` in the Valid OAuth Redirect URIs.
- [ ] Privacy Policy URL, Terms URL, a data deletion URL or callback, an app icon and a category set on the app.
- [ ] One live post of each kind (Instagram photo, Instagram Reel, Page photo, Page video) on the dev tunnel (done) and again on production. This confirms the system user token can publish and settles the `publish_video` and dependency questions above.
- [ ] Screencasts A and B recorded, plus the analytics thread's screencast for `instagram_manage_insights` and `pages_read_engagement`.
- [ ] Test credentials in the submission: a Glendy login and a Facebook test user, or an account with a role on the app, that can reach a Page and an Instagram professional account.
