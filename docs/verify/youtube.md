# YouTube connect, import and analytics

A user connects a YouTube channel from the Connect step or the Accounts sheet on `/posts`. Glendy imports the channel and its public videos, and shows them on `/posts` beside the other accounts. Glendy can't publish to YouTube yet.

## Sub-features

- OAuth start `/api/auth/youtube` and callback `/api/auth/youtube/callback`, through the shared `src/server/social/connect-flow.ts`. The platform client is `src/server/social/youtube.ts`. It uses the Google sign-in client and is offered per user by the PostHog flag `youtube-connect`, or to everyone with `YOUTUBE_CONNECT_ENABLED=true`, as in `.dev.vars.example`.
- Results shown on the card: connected, cancelled, the YouTube scope unticked, and a Google account without a channel. Unticking only the analytics scope still connects, without shares.
- The `ACCOUNT_SYNC` Workflow reads 50 uploads a page, up to the newest 500. It skips private and unlisted videos, live streams and premieres that haven't ended, and videos still processing.
- Views, likes and comments come from the Data API. Shares come from the Analytics API, which runs 2 to 3 days behind. A count YouTube withholds shows as a dash.
- Disconnect revokes the grant at Google when the user has no other YouTube connection, and deletes the channel's data when no brand is connected to it (`forgetChannel` in `src/server/social/youtube-data.ts`). The `0 0 * * *` cron runs `pruneYoutubeData`, which deletes what no sync has refreshed for 29 days, a day short of YouTube's limit because it runs once a day. A sync that ends after its channel was deleted removes the files it stored (`sweepDeletedChannel`).
- A YouTube video has no Convert to carousel, because YouTube forbids downloading it.
- An agent gets nothing from YouTube over MCP: no video, account or sync, and it can't start a sync of a channel. Google's app verification forbids it. `openToClient` in `src/server/social/youtube-data.ts` holds the rule, so any new operation that agents call and that reads accounts or posts needs it. Live: `npm run verify:mcp-schedule`.

## Driving it with verify:flow (fake YouTube)

`npm run verify:flow -- --features youtube` starts `scripts/fake-youtube.ts` on port 3105, which `YOUTUBE_API_BASE_URL` in `.dev.vars` must point at. The fake stands in for Google's consent screen, both APIs and the revoke endpoint. `@danakim` has 53 public videos, a private one and a premiere. `@danacooks` has no videos. "Continue without a channel" is a Google account with no channel. `GET /__fake/revoked` lists the accounts whose grant ended.

The block runs on `/posts` after the accounts block and ends with the channel disconnected, so other blocks keep their account counts. Screenshots: `youtube-no-channel`, `youtube-posts`, `youtube-accounts`, `youtube-disconnect`.

## Driving it against real YouTube (manual, needs the human)

Follow "YouTube" in `SELF_HOSTING.md` with a test Google Cloud project, and add `http://localhost:3000/api/auth/youtube/callback` as a redirect URI. Google allows `http` on localhost, so no tunnel is needed. In `.dev.vars`, set the real `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, and empty `YOUTUBE_API_BASE_URL`. While the app is in Testing mode, the human's Google account must be one of its test users.

## Gotchas

- Google ends every grant of the account in the project when one token is revoked. That includes other YouTube connections of the same account.
- The fake keeps its tokens in memory. After a restart, a sync marks the channel as needing a reconnect.
