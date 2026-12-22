export const FEATURE_FLAGS = {
  signIn: true,
  // A build variable: closed on a deployment that doesn't set it.
  signUp: import.meta.env.DEV || import.meta.env.VITE_PUBLIC_SIGN_UP_ENABLED === 'true',
  tiktokPublish: { workerVar: 'TIKTOK_PUBLISH_ENABLED' },
  tiktokDirectPostAudited: { workerVar: 'TIKTOK_DIRECT_POST_AUDITED' },
  // Off at launch: Convert hands the video to the creator's own agent. On: Glendy's built-in agent drafts and chats.
  glendyAgent: { workerVar: 'GLENDY_AGENT_ENABLED' },
  commentAutoReply: { posthogKey: 'comment-auto-reply', workerVar: 'COMMENT_AUTO_REPLY_ENABLED' },
  billing: { workerVar: 'BILLING_ENABLED' },
  aiWallet: { workerVar: 'AI_WALLET_ENABLED' },
  byom: { workerVar: 'BYOM_ENABLED' },
} as const
