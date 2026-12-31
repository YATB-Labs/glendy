import { createFileRoute, redirect } from '@tanstack/react-router'

// The page was removed. Old links go to the app's first page.
export const Route = createFileRoute('/_app/brand')({
  beforeLoad: () => {
    throw redirect({ to: '/accounts' })
  },
})
