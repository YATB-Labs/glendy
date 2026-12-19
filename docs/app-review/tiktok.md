# TikTok Direct Post review

TikTok reviews app revisions and Direct Post access separately. The production app must match the product creators see. Explain the transition from Yorby to glendy in the revision. Confirm that any remaining clients have migrated before removing their callbacks. An existing app approval does not establish that TikTok will accept a product change.

## Before recording

- Verify the website, Terms, Privacy and media host on the **active app**. The public site should provide access to the working product and visible legal links. A waitlist alone is a review risk.
- Register the exact HTTPS callback `https://glendy.ai/api/auth/tiktok/callback` for production, or the corresponding callback for the test origin. The Worker builds the callback and signed media links from `BETTER_AUTH_URL`. Check that TikTok can fetch those links without cookies or redirects. Never put signed URLs or credentials in recordings.
- Login Kit identifies the connected creator with `user.info.basic`. View posts adds `user.info.profile`, `user.info.stats` and `video.list` for profile details, stats and imported public posts. Publish posts adds `video.publish` when `TIKTOK_PUBLISH_ENABLED=true`. The app does not request draft upload. Reconnect after changing client or permissions.
- Keep `TIKTOK_DIRECT_POST_AUDITED=false` for unaudited clients. While it is not `true`, glendy refuses every TikTok post and schedule with `pending_review` (connect and sync still work), so live posting needs `true` in `.dev.vars`. Use a private test account and manually select Only me. TikTok limits unaudited clients to five publishing users in 24 hours. Use the local fake with the flag true to exercise all audience choices. Never claim a simulated post as audit evidence.
- Get approval before saving portal changes, changing production credentials, posting to a real account or submitting either form.

## App revision

Supply the matching name, icon (1024 × 1024, JPEG or PNG up to 5 MB), description, website and legal URLs. Explain each product, requested scope and change within 1,000 characters. Record the real website on the submitted domain. Show OAuth, the connected profile, stats, imported videos and publishing. The revision form accepts up to five MP4 or MOV files of 50 MB each.

## Direct Post application

1. Enter the organization, website and work related to TikTok. Include the contact name and TikTok representative email where applicable.
2. Enter the app ID, creator use case and expected daily publishing users. TikTok uses this estimate for the cap and states a default of 100 when no estimate is given. Explain that creators publish their own original work to accounts they authorize.
3. Upload up to **three MP4s, 50 MB each**. List persisted API fields. Review becomes available after a recording is attached.

### Recording checklist

1. Show the TikTok authorization page and permissions, return to glendy and show the connected creator. Navigate from the calendar to New post. Preview original media with no added promotional branding.
2. Show the video caption, creator nickname, empty audience selector, unchecked Comment, Duet and Stitch, and any disabled interactions. Show the creator-specific duration check where applicable. Turn on disclosure and show that Post requires a choice. Your brand shows Promotional content. Branded content or both choices show Paid partnership and require Everyone or Friends. Never widen an audience automatically.
3. Show the music declaration before Post. Paid partnerships also link the Branded Content Policy. On an unaudited client show that the private audience prevents paid partnerships. Use an accurate disclosure for the actual post. With explicit permission, post and show processing, completion and the result on the private profile. Private posts have no public link.
4. Repeat with a photo carousel. Show slide order, the optional title (90 UTF-16 units), editable description (4,000), Comment only and recommended music. Get approval before each real post.

### Data saved

- Direct Post stores `publish_id`, mapped status, failure reason or error code, the first `publicaly_available_post_id` when returned, and a derived permalink. Creator info is queried at form load, job creation and execution. Jobs retain selected settings.
- OAuth stores encrypted access and refresh tokens, derived expiry times and granted scopes.
- Depending on permissions, account data includes `open_id`, `union_id`, `username`, `display_name`, `avatar_url`, `bio_description`, `profile_deep_link`, `is_verified`, `follower_count`, `following_count`, `likes_count` and `video_count`.
- Public post imports include `id`, `create_time`, `share_url`, `title`, `video_description`, `duration`, `width`, `height`, `embed_link`, `is_aigc`, `cover_image_url`, `view_count`, `like_count`, `comment_count` and `share_count`.

Both media types use signed `PULL_FROM_URL` links. Each init can trigger publication, so the workflow issues it once and polls status. A lost response may mean a post went through. Check TikTok before retrying.

See TikTok's [sharing guidelines](https://developers.tiktok.com/docs/en/content-sharing-guidelines), [video](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post), [photo](https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post), [media transfer](https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide) and [app review](https://developers.tiktok.com/docs/en/app-review-guidelines) documentation.
