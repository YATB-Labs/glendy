import { createFileRoute, redirect } from '@tanstack/react-router'

// Posting moved to the content calendar's New post.
export const Route = createFileRoute('/_app/publish')({
  beforeLoad: () => {
    throw redirect({ to: '/calendar' })
  },
})
