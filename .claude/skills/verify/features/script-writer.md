# Script Writer

On `/script-writer` (labelled **Script Writer** in the sidebar, right after Analytics) a creator keeps workspaces. A workspace has a Posts panel on the left and chats on the right. This first slice is the shell: workspaces and chats can be created, renamed, switched and deleted, while adding posts and sending messages are shown but not wired yet.

## Sub-features

- Operations in `src/server/script-writer/workspaces.ts` (`listWorkspaces`, `createWorkspace`, `renameWorkspace`, `deleteWorkspace`, `getWorkspaceView`) and `chats.ts` (`createChat`, `renameChat`, `deleteChat`); `functions.ts` holds the server functions the pages call. All are brand-scoped through `ownedBrand` / the workspace's brand owner. Creates take a client uuid, so a double submit is one row.
- Tables (`drizzle/0017_script_writer.sql`): `script_workspace`, `script_source` (exactly one of `post_id` / `media_id`), `script_piece`, `script_breakdown`, `script_chat`, `script_message`, plus the lookup tables `script_name_source`, `script_source_origin`, `script_source_status`, `script_breakdown_status`, `script_message_role`. Nothing writes sources, pieces, breakdowns or messages yet; the harness inserts them in D1 to show the cards and the transcript.
- Names: a null workspace name shows "Untitled workspace"; a null chat title shows "Chat N", N by creation order (ties broken by `rowid`). Any rename, clearing included, sets `name_source` / `title_source` to `user`.
- The open chat is the `?chat=` search param. An unknown or missing one opens the most recently used chat.
- Posts panel width: 280 to 640px, default 336, the chat keeps 448px. Arrow keys step 16px (Shift 64), Home and End jump, a double click resets. Saved in the `glendy-posts-width` cookie (Path=/, one year, SameSite=Lax), which `fetchWorkspaceView` reads so the server draws the page at that width. Below `lg` the panels stack and there is no handle. "Hide posts" collapses the panel to a rail.
- Pages: `src/routes/_app/script-writer.index.tsx`, `script-writer.$workspaceId.tsx`; `src/components/script-writer.tsx` draws both. Shared copy and width math are in `src/lib/script-writer.ts`.

## How to get to it (user POV)

Finish onboarding, then open **Script Writer** in the sidebar.

## Driving it

`npm run verify:script-writer` (Chrome, its own `vite dev` on the `BETTER_AUTH_URL` port). It signs up a fresh user, fills the About you and Brand steps, and marks onboarding complete in D1. At 1280px: the sidebar order and active state; the empty list; New workspace (one unnamed row in D1); the disabled link field, Upload and Send (Send saves nothing); renaming with Enter and Escape; the panel width by keys, Home/End, a mouse drag, the cookie's attributes, the server-rendered `--posts-width` after a reload, double-click reset, and collapse; two new chats, the switcher's recency order and search, rename, `?chat=` on load and an unknown `?chat=`; seeded messages and a seeded post card; deleting a chat (Keep it, then Delete chat); an unknown workspace id; the list card's counts; deleting the workspace (cascades checked in D1, the shared source kept). At 390px it creates, renames, switches, renames a chat, collapses and deletes again. Pass looks like `verify-script-writer passed: 55 checks`.

`VERIFY_MEDIA=<dir>` sets where it writes a numbered screenshot of each state, plus `desktop` and `phone` recordings as `.webm`, `.mp4` and `.gif` (default `$TMPDIR/glendy-verify/script-writer-<timestamp>`, outside the repo). `VERIFY_VITE_CONFIG=<file>` starts vite with another config, such as a copy of `vite.config.ts` with `remoteBindings: false` in the `cloudflare()` options when there is no `CLOUDFLARE_API_TOKEN` (the AI binding is remote; this feature doesn't call it).
