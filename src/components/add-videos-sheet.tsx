// Add videos to a board: the video picker's grid in a sheet. The picks stay here until Add, which adds them all in one
// call. Videos already on the board show picked and can't be clicked. Glendy processes the new ones on the next message.
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { BLOCK_COPY, BUSY_COPY } from '#/components/carousel'
import { PostGrid } from '#/components/post-grid'
import { Sheet, SheetHeader } from '#/components/sheet'
import { Button, FormError } from '#/components/ui'
import { MAX_BOARD_SOURCES, type BlockReason } from '#/lib/carousel'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import type { ConvertiblePost } from '#/server/carousel/boards'
import { addBoardSources } from '#/server/carousel/functions'
import type { AccountList } from '#/server/social/accounts'
import { getAccounts } from '#/server/social/functions'

const ADD_ERROR: Record<BlockReason | 'not_found' | 'busy' | 'too_many_sources', string> = {
  ...BLOCK_COPY,
  not_found: "One of those videos isn't available anymore. Pick again.",
  busy: BUSY_COPY,
  too_many_sources: `A board takes ${MAX_BOARD_SOURCES} videos at most. Pick fewer.`,
}

export function AddVideosSheet({
  boardId,
  brandId,
  onBoard,
  open,
  onClose,
}: {
  boardId: string
  brandId: string
  onBoard: string[]
  open: boolean
  onClose: () => void
}) {
  return (
    <Sheet open={open} onClose={onClose} labelledBy="add-videos-title">
      <SheetHeader id="add-videos-title" title="Add videos" onClose={onClose} />
      <Picker boardId={boardId} brandId={brandId} onBoard={onBoard} onDone={onClose} />
    </Sheet>
  )
}

/** Mounted while the sheet is open, so each opening starts with no picks. */
function Picker({ boardId, brandId, onBoard, onDone }: { boardId: string; brandId: string; onBoard: string[]; onDone: () => void }) {
  const add = useServerFn(addBoardSources)
  const readAccounts = useServerFn(getAccounts)
  const router = useRouter()
  const [accounts, setAccounts] = useState<AccountList['accounts'] | null>(null)
  const [account, setAccount] = useState<string | undefined>()
  const [picks, setPicks] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fixed = new Set(onBoard)
  const full = onBoard.length + picks.length >= MAX_BOARD_SOURCES

  useEffect(() => {
    let live = true
    readAccounts({ data: { brandId } })
      .then((r) => live && setAccounts(r.accounts))
      .catch(() => live && setError("Couldn't load your accounts. Close this and try again."))
    return () => {
      live = false
    }
  }, [brandId, readAccounts])

  function toggle(p: ConvertiblePost) {
    setError(p.blocked ? BLOCK_COPY[p.blocked] : null)
    if (p.blocked) return
    if (picks.includes(p.id)) return setPicks(picks.filter((id) => id !== p.id))
    // Past the cap a click adds nothing, and the grid says why.
    if (!full) setPicks([...picks, p.id])
  }

  async function submit() {
    setPending(true)
    setError(null)
    const result = await add({ data: { boardId, postIds: picks } }).catch(() => null)
    if (result?.ok) {
      await router.invalidate().catch(() => {})
      return onDone()
    }
    setPending(false)
    const code = result?.error
    setError(code ? ADD_ERROR[code] : `${siteConfig.name} couldn't add them. Try again.`)
  }

  return (
    <>
      <p className="px-6 pt-1 text-sm text-zinc-600">{siteConfig.name} reads them with your next message.</p>
      <div className="flex-1 px-6 pb-4">
        {accounts && (
          <PostGrid
            key={account ?? 'all'}
            brandId={brandId}
            accounts={accounts}
            account={account}
            onAccount={setAccount}
            picked={picks}
            fixed={fixed}
            full={full}
            onToggle={toggle}
            columns=""
          />
        )}
      </div>
      <div className="sticky bottom-0 space-y-2 border-t border-zinc-100 bg-white px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <FormError message={error} />
        <Button type="button" onClick={() => void submit()} disabled={picks.length === 0 || pending}>
          {pending ? 'Adding…' : picks.length ? `Add ${plural(picks.length, 'video')}` : 'Pick videos to add'}
        </Button>
      </div>
    </>
  )
}
