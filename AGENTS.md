# Glendy

Glendy is a creator's head of content and production partner. See `README.md` for setup, scripts, and deploys. Asked to deploy it to someone's own account? Follow "Instructions for coding agents" in `SELF_HOSTING.md`.

## Architecture: headless-first

A future MCP server and public API will drive every feature without the UI. Build each feature so a headless client can do everything the web app does.

### Rules

- **One operation per user action.** An operation is a function in `src/server/<domain>/` with a zod input schema and a typed result. It holds the business logic. A server function, an API route, and a future MCP tool are thin adapters that resolve the actor, parse input, call the operation, and map the result to their transport. Components and route loaders hold no business logic.
- **An explicit actor.** An operation takes the actor (today `{ userId }`; later an API or agent token) as an argument. It checks resource ownership itself, as `requireBrand(userId, brandId)` in `src/server/brands.ts` does. Only adapters read cookies, headers, or `getRequestHeaders()`.
- **Server-side state for multi-step flows.** OAuth connect, imports, and generation jobs keep their state in the database or a Workflow, with an id and a status that a client can read again. A headless client must be able to start, check, and resume them. Isolate browser-only steps, such as OAuth consent, behind an operation that returns a URL to hand off.
- **Machine-readable results.** Return stable ids and typed error codes (`{ ok: false, error: 'name_taken' }`, `ConnectError` in `src/lib/connect.ts`), not display strings. The UI maps codes to copy. Make an operation idempotent when a retry is plausible, such as a double submit or a retried webhook.
- **Reads go through operations too.** Every list a page shows is an operation that takes filters and returns data. No data is reachable only by rendering a page.

### Example: start a TikTok connect

Today `startTiktokConnect(request)` in `src/server/social/connect-flow.ts` reads the session and returns redirects itself. The target shape splits it:

```ts
// src/server/social/connect.ts: the operation. No Request, no cookies, no redirects.
export const startConnectInput = z.object({
  brandId: z.string(),
  platform: z.literal('tiktok'),
  returnTo: z.enum(OAUTH_RETURN_TOS),
})

export async function startConnect(actor: { userId: string }, input: z.infer<typeof startConnectInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false as const, error: 'not_found' as const }
  const state = await createOAuthState({ userId: actor.userId, ...input })
  return { ok: true as const, state, authorizeUrl: tiktokAuthorizeUrl(state, redirectUri()).toString() }
}

// src/routes/api/auth/tiktok.ts: the browser adapter redirects to authorizeUrl.
// A future MCP tool calls the same startConnect and gives authorizeUrl to the user to open.
// Both clients then read the connection and its import (lastSyncedAt) through operations.
```

### Enforcement and existing code

- ESLint blocks value imports of `#/server/db/*` and `drizzle-orm` in `src/routes`, `src/components`, and `src/lib`. Type-only imports are allowed.
- Some code predates these rules. The server functions in `src/server/onboarding.ts` contain their logic and read the session inside it. `connect-flow.ts` takes a `Request`. When you change such code, move it to the operation shape in the same PR.

## Cloudflare: one token

Glendy should deploy to any Cloudflare account with one API token. Thomas decided this on 2026-12-17, so that the app can ship as an open-source tool.

