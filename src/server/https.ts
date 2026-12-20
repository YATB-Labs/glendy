import { siteConfig } from '#/lib/site'

const productionHost = new URL(siteConfig.url).hostname

export const isProductionHost = (url: URL) => url.hostname === productionHost

/** The https URL to redirect to, or null. Only the production host is redirected, never localhost or the dev tunnel. */
export function httpsRedirect(url: URL): string | null {
  if (url.protocol !== 'http:' || !isProductionHost(url)) return null
  const target = new URL(url)
  target.protocol = 'https:'
  return target.toString()
}
