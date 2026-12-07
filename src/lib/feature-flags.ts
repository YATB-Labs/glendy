export const FEATURE_FLAGS = {
  signIn: true,
  signUp: import.meta.env.DEV,
  tiktokPublish: { workerVar: 'TIKTOK_PUBLISH_ENABLED' },
  commentAutoReply: { posthogKey: 'comment-auto-reply', workerVar: 'COMMENT_AUTO_REPLY_ENABLED' },
} as const
