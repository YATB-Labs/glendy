import posthog from 'posthog-js'
import { useEffect } from 'react'

const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST

if (typeof window !== 'undefined') {
  if (token && host) {
    posthog.init(token, {
      api_host: host,
      defaults: '2026-08-30',
      capture_pageview: 'history_change',
      capture_exceptions: true,
      disable_session_recording: true,
      disable_surveys: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      mask_personal_data_properties: true,
      save_referrer: false,
      disable_capture_url_hashes: true,
      before_send: (event) => {
        for (const properties of [event?.properties, event?.$set, event?.$set_once]) {
          if (!properties) continue
          for (const key of ['$current_url', '$prev_pageview_last_url', '$referrer', '$initial_current_url', '$initial_referrer']) {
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