- Reach every Cloudflare product through a Worker binding in `wrangler.jsonc`: D1, R2, Workers AI, Images, Vectorize, Workflows, Durable Objects, Containers, email, Browser Rendering, rate limits. The deploy token creates them, and the running Worker needs no other Cloudflare credential.
- Don't add a Cloudflare API token, R2 S3 key, or other Cloudflare-issued secret to `secrets.required`. Don't call `api.cloudflare.com` from the app at runtime. For a short-lived URL, sign it with `signUntil` in `src/server/signing.ts`, as the MCP upload URLs do. Don't use R2 presigning. ESLint blocks `api.cloudflare.com` and `cloudflarestorage.com` URLs in `src`.
- If a feature has no binding and truly needs a token, say so in the PR and ask Thomas first.
- Current exceptions are `AI_GATEWAY_TOKEN` and the Turnstile widget keys. [#199](https://github.com/YATB-Labs/glendy/issues/199) tracks removing them and adding a one-token setup script. Don't add to the list.
- Keys for other providers (Google, TikTok, Meta, Apify, Stripe, PostHog) are out of scope.

## Nothing about one deployment in the code

This repository is meant to be public, and others deploy it.

- Never commit an account ID, database ID, domain, email address, app or configuration ID, or team name of a real deployment. A value that differs between deployments goes in `.env.example` and through `scripts/deploy-config.ts`.
- A secret every deployment needs goes in `secrets.required` in `wrangler.jsonc`. A secret of an optional integration goes in `scripts/optional-secrets.ts` and `src/optional-secrets.d.ts`, and the app must work without it.
- When you add a Cloudflare binding, an environment variable or a third-party service, update `SELF_HOSTING.md` in the same PR.

## Images live in R2, not in git

Thomas decided this on 2026-12-22. Never commit an image or graphic: a photo, screenshot, slide, illustration or video. This holds even when a task names a folder such as `public/`.

- Upload it to the `glendy-media` bucket under `site/`. The `/site/*` route serves it to the public with a one-year cache, so a changed image needs a new file name.
- A changelog entry's images go up with `npm run changelog:publish`. For any other, run `npx wrangler r2 object put glendy-media/site/<path> --file <file> --content-type <type> --remote` before the code that shows it goes live.
- When the app needs an image to run, add a script that fetches it for a new deployment, as `scripts/starter-styles-r2.ts` does, and say so in `SELF_HOSTING.md`.
- The exceptions are the files `npm run brand:assets` reads or writes, and the product icons in `public/agents/`. The images in `public/landing/`, `docs/design/` and `scripts/fixtures/` predate this rule. Don't add to them.
- Proof for a PR goes on the `pr-artifacts` branch, which never merges into `main`.

## Languages

Every word the web app shows comes from `src/i18n/locales`. `en/` is the source of truth: its files define the keys.

**Never translate in a feature, fix or refactor PR.** Write the English in `en/` and leave every other folder in `src/i18n/locales` alone. A separate localization workflow translates new messages and removes unused ones, in its own PR. Until then the app shows the English, and `npm run check` passes.

- Still put every string in `en/` and show it with `t` or `rich`, never hardcoded, so that the workflow can find it.
- When you change what a message means, its placeholders, or whether it takes a count, give it a new key and delete the old one from `en/`. Under the old key, other languages would keep the outdated words. A typo fix keeps its key.
- Only the localization workflow edits the other languages. `npm run i18n:gaps` lists what is missing or blank in each one, down to the plural form. The workflow is done when `npm run check:translations` passes: the same keys and placeholders in every language.

Blog posts and changelog entries are translated too, by the same workflow in its own PRs. Thomas decided this on 2026-12-24.

- **A feature, fix or refactor PR writes the English only**: `content/blog/<slug>.mdx`, or an entry for `npm run changelog:publish`. Leave the translations alone, also when you edit the English.
- A translation is `content/blog/<slug>/<lang>.mdx` or `content/changelog/<slug>/<lang>.md`. It changes the words and nothing else: `npm run check` fails when it drops or changes a block, heading level, link, image, component, code or a field such as `slug`.
- Its `sourceHash` names the English it was made from. `npm run content:source -- <blog|changelog> <slug>` prints the line. For an entry it also saves the English from the live feed as `en.md` beside the translations. Never edit that file by hand.
- `npm run -s content:gaps` lists what is missing or out of date, one `<lang> <blog|changelog> <slug> <missing|stale>` per line. A stale translation stays live and doesn't fail the check.
- On the blog, the changelog and the open metrics the URL picks the language: `/blog/<slug>` is English and `/es/blog/<slug>` Spanish, whatever the cookie says. Link to `/blog`, `/changelog` and `/open` with `Link` as usual, and the router adds the language (`src/i18n/urls.ts`). A link from there to any other page needs `reloadDocument`, because that page is in the visitor's own language.
- A post without a translation shows in English at `/es/blog/<slug>`, with `noindex` and the English page as its canonical. Mark such words with `wordsIn` from `src/i18n/resolve.ts`.

How to write the code:

- In a component, `const { t, rich, locale } = useI18n()` from `#/i18n/react`. In a route's `head`, take it from the match: `head: ({ match: { context: { i18n: { t } } } }) => …`. In a helper, take `t` as an argument. Never keep a `t` or a locale in a module variable: one Worker serves many visitors at once.
- `t('calendar.empty')`, `t('calendar.by', { name })`, and for a count `{ one: '{count} post', other: '{count} posts' }` with `t('calendar.posts', { count })`. For words with an element inside, write `'Read the <link>terms</link>'` and call `rich('x.terms', { link: (words) => <a href="/terms">{words}</a> })`. Never build a sentence from parts: word order differs between languages.
- Map a code or a status to its words with a table of keys: `const COPY = { denied: 'accounts.denied' } as const satisfies Record<ConnectError, PlainKey>`, then `t(COPY[error])`.
- Format dates and numbers with `locale`: `new Intl.DateTimeFormat(locale, …)`. It keeps the Gregorian calendar and the digits 0-9 in every language. `lang` is the plain code.
- A name that is the same in every language stays in the code as `{'TikTok'}`. Import `siteConfig.name` for the product's own name, in the locale files too.
- English on purpose: the legal pages, prompts and tool text written for an AI model, and the text placed on slides.
- The layout follows the language's direction. Use logical classes (`ms-`, `pe-`, `start-`, `text-end`, `rounded-ss-`), which ESLint requires.
  - A picture must not mirror: a slide, the editor's canvas, a timeline, a mock-up. Put `dir="ltr"` on it.
  - An arrow or chevron that means back or forward gets `rtl:-scale-x-100`. A `translate-x`, `rotate` or `origin` needs its own `rtl:` class.
  - Arrow keys go through `rowStep(key, element)` and drags through `isRtl(element)`, both in `src/lib/direction.ts`.
  - Wrap a handle or a name that stands alone in `<bdi>`, and put `dir="auto"` on a paragraph that a person or an AI wrote, such as a caption. `t` and `rich` already isolate their values. Join names with `list`, not `Intl.ListFormat`.
- To add a language, in a PR of its own, add its entry (with its `dir`) to `src/i18n/config.ts`, its folder in `src/i18n/locales`, and its loader in `src/i18n/catalogs.ts`. A count needs every form of `Intl.PluralRules` that the language uses. If Chrome has no dates for it (`Intl.DateTimeFormat.supportedLocalesOf`), add `intl: 'en'`. A script that stacks its marks also goes in the `:lang()` list in `src/styles.css`.

## Design

Glendy's mascot is a whimsical Cornflower Blue bean with two dark eyes and a tilted smile. The app should feel the same way: warm, playful, and a little surprising, without getting in the creator's way.

These guidelines will change. Thomas refines them as the app grows, so treat them as current direction, not final rules.

### Whimsy and delight

Add moments of whimsy and delight where they fit. Use judgment. A flow does not need one by default. Good places:

- Mascot reactions in empty, loading, success, and error states.
- Small micro-interactions, such as the hover wiggle that `GlendyMark` already has.
- Celebrations at milestones, such as connecting an account or finishing onboarding.

### Guardrails

- Delight never blocks or slows a task. No extra clicks, forced waits, or animations that delay the next step.
- Respect `prefers-reduced-motion`. Gate animation with Tailwind's `motion-safe:` variant, as `GlendyMark` does.
- Keep it accessible. Decorative mascots get `alt=""`. A mascot that carries meaning gets real alt text.
- Errors state what went wrong and what to do next.
- Stay restrained. Use at most one moment per screen. Confetti goes on real milestones only.

### Copy voice: professional for now

- Write UI copy in a plain, professional SaaS voice: no slang, jokes, or in-character lines, even when the mascot is the one speaking. The whimsy comes from the mascot, motion, and visuals.
- A later workstream will add a setting that switches the whole app to a playful Gen Z voice. Until it exists, don't write playful copy.

### Copy: let the UI explain itself

- Lean on flows creators already know from modern apps, so they can find their way without reading. If a screen needs text to explain how it works, the UX is not clear enough yet. Fix the flow first.
- Cut explainer and subtitle text. Headings are fine. Avoid subheadings unless they say something the screen cannot show.
- Some features are confusing and do need words. Keep that copy short and put it where the question comes up, such as a field hint or an empty state, not in a block at the top of the screen.
- Errors still say what went wrong and what to do next, as Guardrails says.

### Name

- Write the brand name as `siteConfig.name` from `src/lib/site.ts`, so it lives in one place.

### Mascot

- Use `GlendyMark` from `src/components/glendy-mark.tsx` for the mascot alone, or `GlendyLogo` from `src/components/ui.tsx` for the mascot and wordmark, linked home. Pick a `mood` for the moment: `idle`, `thinking` (also for loading), `curious` (a question the creator may have), `convinced` (its answer), `happy`, or `error`.
- The mascot is code. `src/lib/mascot.ts` holds its outline, eyes, and smile, traced from the source art in `public/brand/glendy-1024.png`, its eyebrows, which only `curious` and `convinced` show, and the poses each mood moves through. Do not draw the character any other way, in SVG, CSS, or emoji.
- A new mood or animation is a pose built from the existing parameters (squash, lean, hop, a morph into the circle, star, or rounded rectangle, glance, blink, smile, eyebrows). A new feature, such as a different eye shape, a new limb, a new shape to morph into, or a changed outline, is a new brand asset. Ask Thomas for it.
- The favicons, touch and Android icons, and `og-image.png` are generated. After changing the geometry, the brand color, or the name or tagline, run `npm run brand:assets`. It stops if the geometry no longer traces the source art.

### Palette

| Name            | Value      | In code                            |
| --------------- | ---------- | ---------------------------------- |
| Paper White     | white      | `bg-white` (page background)       |
| Ink Black       | near-black | `text-zinc-900` (body text)        |
| Cornflower Blue | `#548CFF`  | `brand-500`                        |

- Use the `brand-*` tokens in `src/styles.css` and Tailwind `zinc` neutrals. Do not hardcode hex values in components.
- `brand-500` on white is about 3.2:1 contrast. That is enough for borders, focus rings, icons, and large text, but not for body text or button labels. Use `brand-600` or darker for text and filled buttons.

### Shape

- Soft and round, like the mascot. Buttons and single-line inputs are pills, panels use large radii, and `src/styles.css` sets a softer radius scale than Tailwind's default.
- Use the primitives in `src/components/ui.tsx`: `Button`, or `buttonClass()` for a link styled as a button, plus `Field`, `INPUT`, `TEXTAREA`, `CARD`, and `Picker` for every dropdown (`compact` and `hideLabel` for toolbars and filters). Never use a native `<select>`; ESLint blocks it in `src`. Do not hand-roll button, input, or card classes in a screen. When the design system has a component for something, use it instead of the browser's default.
