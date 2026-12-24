// Who may send auto replies without the "sent with glendy.ai" watermark (docs/design/auto-replies.md, "Watermark"):
// the rule editor, saving a rule and every send ask here, so a lapsed add-on brings the watermark back at the next send.
import { isAutoReplyAddonEntitled } from '#/server/billing/call-plan'
import { billingEnabled } from '#/server/billing/flags'

/** A brand may turn the watermark off with the auto-reply add-on, or always while billing is off (self-hosted). */
export const canRemoveReplyWatermark = async (brandId: string, nowMs = Date.now()): Promise<boolean> =>
  !billingEnabled() || isAutoReplyAddonEntitled(brandId, nowMs)
