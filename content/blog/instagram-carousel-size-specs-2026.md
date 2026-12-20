---
title: "Instagram carousel size and specs for 2026 (1080×1350 and more)"
description: "Use 1080×1350 (4:5). Instagram keeps carousel photos at full resolution from 1.91:1 to 3:4 at 1080 px wide, allows up to 20 slides, and uses one ratio for all."
slug: instagram-carousel-size-specs-2026
publishedAt: 2026-12-20
updatedAt: 2026-12-20
author: Thomas Kim
category: specs
featured: false
tags: [instagram, carousels, specs, aspect-ratio]
ogImage: /og-image.png
tldr: "The safest Instagram carousel size is 1080×1350 pixels, a 4:5 portrait ratio. Instagram keeps photos at full resolution when they are 1080 pixels wide with a ratio between 1.91:1 and 3:4, which makes 1080×1440 the tallest supported size. A carousel holds up to 20 photos and videos, and one orientation applies to every slide."
faq:
  - question: "What is the best size for an Instagram carousel?"
    answer: "1080×1350 pixels, a 4:5 portrait ratio, is the safest choice. It sits inside the 1.91:1 to 3:4 range that Instagram keeps at full resolution, and it fills more of the feed than a square post."
  - question: "Does Instagram support 3:4 (1080×1440) carousels now?"
    answer: "Yes. The Instagram Help Center says photos keep their original resolution when the ratio is between 1.91:1 and 3:4, which means 1080 pixels wide and up to 1440 pixels tall. Tools that publish through Meta's API may handle 3:4 differently, so preview the post before you rely on it."
  - question: "Can I mix portrait and square slides in one carousel?"
    answer: "No. The Instagram Help Center says the orientation you choose (square, portrait, or landscape) affects all of the photos or videos in your post, and you can't select a different orientation for each one. Slides in another shape are cropped to fit."
  - question: "How many slides can an Instagram carousel have?"
    answer: "Up to 20 photos and videos in a single post. You can mix photos and videos in any combination."
  - question: "What happens if my image is larger than 1080 pixels wide?"
    answer: "Instagram sizes it down to a width of 1080 pixels. Photos narrower than 320 pixels are enlarged to 320 pixels wide, and photos in an unsupported ratio are cropped to fit a supported one."
draft: false
---

Make Instagram carousel slides 1080×1350 pixels, a 4:5 portrait ratio. Instagram keeps photos at full resolution when they are 1080 pixels wide with a ratio between 1.91:1 and 3:4, so the full supported range runs from 1080×566 to 1080×1440. A carousel holds up to 20 photos and videos, and every slide uses the same orientation.

## What size should an Instagram carousel be?

Instagram's Help Center says it uploads photos ["up to a width of 1080 pixels"](https://help.instagram.com/1631821640426723). It keeps a photo at its original resolution when the aspect ratio is between 1.91:1 and 3:4, which the Help Center spells out as "a width of 1080 pixels with a height between 566 and 1440 pixels."

| Ratio | Pixel size | Shape | Notes |
| --- | --- | --- | --- |
| 4:5 | 1080×1350 | Portrait | The common default. Fits the supported range with room to spare |
| 3:4 | 1080×1440 | Portrait | The tallest ratio Instagram keeps at full resolution |
| 1:1 | 1080×1080 | Square | The default crop for carousels published through Meta's API |
| 1.91:1 | 1080×566 | Landscape | The widest ratio Instagram keeps at full resolution |
| 9:16 | 1080×1920 | Vertical video | Supported for reels, not for carousel photos. Instagram crops it |

### Is 3:4 (1080×1440) supported now?

