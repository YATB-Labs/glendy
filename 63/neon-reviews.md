# Gemini 4 Neon reviews for #63

Each phase commit was reviewed before the next started. Commit ids in parentheses are from before the rebase onto #62.

## G1 (256043d, amended to 4bfc769)
Round 1 verdict: no blockers or majors.
- minor: tests missed the disconnected filter and an unset flag -> fixed (tests added).
- minor: signed-out /replies redirects to /login before the 404 (the _app guard runs first) -> kept, documented in docs/design/auto-replies.md; nothing is shown either way.
- nit: flag.ts pointed at a meta.md section that doesn't exist yet -> fixed.

## G2 (eccd8a4)
Round 1 on cursor: the run failed in the runtime ("repeated resume attempts made no progress"); retried on cursor.
Round 2 verdict: blockers or majors found.
- major: /publish Reconnect started a fresh connect with default features, dropping replies -> fixed: targets carry connectionId and reconnectFeatures (own features + publish, as offered now).
- minor: debug_token's invalid answer has no app_id, so it fell back to /me/permissions -> fixed (app_id optional; fake matches Meta; test).
- minor: an OAuth state started by the old Worker has no features rows -> fixed: empty means the pre-G2 default (everything but replies); test.
- minor: health counted a feature no longer offered (TIKTOK_PUBLISH_ENABLED off) -> fixed; test.
- minor (pre-existing, made likelier): getAccessToken took the newest token for the account, which may be a view-only one -> fixed: prefers a connection whose grant holds the needed scope; publish passes its scope; test.
- nit: fake consent page couldn't grant zero permissions -> fixed (continue=1).
- nit: raw submit button -> fixed (Button). Exhaustive switch nit: skipped; TS already requires every health case to return.
Round 3 (54ff81d) verdict: no blockers or majors. All 7 earlier fixes confirmed.
- minor: getAccessToken's LIKE ordering ran without a scope and read "_" as a wildcard -> fixed with instr, only when a scope is given; test.
- nit: no test for startReconnect with explicit features on a needs_reauth connection -> added.

## G2 follow-up (001ae19): Thomas's Dec 3 7:02 PM decision (no fallback, any subset, seven Instagram configs)
Round 1 (001ae19) verdict: blockers or majors found.
- major: picker kept a no-longer-offered feature picked, locking Change access -> fixed (initial filtered to offered).
- major: sync judged view on the union of grants and used another connection's token -> fixed: getAccessToken now requires `need` scopes (WHERE), sync picks view per connection and reads the profile within `need`; publish/scrape use the same.
- major: startReconnect threw ZodError on an empty kept selection -> fixed: not_found; min(1) on input; test.
- major: a row could lose every reconnect control -> fixed: the picker shows when combos > 1 or not reconnectable.
- minor: no-JS empty submission fell back to the default -> fixed: picked=1 marker, empty -> 404.
- minor: a limited read nulled the shared hub profile -> fixed: profileColumns(profile, complete) leaves out what wasn't read; no empty snapshot; test.
- minor: showcase and Graph media reads ungated -> fixed (viewGranted; viewToken).
- minor: legacyFeatures dropped view -> fixed (always view); nit: Pages config check -> fixed; nit: analytics now says "View posts is off"; stale comments, duplicate JSDoc, docs table -> fixed; cover test across brands added.
- nit skipped: "@Dana Kim" in the notice for a posting-only TikTok (display name gets an @). Cosmetic.
Round 2 (7a8fc6d) verdict: blockers or majors found. All 8 earlier fixes confirmed.
- major: viewToken rejected outside .catch in graphInstagramMedia, so no view grant failed the scrape instead of handing over to Apify -> fixed (chained into the catch); regression test scrape.test.ts.
- minor: "Reconnect: choose access" with one combination was a direct link -> fixed: a connection's picker always opens the form.
- nit: stale SyncClient comment -> fixed.
Round 3 (40ebd74) verdict: no blockers or majors. All fixes confirmed; graphPageVideo checked and fine (no Apify fallback for Pages; workflow marks scrape_failed as before).

