// What the signed-in shell's loader tells the pages under it.
import { useMatch } from '@tanstack/react-router'

/** Whether glendy's built-in board chat/agent is enabled for this deployment. */
export const useGlendyAgentEnabled = () =>
  useMatch({ from: '/_app', select: (m) => m.loaderData?.glendyAgent ?? false, shouldThrow: false }) ?? false
