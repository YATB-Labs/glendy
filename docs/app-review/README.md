# App review

Glendy's TikTok and Meta apps need review before real creators can connect and post. This folder lists what each app requests and why, and gives the demo screencast steps per platform.

- [tiktok.md](tiktok.md): the TikTok app, the Direct Post UX rules and the demo video.
- [meta.md](meta.md): the Meta app, Instagram and Facebook Page publishing, and screencasts A and B.

## Scopes and permissions per app

| App | Request in review |
| --- | --- |
| TikTok, Glendy (`awd7nfrsdnpme3qy`) | Login Kit: `user.info.basic`, `user.info.profile`, `user.info.stats`. Display API: `video.list`. Content Posting API with Direct Post: `video.publish`, `video.upload`. Until approval, production runs on the Glendy Dev sandbox key. |
| Meta, Glendy (`1158787256848622`) | `instagram_basic`, `instagram_content_publish`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`. Nothing else: the login configurations request exactly these. |

## Where it lives in the code

The publish page is `/publish` (`src/routes/app_.publish.tsx`). Every action on it is an operation in `src/server/publish/` that a headless client can call. Those operations are `startUpload`, `uploadPart`, `completeUpload`, `listPublishTargets`, `getTiktokCreator`, `mediaFromExport`, `createPublishJob`, `getPublishJob` and `listPublishJobs`. Each post is a `publish_job` row, with its files in order in `publish_job_media`: one file is a post, and more than one is a carousel for a platform that takes it (`Publisher.maxItems`; today only Instagram, up to 20). `mediaFromExport` turns the slides of a finished carousel export into media to post. The `glendy-publish` Workflow moves the row through `queued`, `uploading`, `processing` and `published`. It ends `failed` when the platform has no post, and `unconfirmed` when it may have one.