## G3 (d5d03cf)
Round 1 verdict: blockers or majors found.
- major: marker set-if-null race lost a clear -> fixed structurally: finishConnect sets the marker in the grant's own batch; confirm only clears the marker it read.
- major: Try again on a confirmed account wrote a new marker -> fixed: no marker means confirmed, no Meta call; test.
- major: crash between the grant write and subscribing left a replies grant looking "on" -> fixed by the same batch write; test.
- major: /replies Reconnect 404'd when the connection's own selection had no configuration -> fixed: overview returns reconnectable; otherwise "Choose access" goes to Manage accounts.
- minor: callback notice said "on" for pending/reconnect and blamed Instagram after a reconnect without replies -> fixed: exhaustive switch, askedForReplies.
- minor: returnTo=replies accepted with the flag off -> fixed: not_found; test.
- minor: shared fake subscription state and test gaps -> fixed: DELETE /__fake/subscriptions in beforeEach; tenant, flag-off, connectionAccessToken tests.
- nit: N+1 feature reads in the overview -> fixed (one batched read).
Round 2 (f01998d) verdict: no blockers or majors. All 8 fixes confirmed.
- minor: a stale Try again's auth_invalid could mark a freshly reconnected row needs_reauth -> fixed: the write matches the marker it read.
- nits: fail switch not reset between tests; no never-default in the notice switch -> fixed. (The crash-window test still goes through completeConnect; the marker is asserted on the row written by finishConnect's batch.)

## G4 (379ef72)
Round 1 verdict: blockers or majors found.
- major: disconnected connections passed brandConnection/ownRule (post list after disconnect) -> fixed: both exclude disconnected; brandRules too; tests.
- major: brandRules and the post-rule check read the shared post table without "View posts" -> fixed: viewGranted on the caption/cover join; picking one post needs the view grant; tests.
- major: editor validation didn't match the server (keyword length, stale keywords with Any comment) -> fixed: same checks as replyRuleContent; Any comment sends none.
- minor: cursor format -> validated. minor: picker errors swallowed, preselected post invisible, media kept for another account -> fixed. minor: missing key on the edit route, "@" for a null handle -> fixed. minor: heading skip and a mascot per account -> fixed (account name is h2; one mascot per page). minor: test gaps (flag off for every op, cross-account media, pagination, CHECK) -> added.
- nit: invisible characters in the matcher regexes (my write turned \u escapes into raw characters) -> fixed with explicit escapes. nit: retry at the cap reported too_many_post_rules -> fixed: post_taken first.
Round 2 (967bf67) verdict: no blockers or majors. All 10 fixes confirmed.
- nits: "@you" for a null handle in the read-only account label; cursor timestamp length -> both fixed.

## G5 (d74d325)
Round 1 verdict: blockers or majors found.
- major: code 10 recorded "reconnect" without marking the connection -> fixed: any reconnect outcome marks it; tests for 190 and 10.
- major: a D1 error after a successful Graph call overwrote "sent" with "uncertain" -> fixed structurally: the ONCE step claims, calls and returns a small outcome; a RETRY step records it idempotently on the claimed row; test.
- minor: test gaps -> activity.test.ts (scoping, retention, filters, flag), rate limit, two brands on one account, spoofed content-length.
- minor: deploy gate for META_WEBHOOK_VERIFY_TOKEN -> kept in secrets.required (local dev needs it declared); merge prerequisite in the PR.
- minor: null parent_id / username -> nullish; empty username stored as null.
- minor: null handle in Activity; no never-default in outcomeOf/sendFailure -> fixed.
- nit: pickPublicReply with no replies -> the send skips (G6 adds DM-only rules). nit: fake .dev.vars parsing -> parseEnv.
Round 2 (f444efd) verdict: blockers or majors found. All 8 earlier fixes confirmed.
- major: a stale "token is dead" could flip a freshly reconnected connection and delete its new token -> fixed: the outcome carries the token's issued_at; markTokenDead only matches that token; test.
- minor: the event write and the reauth were two statements, so a retry skipped the reauth -> fixed: one db.batch.
- minor: a late sure answer was dropped once the sweep had called the row uncertain -> fixed: sent/failed also settle an uncertain row; test.
Round 3 (b423550) verdict: no blockers or majors. All 3 fixes confirmed (issued_at precision, deleted token rows, settled rows checked).
- minor: Graph 200 marked the whole connection dead -> fixed: reconnect only for 190 and 10; 200 is failed.
- nit: no direct markTokenDead tests; a 5 ms sleep in a test -> fixed.

## G6 (e23027b)
Round 1 verdict: blockers or majors found.
- major: completeConnect logged the whole PlatformError detail, now including Meta's message -> fixed: structured fields only.
- major: an out-of-window message on graph.facebook.com answers 10/2018278, which fell through to "reconnect" and would mark a healthy token dead -> fixed: window_closed for 100/2534022 and 10/2018278, already_replied for 10900 too; fake switches and tests for both shapes.
- minor: native URL validation pre-empted our error -> noValidate. minor: long links overflowed the preview -> wrap-anywhere. minor: test gaps -> message-only and link clearing in rules, dm outcome filter in activity, byte cap and control characters, a rule edited mid-flight, bare recipient_id through the fake.
- nits: hint ids via useId, decorative envelope aria-hidden, a byte-aware length message -> fixed. Skipped: short-circuiting the skipped send before its join (one extra read inside a once step; the private step still runs after a public step that skipped).
Round 2 (70eff54) verdict: no blockers or majors. All fixes confirmed.
- nit: log the Graph subcode with send failures (numeric only) -> done.

## G7 (245436d)
Round 1 verdict: blockers or majors found. No double-send path, Workflow determinism and the migration checked clean.
- major: the sweep's lost-start query matched an event whose other send was `calling`, touched it (pushing back the 5-minute settle) and could restart it mid-call -> fixed: never while either send is `calling`; test.
- minor: a wait that just ended was swept as lost at the same moment its Workflow woke -> fixed: wait_until must be 2 minutes past; test.
- minor: a claimed send refused by Instagram's rate limit stayed `uncertain` if the sweep got there first -> fixed: a claimed wait settles `uncertain` too; an unclaimed wait only writes `none`; test.
- minor: `restarted` counted active instances; recovery_exhausted kept wait_until -> fixed; tests.
- minor: test gaps (cap progression, backoff, the 30-day and 7-day waits, failure codes on settle) -> added; also pinned a test that depended on the minute of the hour.
- nit: a comment queued during a disconnect outlived the cleanup -> fixed: the sweep deletes events of disconnected connections; test.
Round 2 (76cedc3) verdict: no blockers or majors. All 6 fixes confirmed; no path to a double send, a send stuck forever, or a wait the sweep can't rescue.
- nit: the settle and recovery_exhausted updates stamped updated_at with the wall clock, not the sweep's `now` -> fixed (8c3a596); the test no longer patches it.

## G8 (7cf7dc1)
Round 1 verdict: blockers or majors found. At-most-once link, wrong-person protection, the fallback, publish-job scoping, the filters and the migration checked clean.
- major: a tap whose timestamp was a numeric string or null failed the schema and was dropped with a 200, so lost for good -> fixed: numbers or digit strings, anything else means now; the fake sends string seconds on the changes envelope; tests for seconds, milliseconds, null and a tap over 24 hours old.
- minor: the start-failure logs printed the error, which can carry the instance id -> fixed: static messages (the comment start too).
- minor: a link send for an untapped event could mark it failed when the rule stopped -> fixed: the link only claims or fails once tapped; test.
- minor: test gaps -> added: another brand's or another account's published post, a tap after an uncertain button message, the private cap on the link, link restarts exhausted, JobView.replyTo.
- nit: a local TextField duplicated Field -> uses Field. nit: the link message's byte limit said characters -> fixed; test.
Round 2 (602cbfa) verdict: no blockers or majors. All 6 fixes confirmed; no findings.

## G9 (ed99b07)
Round 1 verdict: blockers or majors found.
- major: the legal proposals missed sentences they contradict ("never comments or messages", "does not read or send your direct messages", the token-use sentence, data deletion) and named a Terms section that doesn't exist -> fixed: each sentence quoted with its replacement, by the pages' real section names; Terms "Connected accounts and posting".
- major: the checklist turned the flag on only after approval, though the screencast and the reviewer need it on production (one global flag, no previews) -> fixed: the flag goes on before recording and stays on through review, with what non-role users would see and an allowlist option.
- major: subscribed_apps and comment replies on graph.facebook.com without Page permissions, and dev-mode webhooks for Instagram Testers, were stated as fact -> fixed: in "Not proven live", with what to add if they fail.
- minor: the checklist ignored the single webhook callback and the deploy order -> fixed: dev tunnel callback first, then deploy, then switch to glendy.ai.
- minor: screencast account count, the dedup masking the pause step, and where Change access returns -> fixed: three commenters, Allow replies from /replies.
- nits: "approved" config, rule shapes in the use-case text, the fake's subscription controls -> fixed.
Round 2 (3fb5b42) verdict: no blockers or majors. All 7 fixes confirmed.
- minor: README, wrangler.jsonc and auto-replies.md still said the flag stays off until approval -> fixed (94d4638): off until it is time to record, then on through review.
- minor: the legal proposals missed "How we use information", the "only as follows" sharing list, and the terms' permissions paragraph -> fixed (94d4638).

## Rebase onto main (#62: 0022_starter_styles, Analytics renamed Posts, Accounts button)
Round 1 (range-diff against backup/replies-before-rebase) verdict: blockers or majors found. Migrations byte-identical and chained after main's 0022; main's changes preserved; legal quotes still match.
- major: three verify-flow checks waited for the removed accounts strip ('5 accounts · 2 need you', '1 needs you', 'leave your analytics'), one from G2 and two left by #62 -> fixed in their commits (the Accounts button and its count, the new copy).
- minor: a schema comment still said migration 0022 -> 0023. nit: Manage accounts / Analytics in the branch's docs -> fixed.

## verify:flow fix for #62, Simplify, record:replies
Round 1 verdict: blockers or majors found. The verify-flow fix and the simplify commit: none.
- major (record:replies): .dev.vars copied to /tmp in plaintext -> kept in memory only. major: no SIGINT/SIGTERM cleanup -> handlers and a synchronous exit hook restore .dev.vars and kill the server group. major: stopServer threw ESRCH or hung; startServer didn't notice an early exit -> fixed.
- minor: flag regex, TIKTOK_PUBLISH_ENABLED preflight; nits: D1 scope, fakes inside try -> fixed.
Round 2 verdict: blockers or majors found.
- blocker: the new /login hydration wait used 'main button' and /login has no <main> -> 'button'.
- major: startServer could accept another server already on the port in its first instant -> refuses an occupied port, and waits for Vite's 'Local:' line.
- minor: stopServer cleared its handle before the exit, left a timer, didn't await after SIGKILL -> fixed.
Round 3 verdict: no blockers or majors. All fixes confirmed; no findings.

## Lead review follow-ups (reviewer: Gemini 4 Neon through the agy CLI, model gemini-4-neon-high, plan mode)

### 62a9b92 Webhook verify token: optional, so a deploy never waits for it
Round 1 verdict: no blockers or majors. Deploy config never requires the token (vite build output and .wrangler/deploy redirect checked).
- minor: the vite config customizer returned the base list too, and the plugin's merge concatenates arrays, so dev listed every required secret twice -> returns only the optional secret.
- nit: docs/dev-setup.md still described NOT_YET_REQUIRED the old way -> updated.

### 085cc99 Comments webhook: take the comment id from id or comment_id
Round 1 verdict: no blockers or majors. The zod transform drops a comment with neither id; downstream uses one id.
- minor: the fake's own-reply webhook ignored the comment's id field -> carried over. minor: the loop check under the Unified Login shape wasn't exercised -> test added. nit: an invalid id with a valid comment_id -> asserted dropped.

### 23211de Meta connect: an empty grant lookup keeps today's connect working
Round 1 verdict: no blockers or majors.
- minor: an empty debug_token list skipped /me/permissions -> it now falls through. minor: non-Platform errors were swallowed -> rethrown. minor: reply scopes duplicated -> one source (INSTAGRAM_REPLY_SCOPES in meta.ts, used by features.ts). minor: the fake's switches reset each other -> independent. minor: fallback tests -> added (both empty, debug_token empty only, debug_token down with /me/permissions empty). nit: double filter -> simplified.

### 0ef916f Reconnect keeps the union of grants; the picked features decide what is on
Round 1 verdict: blockers or majors found. All gates and legacy rows checked clean; featureChosen correlates in every query.
- major: the union carried stale comment and message scopes, so replies could read "on" with a token lacking them -> reply scopes are never carried over; only the latest grant turns them on; test.
- minor: a permission declined on a reconnect stays in the stored scopes (TikTok too) -> kept the uniform union the lead asked for; documented as a trade-off.
- minor: test gaps -> added (replies not carried, repliesGranted and syncTarget follow the picks). nits: parentheses on the SQL gates, merged imports, stale comments -> fixed.
Round 2 verdict: no blockers or majors.
- nit: the subscription marker didn't check the picked feature -> gated on it.

### b06dda7 Connect picker: only with comment auto-replies on
Round 1 verdict: blockers or majors found. Onboarding and the sheet's add buttons checked clean.
- major: a row not reconnectable with its own selection still opened a picker with the flag off (old view-only Instagram, Pages from before publishing), hiding main's one-click Reconnect -> with the flag off Reconnect asks for viewing and posting, as on main (reconnectAsk), so those rows show no picker; a one-choice picker starts on that choice.
- minor: /publish's reconnect link led to a hidden picker -> it asks for the default with the flag off. minor: the Posts empty state named Change access -> only when the sheet offers it. minor: tests -> legacy Page and Instagram reconnect, /publish, TikTok without posting.
Round 2 verdict: no blockers or majors.
- minor: the narrowing test passed explicit features -> it now drops a feature turned off. nit: picker init -> simplified.

### 48aeecb Flag off: no sweep, signed webhooks only, and the token's docs
Round 1 verdict: no blockers or majors.
- minor: the manual flag-off check in replies.md still mentioned the picker -> updated. nits: README's flag and token rows -> updated; the flag-off sweep test now seeds a disconnected straggler and a stuck call too.


## Permission states (macOS-style), Thomas's follow-up

### Flag on: a reconnect stores the latest grant

#### Round 1

### Findings

1. **nit** — [src/server/social/connections.ts:75-76](src/server/social/connections.ts#L75-L76) (and companion comments in [src/server/social/features.ts:112-116](src/server/social/features.ts#L112-L116) and [src/server/social/tokens.ts:80-82](src/server/social/tokens.ts#L80-L82))
   - **What is wrong:** The JSDoc comment on `finishConnect` still states unconditionally that a reconnected row's scopes become the union of the old and new grants, directly contradicting the new flag-gated logic 35 lines below (`L109-L115`). The JSDoc comments on `effectiveScopes` and `getAccessToken` carry the same stale "stored scopes keep every past grant" rationale.
   - **Failure scenario:** A future reader or contributor relying on the JSDoc assumes stored scopes never shrink on reconnect, misreasoning about token capabilities or the `off` vs. `ask`/`declined` switch states while `COMMENT_AUTO_REPLY_ENABLED` is on.
   - **Suggested fix:** Update the `finishConnect` JSDoc (and optionally the comments on `effectiveScopes` and `getAccessToken`) to state that stored scopes hold the latest grant while `COMMENT_AUTO_REPLY_ENABLED` is on (with `effectiveScopes`/`featureChosen` still gating locally switched-off features) and keep the union while the flag is off.

2. **nit** — [src/server/social/connections.test.ts:62-71](src/server/social/connections.test.ts#L62-L71)
   - **What is wrong:** The new flag-on unit test verifies the stored `social_connection.scopes` string after a partial reconnect, but doesn't assert the observable reader behavior (`grantedScopes`, `getAccessToken`, `syncTarget`) when a feature remains picked in `social_connection_feature` while its scope was unticked, nor that a second brand's connection to the same account keeps its own scopes.
   - **Failure scenario:** A regression in how a reader combines `scopes` and `social_connection_feature` for a declined feature on reconnect would only be caught by `scripts/verify-flow.ts` rather than fast unit tests.
   - **Suggested fix:** Extend the flag-on test in [src/server/social/connections.test.ts](src/server/social/connections.test.ts#L62-L71) to assert that `grantedScopes` excludes `video.publish` and `getAccessToken(..., ['video.publish'], 'publish')` rejects with `auth_invalid` even though `publish` is still picked, and optionally that a second brand's connection to the same account retains its grant.

### Verified Checks

- **Flag-off path:** In [src/server/social/connections.ts:112-115](src/server/social/connections.ts#L112-L115), when `commentAutoReplyEnabled()` is `false`, `carried` and `scopes` execute the exact prior union logic.
- **Single-token scope accuracy:** `connection_token` is keyed by `connectionId` and overwritten in the same `db.batch`. TikTok reports the new token's scopes (filtered to `requested`), and Meta's `metaExchangeCode` ([src/server/social/meta.ts:110-127](src/server/social/meta.ts#L110-L127)) falls back to all requested non-reply scopes when both lookups return nothing (reply scopes were already excluded from `carried`). Replacing `scopes` with `grant.scopes` never drops a scope the new token carries and prevents stale `off` (`allow: 'local'`) states after a reconnect replaces the token.
- **Readers:** `effectiveScopes`, `grantedScopes`, `viewGranted`, `repliesGranted`, `getAccessToken`, `syncTarget`, `listPublishTargets`, and `createPublishJob` all work cleanly with latest-grant storage while still respecting locally switched-off picks via `social_connection_feature`.
- **Multiple brands on the same account:** `finishConnect` scopes `live` to `(brandId, socialAccountId)` and each connection owns its own `social_connection` and `connection_token` row, so a narrower reconnect in one brand leaves another brand's connection and token intact.
- **Docs & tests:** [docs/design/connected-accounts.md:58-66](docs/design/connected-accounts.md#L58-L66), [src/server/social/connect.test.ts:153-162](src/server/social/connect.test.ts#L153-L162), and [scripts/verify-flow.ts](scripts/verify-flow.ts#L555-L561) are aligned with the change.

VERDICT: no blockers or majors

### Accounts: a switch per feature, macOS-style

#### Round 1

### Findings

#### 1. **major** — [src/server/social/accounts.ts:156-186](src/server/social/accounts.ts#L156-L186)
- **What is wrong:** `setFeature` performs an unsynchronized read-modify-write: it reads `picked` via `connectionFeatures`, checks `row.removable` in JS, and replaces every row in `social_connection_feature` via `savePicks` (`DELETE` all + `INSERT` full array). Concurrent `setFeature` calls (or a `setFeature` racing with `finishConnect`) clobber each other's updates, and two concurrent switch-offs can both pass the `removable` check.
- **Failure scenario:**
  1. An Instagram connection has `['view', 'publish', 'replies']`. Two parallel calls (two tabs, an MCP/API client, or rapid clicks before `disabled` commits) invoke `setFeature(..., 'publish', false)` and `setFeature(..., 'replies', false)`. Both read all 3 features, both return `{ ok: true }`, and the second `savePicks` overwrites the first — silently turning `'publish'` back on.
  2. A connection has `['view', 'publish']`. Concurrent `setFeature(..., 'view', false)` and `setFeature(..., 'publish', false)` both see `removable: true`, both return `{ ok: true }` instead of returning `last_feature` to the second caller, and the last writer leaves one feature on while both callers believe theirs succeeded.
  3. A local `setFeature` races with a `finishConnect` reconnect that declined a feature and overwrites the fresh picks with stale ones.
- **Suggested fix:** Replace `savePicks` with single-statement atomic SQL per action (like `markDisconnected` in [src/server/social/connections.ts:174-195](src/server/social/connections.ts#L174-L195)) while preserving the zero-picks invariant:
  - For `on: false`: if the connection has no rows yet (legacy), materialize `legacyFeatures` conditionally (`INSERT OR IGNORE` only when `NOT EXISTS (SELECT 1 FROM social_connection_feature WHERE connection_id = ?)`), then run `DELETE FROM social_connection_feature WHERE connection_id = ? AND feature = ? AND EXISTS (SELECT 1 FROM social_connection_feature WHERE connection_id = ? AND feature <> ?) AND EXISTS (SELECT 1 FROM social_connection WHERE id = ? AND status = 'active') RETURNING feature`. If nothing is deleted, distinguish already-off (`{ ok: true }`), inactive (`not_found`), or last pick (`last_feature`).
  - For `on: true` (`allow: 'local'`): `INSERT OR IGNORE` the single `(connectionId, feature)` row only when the connection is still `active` and still carries the feature's required scopes.

#### 2. **major** — [src/server/social/accounts.ts:166-175](src/server/social/accounts.ts#L166-L175)
- **What is wrong:** When locally switching `replies` back on (`row.allow === 'local'`), `savePicks` commits `'replies'` to `social_connection_feature` in one query, and `repliesSubscriptionPending: new Date()` is written in a separate `db.update` afterward (without checking `status = 'active'`). By contrast, `finishConnect` in [src/server/social/connections.ts:118-157](src/server/social/connections.ts#L118-L157) intentionally sets `repliesSubscriptionPending` and writes `social_connection_feature` in the **same `db.batch`** so a failure between them cannot leave replies looking confirmed.
- **Failure scenario:** The Worker crashes, times out, or hits a transient D1 error between `savePicks` (line 167) and the `db.update` (line 171). `'replies'` is now picked while `replies_subscription_pending` remains `NULL`, so `repliesState` ([src/server/replies/subscription.ts:64-68](src/server/replies/subscription.ts#L64-L68)) reports `'on'` even though `confirmRepliesSubscription` never ran, and `/replies` never offers "Try again".
- **Suggested fix:** Batch the `social_connection_feature` insert and `db.update(socialConnection).set({ repliesSubscriptionPending: now }).where(and(eq(socialConnection.id, connection.id), eq(socialConnection.status, 'active')))` into one `db.batch` before calling `confirmRepliesSubscription`.

#### 3. **major** — [src/server/social/features.ts:140-151](src/server/social/features.ts#L140-L151), [src/server/social/accounts.ts:156-178](src/server/social/accounts.ts#L156-L178)
- **What is wrong:** `accessOf` and `setFeature` use raw `picked` instead of filtering to `availableFeatures(platform)` (unlike `keptFeatures` in `startReconnect` at [src/server/social/accounts.ts:28-29](src/server/social/accounts.ts#L28-L29)). `removable` checks `picked.length > 1`, and `allow` / `startReconnect` check `[...new Set([...picked, feature])]` including features the platform no longer offers.
- **Failure scenario:** A brand's sole TikTok connection has `picked = ['view', 'publish']` (from when `TIKTOK_PUBLISH_ENABLED=true`), and `TIKTOK_PUBLISH_ENABLED` is later turned off (`availableFeatures('tiktok')` is `['view']`).
  1. `accessOf` sets `removable: true` on `'view'` because `picked.length === 2` — even though `'view'` is the only visible/offered switch. Turning `'view'` off writes `picked = ['publish']` (zero offered features).
  2. If `'view'` was not granted (declined or ask), `comboAvailable('tiktok', ['publish', 'view'])` is `false` because `'publish'` is disabled, so `allow` becomes `null` and `setFeature(..., 'view', true)` returns `unavailable` even though `['view']` is valid on TikTok. Because `last_tiktok` blocks disconnecting and `AccountsSheet` hides the picker (finding #5), the account cannot be recovered in the Accounts sheet.
- **Suggested fix:** In `accessOf` and `setFeature`, compute `const kept = picked.filter((f) => offered.includes(f))`. Compute `removable` as `chosen && kept.length > 1` and compute `allow` and `startReconnect`'s `features` from `[...new Set([...kept, feature])]`.

#### 4. **major** — [src/components/access.tsx:65-79](src/components/access.tsx#L65-L79)
- **What is wrong:**
  1. When `a.state === 'declined'` and `a.allow === null`, the ternary falls into the `<input type="checkbox" role="switch">` branch with `checked={a.state === 'on' || a.state === 'declined'}` — rendering the switch **checked (ON, blue)** next to amber copy that says `"{Platform} didn't allow this, so it's off."`. If `!a.removable`, it is a disabled **ON** switch next to `"it's off"`.
  2. When `a.state === 'declined'` and `a.allow === 'platform'`, only an `"Allow again"` button is rendered with no switch or button to turn the declined feature off, even though `setFeature(..., on: false)` supports unpicking it.
- **Failure scenario:**
  1. An Instagram connection has `['view', 'replies']` with `replies` declined, and `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` is unset (`allow === null`). The Accounts sheet shows `Manage comments` switched **ON** directly beside `"Instagram didn't allow this, so it's off."`.
  2. A user connects Instagram with `['view', 'publish']` and unticks `instagram_content_publish` on Meta's screen (`publish` is `declined`). The account permanently shows the amber warning and `"Accounts 1"` badge; if the user doesn't want publishing (or wants to enable `replies` when only `view,replies` has a config), there is no way in the UI to turn `publish` off.
- **Suggested fix:** Never pass `checked={true}` for `state === 'declined'` (`checked={a.state === 'on'}`). For `declined` rows, render `"Allow again"` when `a.allow` is set and a secondary `"Turn off"` action (calling `set(a.feature, false)`) when `a.removable` is true (or keep an off switch when `a.allow` is set plus a dismiss/turn-off control when `a.removable`).

#### 5. **major** — [src/components/accounts-sheet.tsx:255-268](src/components/accounts-sheet.tsx#L255-L268)
- **What is wrong:** The condition `account.access?.length && account.status === 'active'` renders `<AccessList>` and suppresses `<ConnectPicker summary="Reconnect: choose access" />` even when `account.reconnectable` is `false`. This breaks the contract documented in [docs/design/connected-accounts.md:76-77](docs/design/connected-accounts.md#L76-L77) (*"A connection whose own selection can't be asked for any more… keeps 'Reconnect: choose access', the picker."*).
- **Failure scenario:** An active Instagram connection has `features = ['view', 'replies']` with `view` declined (`health: 'missing_scopes'`), and `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` is later unset (`reconnectable: false`). The header `Reconnect` button is hidden (`account.reconnectable` is `false`), `<ConnectPicker>` is hidden (ternary takes `<AccessList>`), and `view`'s `allow` is `null` in `<AccessList>`. The row tells the user to reconnect, but offers no reconnect control at all.
- **Suggested fix:** Show `<ConnectPicker ... summary="Reconnect: choose access" />` whenever `!account.reconnectable` (e.g., render it alongside `<AccessList>`, or gate `<AccessList>` on `account.reconnectable` too).

#### 6. **minor** — [src/server/social/accounts.ts:80](src/server/social/accounts.ts#L80)
- **What is wrong:** `listAccounts` returns a populated `access` array (including `allow: 'local'` and `removable: true`) for `needs_reauth` and `revoked` connections, even though their tokens are deleted by trigger, `setFeature` rejects any `status !== 'active'` connection with `not_found`, and `AccountsSheet` has to guard on `account.status === 'active'`.
- **Failure scenario:** A headless/MCP client (or future locked screen) reads `listAccounts` for a `needs_reauth` connection, sees `allow: 'local'` and `removable: true`, calls `setFeature`, and gets `not_found`.
- **Suggested fix:** Return `access: commentAutoReplyEnabled() && row.status === 'active' ? accessOf(row.platform, features, granted) : null` in `listAccounts`.

#### 7. **minor** — [src/components/access.tsx:24-43](src/components/access.tsx#L24-L43)
- **What is wrong:**
  1. `useSwitchFeature` has no ref-based in-flight guard (`if (busy.current) return`); two events firing before React commits `disabled` (or two calls from a consumer of the exported hook) send concurrent `switchFeature` requests.
  2. Returning early on `window.location.assign(result.authorizeUrl)` (line 35) skips `setPending(null)`. On browser Back navigation restored from bfcache, `pending` stays non-null indefinitely.
- **Failure scenario:** A user switches `Manage comments` on, is redirected to Meta, decides not to continue, and presses the browser Back button. The page restores from bfcache with `pending === 'replies'`, leaving every switch on that account permanently disabled until a full reload.
- **Suggested fix:** Guard `set()` with a `useRef(false)` lock and reset both the ref and `pending` on `window` `pageshow` when `event.persisted` is true.

#### 8. **minor** — [src/components/access.tsx:56-83](src/components/access.tsx#L56-L83)
- **What is wrong:** Several accessibility gaps in `AccessList`:
  1. `"Allow again"` (line 66) has no feature name in its accessible name (`aria-label`), so two declined features produce duplicate `"Allow again"` buttons for screen readers.
  2. The `<input type="checkbox" role="switch">` (line 70) is not linked to `hint(platform, a)` via `aria-describedby`, so assistive tech does not announce that turning a feature on will redirect to the platform or why an unavailable switch is disabled.
  3. When a switch is disabled because `!a.removable`, there is no visible or programmatic explanation of why it cannot be turned off.
  4. Unlike `TiktokSettingsForm` ([src/components/publish-tiktok.tsx:173](src/components/publish-tiktok.tsx#L173)), the switch row isn't wrapped in a `<label>`, leaving the tap target at 36×20px (`h-5 w-9`) instead of the 44px mobile touch target used in [src/components/ui.tsx:28](src/components/ui.tsx#L28).
- **Failure scenario:** A screen-reader user toggles `"Manage comments"` without knowing it will navigate off-site to Meta, or encounters two indistinguishable `"Allow again"` buttons; a mobile user taps the feature label text and nothing happens.
- **Suggested fix:** Add `id`s (via `useId()`) to each hint and wire `aria-describedby` to the switch/button; add `aria-label={`Allow ${label} again`}` to the button; wrap switch rows in `<label>` so the whole row is tappable; and surface a short hint or description when `!a.removable`.

#### 9. **minor** — [src/server/social/connect.test.ts:312-344](src/server/social/connect.test.ts#L312-L344), [scripts/verify-flow.ts:1354-1360](scripts/verify-flow.ts#L1354-L1360)
- **What is wrong:**
  1. `connect.test.ts` does not test: `view` local switch-on calling `env.ACCOUNT_SYNC.create`, `replies` local switch-on setting `repliesSubscriptionPending` and confirming via Meta `subscribed_apps`, `unavailable` when a combo has no config, `setFeature` rejecting `needs_reauth` / `disconnected` / non-owned connections / Facebook Pages, legacy connections (0 rows in `social_connection_feature`) materializing rows on switch-off, or concurrent `setFeature` calls. Also line 341 (`expect(await access()).toEqual({})`) coalesces `list.accounts[0].access ?? []`, so it would still pass if `listAccounts` returned `[]` instead of `null` when the flag is off.
  2. `scripts/verify-flow.ts:1358` accepts either `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` or `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` for `@dana.studio`, which has `['view', 'publish']` picked, so dropping `publish` during reconnect would still pass.
- **Failure scenario:** Regressions in `startSync` on view switch-on, `confirmRepliesSubscription` on replies switch-on, `needs_reauth` or ownership enforcement, or `access: null` with the flag off would pass tests undetected.
- **Suggested fix:** Add targeted tests in `connect.test.ts` for each of those cases (including `expect(list.accounts[0].access).toBeNull()` with the flag off) and tighten `verify-flow.ts:1358` to assert `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` specifically.

#### 10. **nit** — [src/routes/_app/posts.tsx:203](src/routes/_app/posts.tsx#L203)
- **What is wrong:** Empty-state copy on `/posts` still instructs the user to `"Turn it on under Accounts, Change access"`, even though this commit replaced `"Change access"` with switches on active rows (fine if updated in the follow-up locked-screens commit in this PR).
- **Failure scenario:** With the flag on and `View posts` switched off, `/posts` refers to a `"Change access"` button that no longer exists in the Accounts sheet.
- **Suggested fix:** Update the copy alongside the locked-screens work in this PR.

*(Hard constraint check: with `COMMENT_AUTO_REPLY_ENABLED` off, `listAccounts` returns `access: null`, `setFeature` returns `not_found`, and `AccountsSheet` falls through to the existing `(combos.length > 1 || !account.reconnectable)` path unchanged — no behavioral change when the flag is off.)*

VERDICT: blockers or majors found

#### Round 2

### Findings

1. **blocker** — [accounts.ts](src/server/social/accounts.ts#L163-L166) (batched at [L170-L171](src/server/social/accounts.ts#L170-L171) and [L193-L194](src/server/social/accounts.ts#L193-L194))
   - **What is wrong:** `materialize` is constructed with `db.run(sql\`...\`)` (which returns a `SQLiteRaw` instance) and passed into `db.batch([...])`. In `drizzle-orm@0.45.4`, `SQLiteD1Session.batch()` ([session.js](node_modules/drizzle-orm/d1/session.js#L35-L44)) calls `preparedQuery.stmt.bind(...builtQuery.params)` whenever `builtQuery.params.length > 0`. Unlike query builders (`db.insert`/`db.update`/`db.delete`), `SQLiteRaw._prepare()` returns `this` ([raw.js](node_modules/drizzle-orm/sqlite-core/query-builders/raw.js#L21-L23)), which has no `.stmt` property. Unit tests miss this because [test-db.ts](src/server/db/test-db.ts#L39-L55) uses `drizzle-orm/sqlite-proxy` (`SQLiteRemoteSession.batch`), which never accesses `.stmt`.
   - **Failure scenario:** On Cloudflare Workers / Miniflare D1 (`src/server/db/client.ts`), every local switch-off or local switch-on in `setFeature` hits `preparedQuery.stmt.bind(...)` on `undefined` and throws `TypeError: Cannot read properties of undefined (reading 'bind')`. Every local toggle in the Accounts sheet (and `verify:flow` at [verify-flow.ts](scripts/verify-flow.ts#L1343)) fails with `"Couldn't change that. Try again."`.
   - **Suggested fix:** Build `materialize` with Drizzle's `SQLiteInsertBase` (whose `_prepare()` creates a real `D1PreparedQuery` with `.stmt`):
     ```ts
     const materialize = db
       .insert(socialConnectionFeature)
       .select(
         sql`SELECT ${id}, value FROM json_each(${JSON.stringify(picked)})
             WHERE NOT EXISTS (SELECT 1 FROM ${socialConnectionFeature} WHERE connection_id = ${id})`,
       )
       .onConflictDoNothing()
     ```
     (The `WHERE NOT EXISTS (...)` clause satisfies SQLite's UPSERT parser disambiguation before `ON CONFLICT DO NOTHING`.)

2. **minor** — [connect.test.ts](src/server/social/connect.test.ts#L348-L354)
   - **What is wrong:** The replies re-enable test manually clears `replies_subscription_pending = NULL` right before calling `set('replies', true)`, then only asserts that `replies_subscription_pending` is `null` afterward.
   - **Failure scenario:** If `setFeature` regressed and stopped setting `repliesSubscriptionPending` in the batch and stopped calling `confirmRepliesSubscription`, this test would still pass because the column was already `null` before the call.
   - **Suggested fix:** Exercise the real round-trip against `fake-meta`: clear subscriptions (`DELETE /__fake/subscriptions`) before `set('replies', true)` and assert `GET /__fake/subscriptions` records the account again, and/or trigger `POST /__fake/subscribed-apps?fail=1` once to assert `replies_subscription_pending` stays non-null when Meta fails.

3. **nit** — [features.ts](src/server/social/features.ts#L145)
   - **What is wrong:** `const kept = picked.filter((f) => offered.includes(f))` assumes `picked` is already deduplicated.
   - **Failure scenario:** A caller passing `['view', 'view']` would get `kept.length === 2`, causing `accessOf` to report `removable: true` for the sole feature.
   - **Suggested fix:** Write `const kept = offered.filter((f) => picked.includes(f))`, which deduplicates and preserves canonical order.

4. **nit** — [access.tsx](src/components/access.tsx#L94)
   - **What is wrong:** The declined row's `Turn off` button passes `disabled={pending !== null}` without disabled visual/cursor classes (`cursor-pointer disabled:cursor-not-allowed disabled:opacity-50`), unlike the adjacent `Allow again` button (`buttonClass`) and switches (`SWITCH`).
   - **Failure scenario:** While a switch request is in flight, `Turn off` looks interactive even though clicks are ignored.
   - **Suggested fix:** Add `cursor-pointer disabled:cursor-not-allowed disabled:opacity-50` to the `Turn off` button's `className`.

VERDICT: blockers or majors found

#### Round 3

### Findings

1. **[major] [scripts/verify-flow.ts:1338](scripts/verify-flow.ts#L1338-L1345) — Correlated outer column `c.id` inside a `FROM`-clause subquery is invalid SQLite**
   - **What is wrong:** `kimGrant()` queries:
     ```sql
     (select group_concat(feature, ',') from (select feature from social_connection_feature f where f.connection_id = c.id order by feature)) as features
     ```
     SQLite resolves subqueries in a `FROM` clause without an outer name context (it does not support correlated derived tables in `FROM`, even when nested inside a scalar subquery), so `c.id` is out of scope inside the inner `FROM (select ...)` subquery.
   - **Failure scenario:** Running `npm run verify:flow` executes `kimGrant()` via `wrangler d1 execute` right after toggling `Publish posts` off on `@dana.kim`. SQLite rejects the query at prepare time with `SQLITE_ERROR: no such column: c.id`, crashing the end-to-end verification run before checking the switches or any subsequent assertions.
   - **Suggested fix:** Use SQLite 3.44+'s aggregate `ORDER BY` syntax directly in the scalar subquery (supported by D1 / SQLite 3.45+):
     ```sql
     (select group_concat(feature, ',' order by feature) from social_connection_feature f where f.connection_id = c.id) as features
     ```

VERDICT: blockers or majors found

#### Round 4

### Findings

- **nit** — [scripts/verify-flow.ts](scripts/verify-flow.ts#L1338)
  - **What is wrong:** `kimGrant` relies on `ORDER BY feature` inside a nested `FROM` subquery to order the output of `group_concat(feature, ',')`. While SQLite accepts the correlated `c.id` reference and currently preserves the order here, SQLite does not formally guarantee that a subquery's `ORDER BY` survives query flattening into an outer aggregate.
  - **Failure scenario:** A future SQLite query-planner change in D1/workerd flattens the subquery and returns `'view,publish'` instead of `'publish,view'`, causing a spurious failure in `verify:flow`.
  - **Suggested fix:** Use SQLite 3.44+'s ordered-set syntax directly: `(select group_concat(feature, ',' order by feature) from social_connection_feature f where f.connection_id = c.id) as features`.

No blockers, majors, or minors found in commit `6ad8ecef36fc424cbe9597ca8fc2deb308537823`. With `COMMENT_AUTO_REPLY_ENABLED` off, `listAccounts` returns `access: null`, `setFeature` returns `not_found`, and [accounts-sheet.tsx](src/components/accounts-sheet.tsx#L255-L269) renders neither switches nor picker. With the flag on, `accessOf`, `setFeature` (atomic `db.batch` materialization, last-feature guard, idempotency, sync/subscription triggers), `switchFeature`, and `AccessList` match the headless-first architecture and macOS-style permission states.

VERDICT: no blockers or majors

### Locked screens: Posts, Publish and Auto replies say what to allow

#### Round 1

### Findings

1. **Major** — [src/components/replies.tsx:100-108](src/components/replies.tsx#L100-L108)
   - **What is wrong:** Two copy bugs in `RepliesAccount`:
     1. The `" Its N rules wait until then."` clause ([L104-L106](src/components/replies.tsx#L104-L106)) is rendered *before* the `account.replies === 'reconnect'` sentence ([L107](src/components/replies.tsx#L107)) with no trailing space, producing inverted phrasing and missing whitespace (`"Its 2 rules wait until then.Instagram access ended..."`).
     2. When `account.replies === 'off'` and `account.access?.allow === 'local'` (Meta still grants replies, user switched them off in glendy), [L100-L103](src/components/replies.tsx#L100-L103) only check `account.allowFeatures`. When `allowFeatures` is truthy, it says glendy *"needs permission"* even though Meta already granted it; when `allowFeatures` is `null` (because Meta's login config for `own + replies` is unavailable while the existing grant still holds replies scopes), it says *"Instagram can't give glendy comment replies with @name's current access yet. Change its switches on Posts, under Accounts."* right beside a working **Turn on replies** button ([L115-L116](src/components/replies.tsx#L115-L116)).
   - **Failure scenario:**
     - An Instagram account with 2 rules enters `needs_reauth`. `/replies` renders `" Its 2 rules wait until then.Instagram access ended. Reconnect @dana.studio and its replies pick up where they left off."`
     - An account connected with `['view', 'publish', 'replies']` has replies switched off in Accounts, and `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` is unset (while another replies config stays set). `account.access.allow` is `'local'` (rendering **Turn on replies**), while `account.allowFeatures` is `null` (rendering copy that tells the creator Instagram can't give replies and sends them away to `/posts`).
   - **Suggested fix:** Check `account.access?.allow === 'local'` first in the `account.replies === 'off'` branch (e.g. `` `Replies are switched off for ${name}.` ``), and move the `" Its … wait until then."` clause after the `account.replies === 'reconnect'` line.

2. **Major** — [src/routes/_app/publish.tsx:76-91](src/routes/_app/publish.tsx#L76-L91), [src/routes/_app/publish.tsx:118](src/routes/_app/publish.tsx#L118), [src/routes/_app/publish.tsx:148-163](src/routes/_app/publish.tsx#L148-L163), [src/routes/_app/publish.tsx:241-253](src/routes/_app/publish.tsx#L241-L253)
   - **What is wrong:** When the picker is on, `target.blocked === 'missing_scope'`, `target.access !== null`, and `target.access.allow === null` (the platform has no login config for `kept + publish`), `/publish` strands the user with no action and no explanation. `reconnect` is `false` because `target.access` is non-null (removing the previous fallback `<a href="/posts">Reconnect</a>`), `AllowPosting` returns `null`, and the row only shows `ACCESS_BLOCKED[target.access.state]` without pointing to Accounts (contrary to [docs/design/connected-accounts.md](docs/design/connected-accounts.md)). If every account is blocked, `locked` is `true` and the banner still tells the user *"Allow posting on an account below and this page opens up"* even when no button exists below.
   - **Failure scenario:** A creator connects Instagram with `['view', 'replies']` while `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` is unset (as in [src/server/social/connect.test.ts:236](src/server/social/connect.test.ts#L236)). On `/publish`, the composer is inert behind the locked banner, and the account row reads `Instagram · Posting not allowed yet` with no button, no link to `/posts`, and no instruction to change access under Accounts.
   - **Suggested fix:** When `target.blocked === 'missing_scope' && target.access && !target.access.allow`, note that the platform can't add posting with the account's current picks and render a `<Link to="/posts">` (e.g., `"Choose access"` / `"Accounts"`), matching `/posts` and `/replies`. If no account has `access?.allow` (or `reconnect`), adjust the locked banner copy so it doesn't promise an **Allow posting** button that isn't there.

3. **Major** — [src/routes/_app/publish.tsx:186-187](src/routes/_app/publish.tsx#L186-L187), [src/routes/_app/publish.tsx:236-240](src/routes/_app/publish.tsx#L236-L240)
   - **What is wrong:** `PublishPage` passes the OAuth return straight to `connectNotice(result.platform, result)`. Because **Allow posting** only runs on `status === 'active'` connections, a *successful* OAuth grant causes `finishConnect` ([src/server/social/connections.ts:159](src/server/social/connections.ts#L159)) to return `outcome: 'already_connected'` with `missing: []`, redirecting to `/publish?platform=…&error=already_connected&handle=…`. `connectNotice` ([src/components/connect-card.tsx:183-186](src/components/connect-card.tsx#L183-L186)) then renders `"@handle is already connected to this brand."` on every successful **Allow posting** flow.
   - **Failure scenario:** A creator with `@dana.cooks` (`['view']` only) clicks **Allow posting** on `/publish`, approves `video.publish` on TikTok, and returns to `/publish`. Instead of confirming posting is enabled, the top banner says `"@dana.cooks is already connected to this brand."`
   - **Suggested fix:** Add a `publishNotice(result, targets)` helper (like `repliesNotice` in [src/components/replies.tsx:35-58](src/components/replies.tsx#L35-L58)) that returns a `good` notice (e.g., `"Posting is on for @dana.cooks."`) when `result.error === 'already_connected'`, `!(result.missing?.length)`, and the matching target is now unblocked; fall back to `connectNotice` otherwise.

4. **Minor** — [src/routes/_app/publish.tsx:76-91](src/routes/_app/publish.tsx#L76-L91), [src/routes/_app/publish.tsx:120](src/routes/_app/publish.tsx#L120)
   - **What is wrong:** `AccountRow`'s `<li>` has no `aria-label` (unlike [src/components/accounts-sheet.tsx:221](src/components/accounts-sheet.tsx#L221) and [src/routes/_app/replies.index.tsx:54](src/routes/_app/replies.index.tsx#L54)), and `AllowPosting`'s button labels (`"Allow posting"` / `"Turn on"`) omit the account name (and `"Turn on"` omits what is being turned on).
   - **Failure scenario:** With two blocked accounts on `/publish`, a screen-reader user navigating buttons hears `"Allow posting, button"` and `"Turn on, button"` without knowing which account—or, for `"Turn on"`, which capability—the button controls.
   - **Suggested fix:** Add `aria-label={name}` on the `<li>` and pass `name` into `AllowPosting` for `aria-label={access.allow === 'local' ? `Turn on posting for ${name}` : `Allow posting for ${name}`}` (Playwright's non-exact `getByRole('button', { name: 'Allow posting' })` still matches).

5. **Minor** — [src/server/social/connect.ts:156](src/server/social/connect.ts#L156), [src/server/social/connect.ts:175](src/server/social/connect.ts#L175)
   - **What is wrong:** `missing` preserves the order of `row.features`, which `consumeOAuthState` ([src/server/social/connections.ts:43](src/server/social/connections.ts#L43)) reads from `oauth_state_feature` with no `ORDER BY` (coming back in SQLite PK alphabetical order: `'publish'`, `'replies'`, `'view'`) instead of the canonical `CONNECT_FEATURES` order (`['view', 'publish', 'replies']`) used elsewhere.
   - **Failure scenario:** When a user unticks both `view` and `publish`, `missing` is `['publish', 'view']`, rendering `"Publish posts and View posts"` instead of `"View posts and Publish posts"` and depending on SQLite's index scan order.
   - **Suggested fix:** Filter from `offered` (already in canonical order): `const missing = commentAutoReplyEnabled() ? offered.filter((f) => features.includes(f) && !hasFeature(platform, f, grant.scopes)) : []`.

6. **Minor** — [src/server/social/connect.test.ts:383-392](src/server/social/connect.test.ts#L383-L392)
   - **What is wrong:** Neither `connect.test.ts` nor `scripts/verify-flow.ts` exercises `returnTo: 'publish'` through `setFeature`/`startConnect` and `completeConnect`, leaving migration [drizzle/0030_return_to_publish.sql](drizzle/0030_return_to_publish.sql) and the `/publish` callback path untested.
   - **Failure scenario:** A broken `oauth_return_to` seed or `/publish` callback regression would pass both unit tests and `verify-flow`.
   - **Suggested fix:** In `connect.test.ts`, call `setFeature(dana, { brandId: 'b1', connectionId: ..., feature: 'publish', on: true, returnTo: 'publish' })` and complete the returned OAuth URL, asserting `completeConnect` returns `returnTo: 'publish'`.

7. **Nit** — [src/routes/_app/publish.tsx:276-319](src/routes/_app/publish.tsx#L276-L319)
   - **What is wrong:** Lines 277–318 were not indented when wrapped in `<div inert={locked} ...>`.
   - **Failure scenario:** None at runtime; minor readability friction.
   - **Suggested fix:** Indent lines 277–318 by two spaces.

*(Verified clean: flag-off behavior is unchanged across `completeConnect`, `connect-flow.ts`, `connectNotice`, `listPublishTargets`, `posts.tsx`, and `publish.tsx`; migration `0030_return_to_publish.sql` is purely additive, matches `0029_snapshot.json`'s `id`, and is safe on D1; headless-first boundaries are respected; `posts.tsx` account-to-connection matching is 1:1 per brand under `social_connection_brand_account_live`; `inert={locked}` is valid in React 19.2.)*

VERDICT: blockers or majors found

#### Round 2

### Findings

1. **major** — [src/components/replies.tsx:35-58](src/components/replies.tsx#L35-L58)
   - **What is wrong:** `repliesNotice` ignores `result.missing`. When `finishConnectRoute` redirects back to `/replies` with `missing=…`, `repliesNotice` switches solely on `account.replies` (`on`, `pending`, or `off` with `askedForReplies`) and drops any other picked feature that Meta did not grant.
   - **Failure scenario:** `@dana.studio` is connected with `['view', 'publish']`. The creator goes to `/replies` and clicks `Allow replies` (which asks Meta for `['view', 'publish', 'replies']`). On Meta's consent screen they leave comments and messages on, but untick `instagram_content_publish` (or `instagram_manage_insights`). Because the latest grant replaces stored scopes when `COMMENT_AUTO_REPLY_ENABLED` is on ([src/server/social/connections.ts:113-116](src/server/social/connections.ts#L113-L116)), posting is now revoked in glendy (`declined`). `completeConnect` returns `missing: ['publish']` and redirects to `/replies?platform=instagram&error=already_connected&handle=dana.studio&missing=publish`, but `repliesNotice` hits `case 'on'` and shows a green `"Replies are on for @dana.studio. Glendy is ready when the comments roll in."` banner—never saying that Instagram didn't give Publish posts (same omission in `case 'pending'`, and in `case 'off'` if another feature was unticked alongside replies).
   - **Suggested fix:** Export a small helper from [src/components/connect-card.tsx:169-174](src/components/connect-card.tsx#L169-L174) (e.g. `missingNotice(platform, result.missing)`) that formats `"<Platform> didn't give glendy …, so it's/they're off."`. In `repliesNotice`, when `missingNotice('instagram', result.missing)` is non-null: return `tone: 'warn'` with that sentence appended for `case 'on'` and `case 'pending'`, and for `case 'off'` with `askedForReplies` include any additional missing features (or delegate to `connectNotice('instagram', result)` when `missing` contains features beyond `'replies'`).

2. **minor** — [src/routes/_app/publish.tsx:107-112](src/routes/_app/publish.tsx#L107-L112)
   - **What is wrong:** `publishNotice` only inspects the first comma-separated entry (`result.handle?.split(',')[0]`) and only matches against `t.handle === handle`, ignoring `t.displayName`.
   - **Failure scenario:** (a) A brand has two Instagram accounts on the same Meta login (`@dana.studio`, already able to post, and `@dana.makes`, lacking posting). Clicking `Allow posting` on `@dana.makes` returns both already-connected accounts (`handle=dana.studio,dana.makes`); `publishNotice` only checks `[0]` and announces `"Posting is on for @dana.studio."`, omitting `@dana.makes`. (b) If an account has no `handle` (only `displayName`), [src/server/social/connect.ts:171](src/server/social/connect.ts#L171) puts `displayName` into `handle=…`, so `t.handle === handle` fails and falls back to `connectNotice`'s `"@<displayName> is already connected to this brand."`.
   - **Suggested fix:** Split all non-empty entries from `result.handle`, match targets by `t.platform === platform && (t.handle ?? t.displayName) === h && !t.blocked`, and format all matching `targetName(t)` values (e.g. `@a and @b`), falling back to `connectNotice` when none match.

3. **minor** — [src/routes/_app/posts.tsx:69](src/routes/_app/posts.tsx#L69), [src/routes/_app/posts.tsx:213](src/routes/_app/posts.tsx#L213), [src/components/accounts-sheet.tsx:117](src/components/accounts-sheet.tsx#L117)
   - **What is wrong:** `AllowButton` on the `/posts` locked screen uses `returnTo="app"`. When granting `View posts` succeeds on an existing connection, `finishConnectRoute` redirects to `/posts?platform=…&error=already_connected&handle=…`, which automatically opens `AccountsSheet` over `/posts` and displays `"@x is already connected to this brand."` via `connectNotice`.
   - **Failure scenario:** `@dana.makes` is connected with `['publish']` only, so `/posts` renders the locked card (`glendy can't see these posts yet`) with `Allow View posts`. The creator clicks it, approves on Meta, and lands back on `/posts`; instead of seeing the unlocked posts section, the Accounts sheet pops open telling them `"@dana.makes is already connected to this brand."`.
   - **Suggested fix:** Handle `already_connected` with no `missing` on `/posts` similarly to `publishNotice` (or show an inline notice when View posts is now on instead of popping open the sheet with an `"already connected"` message).

4. **nit** — [src/components/replies.tsx:100-110](src/components/replies.tsx#L100-L110)
   - **What is wrong:** When `account.replies === 'off'`, `account.access?.allow === 'local'`, and `account.rules.length > 0`, the paragraph reads `"Replies are switched off for @x. Its 2 rules wait until then."`—`"until then"` has no antecedent in the first sentence.
   - **Failure scenario:** A creator with existing rules switches Manage comments off in Accounts and opens `/replies`, reading the dangling `"until then"`.
   - **Suggested fix:** Use `"until replies are on"` in the waiting clause (or phrase the local-off sentence as `"Replies are switched off for ${name}. Turn them on and they'll pick up where they left off."`).

VERDICT: blockers or majors found

#### Round 3

### Findings

#### 1. **blocker** — [posts.tsx:69-90](src/routes/_app/posts.tsx#L69-L90)
- **What is wrong:** `viewing` treats *any* return to `/posts` with `error=already_connected` and no `missing` whose named account currently has `a.views === true` as a return from **Allow View posts** on a locked card, keeping `AccountsSheet` closed and rendering `"Glendy can see … now. Its posts are on their way."` Because `returnTo: 'app'` is shared by locked-card **Allow View posts**, every action in `AccountsSheet` (`+ Add …`, `Reconnect`, `AccessList` switches, `Change access`), and `/publish`'s flag-off `Reconnect` link, this fires for accounts whose `views` was already `true` before the OAuth trip—including when `COMMENT_AUTO_REPLY_ENABLED` is off.
- **Failure scenario:**
  1. **Flag off (hard constraint violation):** With `COMMENT_AUTO_REPLY_ENABLED` set to `"false"`, a user opens the Accounts sheet on `/posts` and clicks `+ Add a TikTok account` (or Instagram/Facebook) and picks an already-connected account, or clicks `Reconnect` on an active account from `/posts` or `/publish` (`return=app`). On `main` today, the callback redirects to `/posts?platform=...&error=already_connected&handle=...` and opens `AccountsSheet` with `"@handle is already connected to this brand."` With this commit, `viewing.length > 0`, so `AccountsSheet` stays closed and `/posts` renders a green banner `"Glendy can see @handle now. Its posts are on their way."` even though the flag is off and posts were already visible.
  2. **Flag on:** A user whose Instagram account already has **View posts** on opens `AccountsSheet` and flips **Publish posts** or **Manage comments** on (`AccessList` uses `returnTo: 'app'`), approves at Meta, and returns to `/posts?platform=instagram&error=already_connected&handle=dana.studio`. `a.views` is already `true`, so `AccountsSheet` stays closed and `/posts` falsely announces `"Glendy can see @dana.studio now. Its posts are on their way."` Similarly, re-adding an already-connected account from `AccountsSheet` shows that banner instead of `"already connected"`. If the user then clicks **Accounts**, the uncleared URL search params make `AccountsSheet` show `"@dana.studio is already connected to this brand."` while the green banner remains behind it.
- **Suggested fix:** Gate the inline viewing banner behind the picker flag and distinguish "View posts just turned on" from other `returnTo: 'app'` reconnects. For example, in `finishConnect` / `completeConnect` ([connections.ts](src/server/social/connections.ts#L96-L159), [connect.ts](src/server/social/connect.ts#L166-L176)), when `commentAutoReplyEnabled()` is on, compute whether `view` was not effectively granted before `finishConnect` and is now granted (or pass a distinct signal/return target for the locked card vs. the sheet) so flag-off returns are completely unchanged and flag-on switches for `publish`/`replies` or duplicate `+ Add …` still open `AccountsSheet`. Also avoid passing a `result` already handled by the inline banner into `AccountsSheet` (or clear the search params when the sheet opens).

#### 2. **minor** — [publish.tsx:107-114](src/routes/_app/publish.tsx#L107-L114)
- **What is wrong:** `publishNotice` requires `!result.missing` before matching unlocked targets. If the user grants posting on the consent screen but unticks another picked feature (e.g. `view` or `replies`), `publishNotice` falls through to `connectNotice`, omitting that posting is now on and telling the user to "Try again" on a page where that row no longer has a retry button.
- **Failure scenario:** User has Instagram `@dana.makes` (`view: on`, `publish: ask`), clicks **Allow posting** on `/publish`, approves `instagram_content_publish`, and unticks `instagram_manage_insights`. They return to `/publish?platform=instagram&error=already_connected&handle=dana.makes&missing=view`. `@dana.makes` is now selectable with no **Allow posting** button, but the notice only says `"Instagram didn't give Glendy View posts, so it's off. Try again and keep everything it lists switched on."`
- **Suggested fix:** Mirror `repliesNotice`: drop `&& !result.missing` from `names`, compute `const left = missingSentence(platform, result.missing, ['publish'])`, and when `posting.length > 0` return `{ tone: left ? 'warn' : 'good', text: \`Posting is on for ${formatted}.${left ? \` ${left}\` : ''}\` }`. When `publish` itself was unticked, `t.blocked` stays non-null so `posting` is empty and `connectNotice` still runs with its `"Try again"` guidance.

#### 3. **minor** — [posts.tsx:72](src/routes/_app/posts.tsx#L72), [posts.tsx:88](src/routes/_app/posts.tsx#L88)
- **What is wrong:** `result.handle?.split(',')` omits `.filter(Boolean)` (unlike `publishNotice`), so an empty `handle=` produces `['']` and matches any account where both `handle` and `displayName` are `null`. On line 88, `.join(' and ')` formats 3+ accounts as `"A and B and C"` instead of `"A, B and C"`, and lacks a fallback when both `handle` and `displayName` are `null`.
- **Failure scenario:** A callback with empty `handle=` and a nameless account renders `"Glendy can see  now."`; three returned accounts render `"@a and @b and @c"`.
- **Suggested fix:** Filter empty tokens with `.split(',').filter(Boolean)`, fall back to `PLATFORM[a.platform]` when both `handle` and `displayName` are null, and format lists of 3+ names with `, ` before the final ` and `.

VERDICT: blockers or majors found

#### Round 4

### Findings

1. **minor** — [connect-card.tsx:188-190](src/components/connect-card.tsx#L188-L190)
   - **What is wrong:** The `on` notice requires `result.handle` to be truthy (`on.length && result.error === 'already_connected' && result.handle`).
   - **Failure scenario:** If a reconnected account has both `handle` and `displayName` null (e.g., a TikTok account without `user.info.profile` and an empty `display_name`, where [connect.ts:173](src/server/social/connect.ts#L173) emits `name: ''`), `result.handle` is `''`, so `connectNotice` skips the `on` branch and falls through to `"That account is already connected to this brand."` (or the `missing`-only message) even though features were just turned on.
   - **Suggested fix:** Remove `&& result.handle` and omit the target phrase when empty, matching line 203:
     ```ts
     if (on.length && result.error === 'already_connected') {
       const who = result.handle ? ` for ${name(result.handle)}` : ''
       return { tone: left ? 'warn' : 'good', text: `${listed(on)} ${on.length > 1 ? 'are' : 'is'} on${who}.${left ? ` ${left}` : ''}` }
     }
     ```

2. **minor** — [replies.tsx:48-49](src/components/replies.tsx#L48-L49)
   - **What is wrong:** In `repliesNotice`, `case 'pending'` appends `${also}` when another picked feature was unticked (`left` is non-null), but leaves `tone` hardcoded to `'neutral'`, unlike `case 'on'` directly above it (line 47) which switches to `left ? 'warn' : 'good'`.
   - **Failure scenario:** A creator allows replies while unticking View posts, and Meta's webhook subscription call fails (`pending`). The notice warns that Instagram didn't give glendy View posts, but renders in muted gray (`neutral`) rather than amber (`warn`).
   - **Suggested fix:** Use `tone: left ? 'warn' : 'neutral'` in `case 'pending'`.

3. **nit** — [posts.tsx:210](src/routes/_app/posts.tsx#L210)
   - **What is wrong:** When `viewAccess.allow === 'local'` (`state === 'off'`, granted by the platform but switched off in glendy), the body text still says `"Allow View posts for {name}..."` directly above a `"Turn on View posts"` button.
   - **Failure scenario:** Minor copy mismatch after switching View posts off in Accounts and closing the sheet.
   - **Suggested fix:** Use `{viewAccess.allow === 'local' ? 'Turn on' : 'Allow'} View posts for {name}...`.

4. **nit** — [connect.test.ts:384-404](src/server/social/connect.test.ts#L384-L404)
   - **What is wrong:** `completeConnect`'s `on` result isn't directly tested for a legacy active connection (zero `social_connection_feature` rows, falling back to `legacyFeatures`) or a `needs_reauth` connection (treated as nothing on before with `outcome: 'connected'`).
   - **Failure scenario:** A future refactor of `finishConnect` ([connections.ts:111-113](src/server/social/connections.ts#L111-L113)) could regress legacy or `needs_reauth` `turnedOn` behavior without a test failing.
   - **Suggested fix:** Add assertions covering `on` (and `outcome`) after reconnecting both a legacy connection with no `social_connection_feature` rows and a `needs_reauth` connection.

VERDICT: no blockers or majors


## Dev tunnel host, and View posts always on with the Meta app configurations

#### Round 1 (both commits)

### Findings

1. **nit** — [docs/app-review/meta.md:264](docs/app-review/meta.md#L264) & [docs/design/auto-replies.md:44](docs/design/auto-replies.md#L44)
   - **What is wrong:** Both lines still say "the four comment configurations" / "the four comment login configurations" even though the two non-view comment configurations were removed (leaving two).
   - **Failure scenario:** During Meta dashboard troubleshooting or onboarding, someone looks for four comment configurations instead of the two that exist (`IG View Comments` and `IG View Publish Comments`).
   - **Suggested fix:** Change "four" to "two" in both places.

2. **nit** — [docs/design/connected-accounts.md:112-115](docs/design/connected-accounts.md#L112-L115)
   - **What is wrong:** The headless operations summary omits `required` from `listAccounts`'s `access` item fields (lists only `state`, `allow`, and `removable`) and omits `'required'` from `setFeature`'s error union (`not_found | last_feature | unavailable | rate_limited`).
   - **Failure scenario:** A headless/MCP client author implementing against the design doc misses the `required` boolean and fails to handle the `'required'` error code returned by `setFeature`.
   - **Suggested fix:** Update line 112 to `state`, `allow`, `required` and `removable`, and line 115 to `not_found | required | last_feature | unavailable | rate_limited`.

3. **nit** — [.claude/skills/verify/features/meta.md:9](.claude/skills/verify/features/meta.md#L9)
   - **What is wrong:** The sub-feature summary still describes the picker as "any non-empty selection", whereas line 17 was updated to note that Instagram always includes View posts.
   - **Failure scenario:** Someone reading the feature map assumes Instagram allows selecting `publish` or `replies` without `view`.
   - **Suggested fix:** Clarify line 9 to note that Instagram selections always include `view` (matching [src/lib/connect.ts:15](src/lib/connect.ts#L15)).

VERDICT: no blockers or majors
