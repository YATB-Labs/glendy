import posthog from 'posthog-js'
import { useEffect } from 'react'

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST

// navigationURL is in the objects a $web_vitals event nests, one per metric, each with its own $current_url.
const URL_PROPERTIES = ['$current_url', '$prev_pageview_last_url', '$referrer', '$initial_current_url', '$initial_referrer', '$session_entry_url', '$session_entry_referrer', 'navigationURL']
const WEB_VITALS = ['$web_vitals_CLS_event', '$web_vitals_FCP_event', '$web_vitals_INP_event', '$web_vitals_LCP_event']

if (typeof window !== 'undefined') {
  if (token && host) {
    posthog.init(token, {
      api_host: host,
      defaults: '2026-08-30',
      capture_pageview: 'history_change',
      // Attribution would send element selectors and resource URLs, whose queries can hold signatures.
      capture_performance: { web_vitals: true, web_vitals_attribution: false },
      capture_exceptions: true,
      disable_session_recording: true,
      disable_surveys: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      mask_personal_data_properties: true,
      disable_capture_url_hashes: true,
      // URLs lose their query, which can hold tokens. posthog-js has already read utm_* and the referring domain from them.
      before_send: (event) => {
        for (const properties of [event?.properties, event?.$set, event?.$set_once, ...WEB_VITALS.map((name) => event?.properties[name])]) {
          if (!properties) continue
          for (const key of URL_PROPERTIES) {
            const value = properties[key]
            if (typeof value === 'string') properties[key] = value.split(/[?#]/, 1)[0]
          }
        }
        return event
      },
    })
  } else if (import.meta.env.DEV) {
    console.warn('Set VITE_PUBLIC_POSTHOG_PROJECT_TOKEN and VITE_PUBLIC_POSTHOG_HOST to enable PostHog.')
  }
}

export function usePostHogIdentity(userId: string | undefined) {
  useEffect(() => {
    if (!token || !host || !userId) return
    const currentUserId = posthog.get_property('$user_id')
    if (currentUserId && currentUserId !== userId) posthog.reset()
    posthog.identify(userId)
  }, [userId])
}

export function resetPostHogIdentity() {
  if (token && host) posthog.reset()
}

export { posthog }
