import { env } from 'cloudflare:workers'
import { FEATURE_FLAGS } from '#/lib/feature-flags'

/** Whether Glendy's built-in agent is on. Off, Convert hands the video to the creator's own agent. */
export const glendyAgentEnabled = () => String(env[FEATURE_FLAGS.glendyAgent.workerVar]) === 'true'
