# Glendy

Glendy is a creator's head of content and production partner. See `README.md` for setup, scripts, and deploys.

## Design

Glendy's mascot is a whimsical Cornflower Blue bean with two dark eyes and a tilted smile. It is also the in-app agent avatar. The app should feel the same way: warm, playful, and a little surprising, without getting in the creator's way.

These guidelines will change. Thomas refines them as the app grows, so treat them as current direction, not final rules.

### Whimsy and delight

Add moments of whimsy and delight where they fit. Use judgment. A flow does not need one by default. Good places:

- Microcopy with personality: empty states, button labels, confirmations, and onboarding steps.
- Mascot reactions in empty, loading, success, and error states.
- Small micro-interactions, such as the hover wiggle that `GlendyMark` already has.
- Celebrations at milestones, such as connecting an account or finishing onboarding.

### Guardrails

- Delight never blocks or slows a task. No extra clicks, forced waits, or animations that delay the next step.
- Respect `prefers-reduced-motion`. Gate animation with Tailwind's `motion-safe:` variant, as `GlendyMark` does.
- Keep it accessible. Decorative mascots get `alt=""`. A mascot that carries meaning gets real alt text. Playful copy still says plainly what happened.
- Errors are clear first and cute second. State what went wrong and what to do next, then add personality if there is room.
- Stay restrained. Use at most one moment per screen. Confetti goes on real milestones only.

### Mascot

- Use `GlendyMark` (the mascot alone) or `GlendyLogo` (mascot and wordmark, linked home) from `src/components/ui.tsx`.
- Do not redraw, trace, recolor, or approximate the character in SVG, CSS, or emoji. The source art is in `public/brand/`.
- New mascot poses or expressions are new brand assets. Ask Thomas for them instead of generating them.

### Palette

| Name            | Value      | In code                            |
| --------------- | ---------- | ---------------------------------- |
| Paper White     | white      | `bg-white` (page background)       |
| Ink Black       | near-black | `text-zinc-900` (body text)        |
| Cornflower Blue | `#548CFF`  | `brand-500`                        |

- Use the `brand-*` tokens in `src/styles.css` and Tailwind `zinc` neutrals. Do not hardcode hex values in components.
- `brand-500` on white is about 3.2:1 contrast. That is enough for borders, focus rings, icons, and large text, but not for body text or button labels. Use `brand-600` or darker for text and filled buttons.
