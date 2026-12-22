import { siteConfig } from '#/lib/site'

// Public: it ships in the page. Unset, as in local dev and most self-hosted builds, nothing loads.
const token = import.meta.env.VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN

// Production's origin only, and not the pages Browser Run screenshots for exports, which are not visits. If Cloudflare
// also injects its copy of the beacon, whichever runs second stops itself (`load: "single"`, the beacon's default).
if (typeof window !== 'undefined' && token && location.origin === siteConfig.url && !location.pathname.startsWith('/render/')) {
  const script = document.createElement('script')
  script.type = 'module'
  script.src = 'https://static.cloudflareinsights.com/beacon.min.js'
  script.dataset.cfBeacon = JSON.stringify({ token, spa: true })
  document.head.appendChild(script)
}
