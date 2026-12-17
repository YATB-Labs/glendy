# Phase 1 Findings (Before Changes)

All recordings were captured against a local `vite dev` worker (`GLENDY_LOCAL_BINDINGS=1`, port 3143) with seeded D1 state and real MCP JSON-RPC calls. Recordings live in `.pr-artifacts/feat-agent-cursors/before/`.

## Summary of Suspected Bugs

| Suspected issue | Status | Evidence |
| --- | --- | --- |
| Multiple simultaneous pointers on batch `create_frame` | **Confirmed** | `b1-batch-spread.mp4` (`1.90s`: 7 simultaneous cursors), `b2-batch-auto.mp4` (`1.96s`: 7 cursors), `g-large-batch-40.mp4` (`1.88s`: 40 cursors) |
| All pointers identical ("glendy" / brand blue) regardless of MCP client | **Confirmed** | `f-multi-client.mp4` (`2.08s`): `claude-ai`, `ChatGPT`, and `Cursor` sessions all render identical brand-blue pointers & rings |
| Off-screen stale `landed` slot: replay + lingering working ring | **Confirmed** | `d-viewport-jump` initial run (`4.55s`): frame pushed off-screen at `1.17s` stayed `landed` and replayed from layer 0 with `ring-brand-500` when focused 3.4s later |
| Off-screen stale `landed` slot: viewport jump on later edit | **Confirmed** | `d-viewport-jump.mp4` (`7.10s` -> `8.16s`): editing a single frame at `(-2.5, 0)` while at 86% zoom on Slide 1 yanked the viewport to 15% empty canvas (`frameCount: 0`) because `(40, 15)` was still marked working |
| Panning away mid-animation restarts from layer 1 | **Confirmed** | `c-pan-mid-draw.mp4`: `layer: "2"` at `2.32s` -> panned away (`2.84s`, unmounted) -> panned back (`4.16s`, restarted at `layer: "0"`) |
| Parallel auto-placed `create_frame` overlap | **Confirmed** | `e-parallel-auto.mp4` (`1.88s`): two parallel calls committed rev 2 & rev 3 both at `{ x: 0, y: 1.28 }` (`overlap: true`), stacking completely on top of each other |
| Large batch (40 frames) breaks performance/behavior | **Not reproduced (works, no cap needed)** | `g-large-batch-40.mp4`: API took `17ms`, all 40 frames rendered and settled by `4.92s` without crashing or stalling |

## Additional Janky Behavior Observed

1. **Pointer name pills vanish at medium zoom (`NAMED_MIN_WIDTH = 160`):** In `f-multi-client.mp4` (`2.08s`), just 3 concurrent frames caused `follow-new-work` to zoom to 37% (`w: 150px`), which is under `160px`, hiding every agent's name pill (`text: ""`).
2. **Follow-new-work fits the union of *all* working frames, even huge spans:** In `d-viewport-jump.mp4`, fitting `(1.2, 0)` and `(40, 15)` hit `MIN_ZOOM` (15%) and centered on empty canvas between them so neither frame was even visible.
