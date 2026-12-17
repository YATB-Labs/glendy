import { describe, expect, it } from 'vitest'
import { PRODUCTION_CONFIG, readWranglerConfig, YATB_ACCOUNT_ID } from './wrangler-config.ts'

describe('wrangler.jsonc', () => {
  it('names the account that owns the gateway as the Worker account', () => {
    expect(readWranglerConfig(PRODUCTION_CONFIG, YATB_ACCOUNT_ID).vars?.AI_GATEWAY_ACCOUNT_ID).toBe(YATB_ACCOUNT_ID)
  })
})
