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
