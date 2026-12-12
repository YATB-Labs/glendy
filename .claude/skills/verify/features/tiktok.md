---
paths:
  - 'src/server/social/**'
  - '!src/server/social/meta*'
  - 'src/server/sync/**'
  - 'src/routes/api/auth/tiktok*'
  - 'src/components/connect-card.tsx'
  - 'src/lib/connect.ts'
  - 'scripts/fake-tiktok.ts'
run:
  - npm run verify:flow -- --features tiktok
---

# TikTok connect, import and covers

On the Connect step, a user links one or more TikTok accounts through TikTok's OAuth. Glendy then imports the account in the background: the full profile and stats, every public post with its metrics, and each post's cover copied into R2.

## Sub-features

- OAuth start `/api/auth/tiktok` and callback `/api/auth/tiktok/callback` (`src/server/social/connect-flow.ts`). Tokens are sealed in `connection_token` (AES-256-GCM, `v1.` prefix).
- Results shown on the Connect card: connected, cancelled, a required permission unticked, already connected, an expired or replayed callback.
- The Connect step's button reads Skip for now until the brand has a live connection, then Continue. Skipping finishes onboarding with no account.
- The `ACCOUNT_SYNC` Workflow (`src/server/sync/account-sync.ts`) starts after every successful callback, including a reconnect. Steps: `profile`, one `page:N` per 20 posts, `finish`.
- Each page saves the posts and a `post_metric_snapshot` row per post (`src/server/sync/store.ts`), then copies new covers into the `MEDIA` bucket at `accounts/{accountId}/posts/{postId}/cover` (`src/server/sync/covers.ts`).
- `social_account.last_synced_at` stays null until the import finishes.

## How to get to it (user POV)

On `/onboarding/connect`, choose "+ Add a TikTok account", choose View posts and Publish posts when offered, approve on TikTok, and land back on the Connect step with "@handle is connected." The import runs in the background. Check the imported clips on Posts. A posting-only grant requests just `user.info.basic` and `video.publish`.

## Driving it with verify:flow (fake TikTok)

`npm run verify:flow` starts `scripts/fake-tiktok.ts` on port 3101 and needs `.dev.vars` to point `TIKTOK_AUTH_ORIGIN` and `TIKTOK_API_ORIGIN` at `http://localhost:3101`, as `.dev.vars.example` does. The fake has two accounts: `@dana.kim` with 45 videos and `@dana.cooks` with 3. Look for the `✓` lines under "Connecting TikTok", including "the first sync imports the full profile and all 45 videos, with a stored cover and a metrics snapshot each" and "the cover is stored in the local R2 bucket under the post's key".

Set `TIKTOK_DIRECT_POST_AUDITED=true` for the fake. It pulls video from `video_url` at `video/init` and takes photo posts at `/v2/post/publish/content/init/` (`media_type: PHOTO`, `DIRECT_POST`): it refuses anything but `PULL_FROM_URL`, 0 or more than 35 images, a bad cover index, Duet or Stitch flags, and an image URL whose host is not a verified domain (`FAKE_TIKTOK_VERIFIED_DOMAINS`, `glendy.ai` and its subdomains plus `localhost`, the only host where http passes) with `url_ownership_unverified`. It then pulls each URL without following redirects, reports `PROCESSING_DOWNLOAD` while it does, and fails the post with `photo_pull_failed` or `file_format_check_failed` (not JPEG or WebP), else records the images in order on the post (`FAKE_TIKTOK_POSTS[n].photos`). The Share journey in `features/carousels.md` posts a carousel through it.

## Driving it against real TikTok (manual, needs the human)

TikTok only redirects to registered https URLs, so a live connect goes through the Cloudflare Tunnel at `https://dev.glendy.ai` and the Glendy Dev sandbox app (client key `sbawmmvyeppkq1gpz3`, redirect `https://dev.glendy.ai/api/auth/tiktok/callback`). Do the prerequisites in order. Don't start the connect until the human confirms each one.

1. **Sandbox tester.** The TikTok account under test must be added as a sandbox tester of the Glendy Dev sandbox app in the TikTok developer portal (developers.tiktok.com → Glendy → Sandbox → Glendy Dev → Target users). An account that isn't a tester gets an error from TikTok on the consent screen.
2. **Signed in to that account.** Ask the human to open tiktok.com in the same browser they'll use for Glendy and confirm they're signed in to that exact account. TikTok's consent screen authorizes whichever account is signed in.
3. **Point `.dev.vars` at real TikTok.** `BETTER_AUTH_URL=https://dev.glendy.ai`, `TIKTOK_AUTH_ORIGIN=https://www.tiktok.com`, `TIKTOK_API_ORIGIN=https://open.tiktokapis.com`, and the sandbox app's real `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`. Keep a copy of the previous file first, never print it, and don't run `fake:tiktok`.
4. **Start the app and the tunnel.** `npm run dev` on port 3000, then `cloudflared tunnel --config ~/.cloudflared/glendy-dev.yml run`. Ready when `curl -s -o /dev/null -w '%{http_code}' https://dev.glendy.ai/` prints `200`.
5. **Start from a clean account.** If the account was connected before, delete its hub row so the connect counts as new: `npx wrangler d1 execute DB --local --command "delete from social_account where handle = '<handle>'"`. That removes its connection, tokens and posts.

Then the human signs in at `https://dev.glendy.ai` (email code or password; Google won't work on that origin), goes to `/onboarding/connect`, and adds the TikTok account. Prove the import from D1. It's done when `last_synced_at` is set:

```sh
npx wrangler d1 execute DB --local --json --command "select a.last_synced_at, a.post_count, (select count(*) from post p where p.social_account_id = a.id) as posts, (select count(*) from post p where p.social_account_id = a.id and p.cover_key is not null) as covers from social_account a where a.handle = '<handle>'"
npx wrangler r2 object get "glendy-media/<cover_key>" --local --pipe | file -
```

For live video or photo testing set `TIKTOK_DIRECT_POST_AUDITED=false` until approval. Verify the media host on this client and keep `TIKTOK_PUBLISH_ENABLED=true` and connect with `video.publish` ticked; keep `BETTER_AUTH_URL` on `https://dev.glendy.ai`, because TikTok pulls each file from a signed `${BETTER_AUTH_URL}/api/media/{id}/file` URL and refuses a host outside its verified domains (`url_ownership_unverified`); and pick Only me while the app is unaudited, which posts only private and to a private account (`unaudited_client_can_only_post_to_private_accounts`). A private post finishes with no public id, so its row has no View post link.

Expect `posts` near `post_count` (TikTok lists only public posts), `covers` near `posts`, and the R2 object to be an image. A cover whose TikTok URL returns an error stays null and is retried on the next sync. The server log shows `Skipped a cover` for it.

## Gotchas

- `verify:flow` refuses to start unless `TIKTOK_AUTH_ORIGIN` points at the fake. Switch `.dev.vars` back after a live run.
- The hub account is shared across runs, so `verify:flow` counts only the snapshots taken since its own connect.
- Photo carousels come back from TikTok's video list as ordinary items with `duration`, `width` and `height` of 0. They're stored with `media_type = 'video'`.
- The tunnel and the Glendy Dev app live in the YK Labs Cloudflare account and the `glendy.ai` zone only. Never add `dev.glendy.ai` as a route in `wrangler.jsonc`.
