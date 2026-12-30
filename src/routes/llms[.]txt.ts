import { createFileRoute } from '@tanstack/react-router'
import { siteConfig } from '#/lib/site'

const { url, name, company, contactEmail } = siteConfig

const body = `# ${name}

> ${name} turns every TikTok or Instagram video you post into a carousel. two posts for the price of one, reaching two different crowds.

${name} is for creators. you post a video like always, and ${name} designs a carousel from it, so the same idea goes out again as a swipeable post and reaches a whole new crowd.

## how it works

- pick a video: connect TikTok or Instagram and your posts are already there. pick one, new or an old banger, and a style for the slides.
- watch ${name} design it: ${name} listens to what you said, plans the story, then designs the slides one by one. it checks each slide and fixes what looks off.
- tweak it, then post: change any word or layer in the editor, then export the slides at 1080×1350, or as square, tall or landscape slides.

## who's building it

${name} is built by Thomas, the tech creator YourAverageTechBro, who has made over 1,000 videos across TikTok, Instagram, and YouTube. it's run by ${company} and is being built fully open source, so you can own your data and run everything yourself.

## status

sign-ups are open. start free at ${url}/signup.

## pages

- [home](${url}/): what ${name} does, and its pricing
- [changelog](${url}/changelog): every release, newest first
- [api docs](${url}/docs/api): the REST API, with an [openapi 3.1 spec](${url}/api/v1/openapi.json)
- [privacy policy](${url}/privacy)
- [terms of service](${url}/terms)

## contact

${contactEmail}
`

export const Route = createFileRoute('/llms.txt')({
  server: {
    handlers: {
      GET: () => new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
    },
  },
})
