export const FEATURE_FLAGS = {
  signIn: true,
  // Open unless the build variable closes it, for a deployment whose owner already has an account.
  signUp: import.meta.env.VITE_PUBLIC_SIGN_UP_ENABLED !== 'false',
  tiktokPublish: { workerVar: 'TIKTOK_PUBLISH_ENABLED' },
  tiktokDirectPostAudited: { workerVar: 'TIKTOK_DIRECT_POST_AUDITED' },
  youtubeConnect: { posthogKey: 'youtube-connect', workerVar: 'YOUTUBE_CONNECT_ENABLED' },
  // Off at launch: Convert hands the video to the creator's own agent. On: Glendy's built-in agent drafts and chats.
  glendyAgent: { workerVar: 'GLENDY_AGENT_ENABLED' },
  commentAutoReply: { posthogKey: 'comment-auto-reply', workerVar: 'COMMENT_AUTO_REPLY_ENABLED' },
  // Video projects: /videos, while it is being built.
  videoEditing: { posthogKey: 'video-editing', workerVar: 'VIDEO_EDITING_ENABLED' },
  billing: { workerVar: 'BILLING_ENABLED' },
} as const