Yes, in the Instagram app. The [Help Center](https://help.instagram.com/1631821640426723) lists 3:4 as the upper end of the supported range and tells you to upload "a photo with a width of at least 1080 pixels with an aspect ratio between 1.91:1 and 3:4."

Scheduling tools are a separate case. Tools that publish through Meta's Content Publishing API follow its rules, and its documentation says ["carousel images are all cropped based on the first image in the carousel, with the default being a 1:1 aspect ratio."](https://developers.facebook.com/docs/instagram-platform/content-publishing/) If you schedule 3:4 slides, check a preview before you rely on them.

### Why is 1080×1350 still the safe default?

A 4:5 slide sits inside the supported range without depending on the newer 3:4 support, so it is the lower-risk choice when you also post through scheduling tools. It is taller than a square, so it takes up more of the screen in the feed. Pick 3:4 if you post from the Instagram app and want the extra height. glendy, a tool that turns videos into carousels, exports slides at 1080×1350.

## How many slides can an Instagram carousel have?

Up to 20. The Help Center says you can [share up to 20 photos and videos as a single post](https://help.instagram.com/269314186824048). You can mix photos and videos in any combination. Meta's API has the same cap: ["Carousels are limited to 20 images, videos, or a mix of the two,"](https://developers.facebook.com/docs/instagram-platform/content-publishing/) and a carousel counts as a single post toward the API's publishing limits.

For comparison, a TikTok photo post can hold [up to 35 photos](https://www.tiktok.com/support/faq_detail?id=7581826684085606968). If you move a TikTok photo post to Instagram, choose 20.

## Do all carousel slides have to be the same size?

They all end up the same shape. The Help Center says ["the orientation you choose (square, portrait or landscape) affects all of the photos or videos in your post"](https://help.instagram.com/269314186824048) and that you can't pick a different orientation for each slide. When you create the post, you can drag each photo to adjust how it fits in the frame before you post.

Design every slide at the same pixel size. Then nothing gets cropped, and you don't have to reposition slides one by one.

## What happens if you upload the wrong size?

Instagram resizes or crops it, according to the [Help Center](https://help.instagram.com/1631821640426723):

- **Wider than 1080 pixels.** Instagram sizes the photo down to 1080 pixels wide.
- **Narrower than 320 pixels.** Instagram enlarges the photo to 320 pixels wide.
- **Ratio outside 1.91:1 to 3:4.** Instagram crops the photo to fit a supported ratio.

Exporting at exactly 1080 pixels wide avoids the first two cases. Choosing 4:5 or 3:4 avoids the third.

## What are the specs for videos inside a carousel?

A carousel can mix videos with photos, but the Help Center says [videos in carousels are not considered reels](https://help.instagram.com/269314186824048). They do not show up in the Reels tab or have reels features. The Help Center also notes that posts with multiple videos may take longer to upload.

Reels accept [ratios from 1.91:1 to 9:16](https://help.instagram.com/1038071743007909), with a minimum frame rate of 30 frames per second and a minimum resolution of 720 pixels. A carousel video takes the orientation of the whole post, so a 9:16 clip in a 4:5 carousel gets cropped. Trim or reframe vertical clips to the carousel's ratio before you upload.

The Instagram Help Center pages cited here do not list a maximum length for a video inside a carousel. Check the length in the app before you plan a long clip.

## How does the profile grid show a carousel?

Your profile shows the first slide of the carousel with a carousel icon in the corner. In January 2025, Instagram changed the profile grid from square thumbnails to [taller, vertical thumbnails](https://www.socialmediatoday.com/news/instagram-rolls-out-vertically-aligned-profile-grid/737777/). Mosseri said the team ["started with the tall grid because most photos and videos that are uploaded to Instagram at this point are vertical."](https://www.threads.net/@mosseri/post/DFBmq7ySDvi)

The Help Center pages cited here do not give an exact ratio for grid thumbnails. Keep the key text on your first slide away from the edges, then check how the thumbnail looks on your profile after you post.

## Instagram carousel specs at a glance

| Spec | Value |
| --- | --- |
| Slides per carousel | Up to 20 photos and videos |
| Recommended size | 1080×1350 (4:5) |
| Width Instagram keeps | Up to 1080 pixels |
| Supported photo ratios | 1.91:1 to 3:4 (1080×566 to 1080×1440) |
| Orientation | One for every slide in the post |
| Videos in carousels | Allowed, not treated as reels |
| Editing after posting | Reorder or remove slides, edit the caption. No new slides |
