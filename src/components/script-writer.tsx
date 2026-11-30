// The Script Writer pages: the workspace list, and a workspace with its Posts panel and chat.
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ago } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { useBackdropClose } from '#/components/sheet'
import { CARD, INPUT, TEXTAREA, buttonClass } from '#/components/ui'
import {
  CHAT_MIN_WIDTH,
  MAX_NAME,
  POSTS_WIDTH,
  POSTS_WIDTH_COOKIE,
  SOURCE_STATUS_COPY,
  chatName,
  clampPostsWidth,
  workspaceName,
} from '#/lib/script-writer'
import { siteConfig } from '#/lib/site'
import { removeChat, removeWorkspace, saveChatTitle, saveWorkspaceName, startChat, startWorkspace } from '#/server/script-writer/functions'
import type { ChatView, PieceView, WorkspaceListItem, WorkspaceView } from '#/server/script-writer/workspaces'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const NAME_ERROR_COPY = {
  too_long: `Keep it to ${MAX_NAME} characters.`,
  not_found: 'This is gone. It may have been deleted in another tab.',
  network: 'Couldn’t save that. Check your connection and try again.',
}
const ICON = 'size-4 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'
const ICON_BUTTON =
  'flex size-11 flex-none cursor-pointer items-center justify-center rounded-full text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 sm:size-9'

function Plus() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={ICON}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  )
}

function PanelIcon() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={ICON}>
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M6 3v10" />
    </svg>
  )
}

function NewWorkspaceButton() {
  const navigate = useNavigate()
  // One id per button, so a double click or a retry after a failure is still one workspace.
  const [id] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  async function create() {
    setPending(true)
    setFailed(false)
    const result = await startWorkspace({ data: { id } }).catch(() => null)
    if (result?.ok) return navigate({ to: '/script-writer/$workspaceId', params: { workspaceId: result.workspaceId } })
    setPending(false)
    setFailed(true)
  }
  return (
    <div className="flex flex-col items-center gap-1 sm:items-end">
      <button type="button" onClick={create} disabled={pending} className={buttonClass()}>
        <Plus />
        {pending ? 'Opening…' : 'New workspace'}
      </button>
      {failed && (
        <p role="alert" className="text-sm text-red-700">
          Couldn’t start a workspace. Try again.
        </p>
      )}
    </div>
  )
}

