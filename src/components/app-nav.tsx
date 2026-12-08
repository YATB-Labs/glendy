// The app nav's slot on desktop (docs/design/app-sidebar.md). The carousel editor puts Glendy's panel there instead,
// and its Back button hands the slot back to the nav, which then offers a way back to Glendy.
import { createContext, use } from 'react'

export type NavSlot = {
  /** The nav sidebar is in the slot. False while a page's own panel is. */
  navShown: boolean
  showNav: () => void
  /** Gives the slot back to the page's own panel. */
  hideNav: () => void
}

export const NavSlotContext = createContext<NavSlot>({ navShown: true, showNav: () => {}, hideNav: () => {} })

export const useNavSlot = () => use(NavSlotContext)