export function WorkspaceList({ workspaces }: { workspaces: WorkspaceListItem[] }) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Script Writer</h1>
          <p className="mt-1 text-sm text-zinc-600">Bring the posts you love. Leave with scripts that sound like you.</p>
        </div>
        {workspaces.length > 0 && <NewWorkspaceButton />}
      </div>
      {workspaces.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} mood="happy" className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">Your next script starts here</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            A workspace holds the posts you want to learn from and your chats with {siteConfig.name} about them.
          </p>
          <div className="mt-6 flex justify-center">
            <NewWorkspaceButton />
          </div>
        </div>
      ) : (
        <ul className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {workspaces.map((w) => (
            <li key={w.id}>
              <Link
                to="/script-writer/$workspaceId"
                params={{ workspaceId: w.id }}
                className={`flex h-full flex-col p-5 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
              >
                <span className={`truncate font-medium ${w.name ? 'text-zinc-900' : 'text-zinc-500'}`}>{workspaceName(w.name)}</span>
                <span suppressHydrationWarning className="mt-1 truncate text-sm text-zinc-500">
                  {plural(w.pieceCount, 'post')} · {plural(w.chatCount, 'chat')} · edited {ago(new Date(w.updatedAt))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

/**
 * A name edited where it is shown. Enter or leaving the field saves, Escape puts the saved name back, and an
 * unchanged name saves nothing. Blank clears the name, so the placeholder shows again.
 */
function NameInput({
  label,
  value,
  placeholder,
  onSave,
  onDone,
  autoFocus,
  className,
}: {
  label: string
  value: string | null
  placeholder: string
  onSave: (name: string) => Promise<{ ok: true } | { ok: false; error: 'too_long' | 'not_found' }>
  onDone?: () => void
  autoFocus?: boolean
  className: string
}) {
  const errorId = useId()
  const [draft, setDraft] = useState(value ?? '')
  const [error, setError] = useState<keyof typeof NAME_ERROR_COPY | null>(null)
  // Escape blurs the field too; this keeps that blur from saving.
  const cancelled = useRef(false)

  async function commit() {
    if (cancelled.current || draft.trim() === (value ?? '')) {
      cancelled.current = false
      setDraft(value ?? '')
      setError(null)
      return onDone?.()
    }
    const result = await onSave(draft).catch(() => ({ ok: false, error: 'network' }) as const)
    if (!result.ok) return setError(result.error)
    setError(null)
    onDone?.()
  }

  return (
    <div className="min-w-0 flex-1">
      <input
        value={draft}
        aria-label={label}
        placeholder={placeholder}
        maxLength={MAX_NAME}
        autoComplete="off"
        autoFocus={autoFocus}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key !== 'Escape') return
          e.preventDefault()
          cancelled.current = true
          e.currentTarget.blur()
        }}
        className={`w-full min-w-0 rounded-2xl border border-transparent px-3 placeholder:text-zinc-400 hover:border-zinc-200 focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none ${className}`}
      />
      {error && (
        <p id={errorId} role="alert" className="mt-1 px-3 text-sm text-red-700">
          {NAME_ERROR_COPY[error]}
        </p>
      )}
    </div>
  )
}

type MenuItem = { label: string; onSelect: () => void; danger?: boolean }

/** A "⋯" button with a small menu. A click outside or Escape closes it. */
function Menu({ label, items, disabled }: { label: string; items: MenuItem[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const item = 'flex min-h-11 w-full cursor-pointer items-center rounded-xl px-3 text-left text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-9'
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }}
    >
      <button ref={trigger} type="button" aria-label={label} aria-expanded={open} aria-haspopup="menu" disabled={disabled} onClick={() => setOpen((v) => !v)} className={ICON_BUTTON}>
        <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-current">
          <circle cx="3" cy="8" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="13" cy="8" r="1.5" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div role="menu" aria-label={label} className={`absolute top-full right-0 z-40 mt-1 w-48 p-2 ${CARD}`}>
            {items.map((i) => (
              <button
                key={i.label}
                type="button"
                role="menuitem"
                autoFocus={i === items[0]}
                onClick={() => (setOpen(false), i.onSelect())}
                className={`${item} ${i.danger ? 'text-red-700' : ''}`}
              >
                {i.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

/** A modal confirmation for something that can't be undone. Mount it to open it; Escape or a click outside cancels. */
function ConfirmDialog({ title, body, confirmLabel, onConfirm, onCancel }: { title: string; body: string; confirmLabel: string; onConfirm: () => Promise<void>; onCancel: () => void }) {
  const titleId = useId()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const backdropClose = useBackdropClose()
  async function confirm() {
    setPending(true)
    setFailed(false)
    try {
      await onConfirm()
    } catch {
      setPending(false)
      setFailed(true)
    }
  }
  return (
    <dialog
      ref={(d) => {
        if (d && !d.open) d.showModal()
      }}
      role="alertdialog"
      aria-labelledby={titleId}
      onClose={onCancel}
      {...backdropClose}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-3xl bg-white p-0 shadow-xl backdrop:bg-zinc-900/35"
    >
      <div className="flex items-start gap-4 p-6">
        <GlendyMark size={48} mood="error" className="hidden sm:block" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-lg font-semibold tracking-tight break-words">
            {title}
          </h2>
          <p className="mt-1 text-sm text-zinc-600">{body}</p>
          {failed && (
            <p role="alert" className="mt-2 text-sm text-red-700">
              That didn’t work. Try again.
            </p>
          )}
          <div className="mt-5 flex flex-col gap-2 sm:flex-row">
            <button type="button" autoFocus onClick={onCancel} disabled={pending} className={buttonClass('secondary', 'sm')}>
              Keep it
            </button>
            <button type="button" onClick={confirm} disabled={pending} className={buttonClass('danger', 'sm')}>
              {pending ? 'Deleting…' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}

export function WorkspaceGone() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-20">
      <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
        <GlendyMark size={64} mood="error" className="mx-auto" />
        <h1 className="mt-4 text-lg font-semibold tracking-tight">This workspace isn’t here</h1>
        <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">It was deleted, or it belongs to another account.</p>
        <Link to="/script-writer" className={`mt-6 ${buttonClass('secondary')}`}>
          Back to Script Writer
        </Link>
      </div>
    </main>
  )
}

function saveWidth(width: number) {
  const secure = location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${POSTS_WIDTH_COOKIE}=${width}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`
}

/**
 * The handle between the Posts panel and the chat, as the ARIA window splitter: drag it, or focus it and use the arrow
 * keys (Shift for bigger steps), Home and End. A double click goes back to the default width. Saved to a cookie, so
 * the server draws the next page at that width.
 */
function PostsResizer({ width, onResize }: { width: number; onResize: (width: number) => void }) {
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)
  const resize = (el: HTMLElement, next: number) => {
    const clamped = clampPostsWidth(next, (el.parentElement?.clientWidth ?? Infinity) - el.offsetWidth - CHAT_MIN_WIDTH)
    onResize(clamped)
    return clamped
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    // What is drawn, which can be narrower than the saved width in a small window.
    drag.current = { startX: e.clientX, startWidth: document.getElementById('posts-panel')?.getBoundingClientRect().width ?? width }
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 64 : 16
    const next = { ArrowLeft: width - step, ArrowRight: width + step, Home: POSTS_WIDTH.min, End: POSTS_WIDTH.max }[e.key]
    if (next === undefined) return
    e.preventDefault()
    saveWidth(resize(e.currentTarget, next))
  }

  return (
    // A focusable separator is a widget in the window splitter pattern.
    <div
      role="separator"
      tabIndex={0}
      aria-label="Resize posts panel"
      aria-orientation="vertical"
      aria-controls="posts-panel"
      aria-valuemin={POSTS_WIDTH.min}
      aria-valuemax={POSTS_WIDTH.max}
      aria-valuenow={width}
      aria-valuetext={`${width} pixels wide`}
      title="Drag to resize"
      onPointerDown={onPointerDown}
      onPointerMove={(e) => drag.current && resize(e.currentTarget, drag.current.startWidth + e.clientX - drag.current.startX)}
      onPointerUp={(e) => {
        if (!drag.current) return
        drag.current = null
        e.currentTarget.releasePointerCapture(e.pointerId)
        saveWidth(width)
      }}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => saveWidth(resize(e.currentTarget, POSTS_WIDTH.default))}
      className="group relative hidden w-2 flex-none cursor-col-resize touch-none outline-none lg:block"
    >
      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-zinc-200 transition-colors group-hover:w-1 group-hover:bg-brand-500 group-focus-visible:w-1 group-focus-visible:bg-brand-500" />
    </div>
  )
}

const PLATFORM_LABEL = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook' } as const

function PieceCard({ piece }: { piece: PieceView }) {
  const title = piece.post ? (piece.post.authorHandle ? `@${piece.post.authorHandle}` : piece.post.permalink) : (piece.upload?.fileName ?? 'Upload')
  const where = piece.post ? PLATFORM_LABEL[piece.post.platform] : 'Upload'
  return (
    <li data-piece={piece.id} className={`flex items-center gap-3 p-3 ${CARD}`}>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-zinc-900">{title}</p>
        <p className="truncate text-xs text-zinc-500">{where}</p>
      </div>
      <span
        data-status={piece.status}
        className={`flex-none rounded-full px-2.5 py-1 text-xs font-medium ${piece.status === 'failed' ? 'bg-red-50 text-red-700' : piece.status === 'ready' ? 'bg-brand-50 text-brand-700' : 'bg-zinc-100 text-zinc-600'}`}
      >
        {SOURCE_STATUS_COPY[piece.status]}
      </span>
    </li>
  )
}

function PostsSection({ pieces }: { pieces: PieceView[] }) {
  return (
    <section aria-labelledby="posts-heading" className="px-4 pb-6">
      <h2 id="posts-heading" className="text-sm font-semibold text-zinc-900">
        Posts
      </h2>
      <form className="mt-3" aria-describedby="posts-soon" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="post-link" className="sr-only">
          Post link
        </label>
        <input id="post-link" type="url" disabled placeholder="Paste a TikTok or Instagram link" className={`${INPUT} text-sm disabled:bg-zinc-50`} />
        <div className="mt-2 flex items-center gap-3">
          <button type="button" disabled className={`${buttonClass('secondary', 'sm')} flex-none`}>
            Upload
          </button>
          <p id="posts-soon" className="text-xs text-zinc-500">
            Adding posts is almost here. Links and uploads open up next.
          </p>
        </div>
      </form>
      {pieces.length === 0 ? (
        <div className="mt-6 rounded-3xl border-2 border-dashed border-zinc-200 px-5 py-8 text-center">
          <GlendyMark size={56} className="mx-auto" />
          <p className="mt-3 text-sm font-medium text-zinc-900">No posts here yet</p>
          <p className="mt-1 text-sm text-zinc-600">Add a post you love and {siteConfig.name} breaks down why it works, so you can make it yours.</p>
        </div>
      ) : (
        <ul className="mt-4 space-y-2">
          {pieces.map((p) => (
            <PieceCard key={p.id} piece={p} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** The open chat, a searchable list of all of them by recent use, a ⋯ menu to rename or delete it, and New chat. */
function ChatSwitcher({ workspaceId, chats, activeId }: { workspaceId: string; chats: ChatView[]; activeId: string | null }) {
  const router = useRouter()
  const navigate = useNavigate({ from: '/script-writer/$workspaceId' })
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  // Kept until a chat is made, so a retry after a lost response is the same chat.
  const [newId, setNewId] = useState(() => crypto.randomUUID())
  const active = chats.find((c) => c.id === activeId)

  async function add() {
    setPending(true)
    setFailed(false)
    const result = await startChat({ data: { workspaceId, id: newId } }).catch(() => null)
    setPending(false)
    if (!result?.ok) return setFailed(true)
    setNewId(crypto.randomUUID())
    setRenaming(false)
    await navigate({ search: { chat: result.chatId }, resetScroll: false })
  }

  return (
    <div className="flex items-center gap-1 border-b border-zinc-100 px-3 py-2">
      {active && renaming ? (
        <NameInput
          key={active.id}
          label="Chat name"
          value={active.title}
          placeholder={chatName(active)}
          autoFocus
          onSave={async (title) => {
            const result = await saveChatTitle({ data: { chatId: active.id, title } })
            if (result.ok) await router.invalidate()
            return result
          }}
          onDone={() => setRenaming(false)}
          className="h-10 text-sm font-medium"
        />
      ) : active ? (
        <>
          <ChatPicker chats={chats} active={active} onSelect={(chat) => void navigate({ search: { chat }, resetScroll: false })} />
          <Menu
            label="Chat options"
            items={[
              { label: 'Rename', onSelect: () => setRenaming(true) },
              { label: 'Delete', onSelect: () => setDeleting(true), danger: true },
            ]}
          />
        </>
      ) : (
        <span className="flex-1 px-3 text-sm text-zinc-500">No chats yet</span>
      )}
      <button type="button" aria-label="New chat" title="New chat" onClick={add} disabled={pending} className={ICON_BUTTON}>
        <Plus />
      </button>
      {failed && (
        <p role="alert" className="text-xs text-red-700">
          Couldn’t start a chat.
        </p>
      )}
      {active && deleting && (
        <ConfirmDialog
          title={`Delete “${chatName(active)}”?`}
          body="Its messages go with it. This can’t be undone."
          confirmLabel="Delete chat"
          onConfirm={async () => {
            await removeChat({ data: { chatId: active.id } })
            setDeleting(false)
            await navigate({ search: {}, resetScroll: false })
          }}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  )
}

/** A button showing the open chat that opens a searchable list of the workspace's chats. */
function ChatPicker({ chats, active, onSelect }: { chats: ChatView[]; active: ChatView; onSelect: (chatId: string) => void }) {
  const listId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [highlight, setHighlight] = useState(0)
  const shown = chats.filter((c) => chatName(c).toLowerCase().includes(query.trim().toLowerCase()))

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  function choose(chatId: string) {
    close()
    if (chatId !== active.id) onSelect(chatId)
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') close()
    else if (e.key === 'Enter' && shown[highlight]) choose(shown[highlight].id)
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length > 0) {
      const next = (highlight + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length
      setHighlight(next)
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' })
    } else return
    e.preventDefault()
  }

  return (
    <div className="relative min-w-0 flex-1">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setQuery('')
          setHighlight(0)
          setOpen((v) => !v)
        }}
        className="flex h-10 max-w-full cursor-pointer items-center gap-2 rounded-full px-3 text-sm font-medium text-zinc-900 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        <span className="truncate">{chatName(active)}</span>
        <svg aria-hidden viewBox="0 0 16 16" className={`${ICON} flex-none text-zinc-500 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <>
          <div aria-hidden className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className={`absolute top-full left-0 z-40 mt-1 w-72 max-w-[calc(100vw-2rem)] p-2 motion-safe:transition motion-safe:duration-150 motion-safe:starting:scale-95 motion-safe:starting:opacity-0 ${CARD}`}>
            <input
              type="search"
              role="combobox"
              aria-label="Search chats"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={shown[highlight] ? `${listId}-${highlight}` : undefined}
              placeholder="Search chats"
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setHighlight(0)
              }}
              onKeyDown={onKeyDown}
              className={`${INPUT} h-10 text-sm`}
            />
            <ul id={listId} role="listbox" aria-label="Chats" className="mt-2 max-h-72 overflow-y-auto">
              {shown.map((c, i) => (
                <li
                  key={c.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={c.id === active.id}
                  onPointerMove={() => setHighlight(i)}
                  onClick={() => choose(c.id)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-3 text-sm sm:min-h-9 ${i === highlight ? 'bg-zinc-100' : ''}`}
                >
                  <span className={`min-w-0 flex-1 truncate ${c.id === active.id ? 'font-medium text-brand-700' : 'text-zinc-900'}`}>{chatName(c)}</span>
                  <span suppressHydrationWarning className="flex-none text-xs text-zinc-500">
                    {ago(new Date(c.updatedAt))}
                  </span>
                </li>
              ))}
            </ul>
            {shown.length === 0 && (
              <p role="status" className="px-3 py-2 text-sm text-zinc-500">
                No chats match.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}

const messageText = (m: WorkspaceView['messages'][number]) => m.parts.map((p) => p.text).join('')

function ChatPanel({ view }: { view: WorkspaceView }) {
  return (
    <section aria-label="Chat" className="flex min-h-[70dvh] min-w-0 flex-1 flex-col lg:min-h-0">
      <ChatSwitcher workspaceId={view.workspace.id} chats={view.chats} activeId={view.activeChatId} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6">
        {view.messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="max-w-xs text-sm text-zinc-500">Ask for a script, hooks, or a remix of your posts.</p>
          </div>
        ) : (
          <ol className="mx-auto max-w-2xl space-y-4">
            {view.messages.map((m) => (
              <li key={m.id} data-role={m.role} className={m.role === 'user' ? 'flex justify-end' : ''}>
                <p className={`text-sm leading-relaxed whitespace-pre-wrap ${m.role === 'user' ? 'max-w-[85%] rounded-3xl bg-brand-50 px-4 py-2.5 text-zinc-900' : 'text-zinc-800'}`}>
                  {messageText(m)}
                </p>
              </li>
            ))}
          </ol>
        )}
      </div>
      <form onSubmit={(e) => e.preventDefault()} className="border-t border-zinc-100 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-2xl">
          <label htmlFor="chat-message" className="sr-only">
            Message
          </label>
          <div className="flex items-end gap-2">
            <textarea id="chat-message" rows={2} placeholder="Send a message." className={`${TEXTAREA} min-h-12 resize-none text-sm`} />
            <button type="submit" aria-disabled="true" aria-describedby="chat-soon" className={`${buttonClass('primary', 'sm')} flex-none cursor-not-allowed opacity-60`}>
              Send
            </button>
          </div>
          <p id="chat-soon" className="mt-2 px-1 text-xs text-zinc-500">
            Chatting with {siteConfig.name} opens up soon. Your posts and chats are saved here until then.
          </p>
        </div>
      </form>
    </section>
  )
}

/** A workspace: its name, the resizable Posts panel, and the chat. */
export function Workspace({ view, postsWidth }: { view: WorkspaceView; postsWidth: number }) {
  const router = useRouter()
  const navigate = useNavigate()
  const [width, setWidth] = useState(postsWidth)
  // Collapsed, the panel stays mounted, so later its posts' progress can keep refreshing.
  const [collapsed, setCollapsed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { workspace } = view

  // The button pressed disappears, so focus moves to the one that takes its place.
  const toggle = (label: string, expanded: boolean): ReactNode => (
    <button
      type="button"
      id={expanded ? 'hide-posts' : 'show-posts'}
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      aria-controls="posts-panel"
      onClick={() => {
        flushSync(() => setCollapsed(expanded))
        document.getElementById(expanded ? 'show-posts' : 'hide-posts')?.focus()
      }}
      className={ICON_BUTTON}
    >
      <PanelIcon />
    </button>
  )

  return (
    <div style={{ '--posts-width': `${width}px` } as CSSProperties} className="flex flex-col lg:h-dvh lg:flex-row">
      {collapsed && <div className="flex flex-none border-b border-zinc-100 p-2 lg:flex-col lg:border-r lg:border-b-0">{toggle('Show posts', false)}</div>}
      <div
        id="posts-panel"
        hidden={collapsed}
        className="flex-none border-b border-zinc-100 lg:w-(--posts-width) lg:max-w-[calc(100%-28.5rem)] lg:overflow-y-auto lg:border-b-0"
      >
        <h1 className="sr-only">{workspaceName(workspace.name)}</h1>
        <div className="flex items-center gap-1 px-2 pt-4 pb-3">
          <Link to="/script-writer" aria-label="All workspaces" title="All workspaces" className={ICON_BUTTON}>
            <svg aria-hidden viewBox="0 0 16 16" className={ICON}>
              <path d="M10 3 5 8l5 5" />
            </svg>
          </Link>
          <NameInput
            key={workspace.name ?? ''}
            label="Workspace name"
            value={workspace.name}
            placeholder={workspaceName(null)}
            onSave={async (name) => {
              const result = await saveWorkspaceName({ data: { workspaceId: workspace.id, name } })
              if (result.ok) await router.invalidate()
              return result
            }}
            className="h-10 text-lg font-semibold tracking-tight"
          />
          <Menu label="Workspace options" items={[{ label: 'Delete workspace', onSelect: () => setDeleting(true), danger: true }]} />
          {toggle('Hide posts', true)}
        </div>
        <PostsSection pieces={view.pieces} />
      </div>
      {!collapsed && <PostsResizer width={width} onResize={setWidth} />}
      <ChatPanel view={view} />
      {deleting && (
        <ConfirmDialog
          title={`Delete “${workspaceName(workspace.name)}”?`}
          body={`Its ${plural(view.pieces.length, 'post')} and ${plural(view.chats.length, 'chat')} go with it. This can’t be undone.`}
          confirmLabel="Delete workspace"
          onConfirm={async () => {
            await removeWorkspace({ data: { workspaceId: workspace.id } })
            await navigate({ to: '/script-writer' })
          }}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  )
}
