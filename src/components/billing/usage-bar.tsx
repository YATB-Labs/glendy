export function UsageBar({ used, limit, label, full }: { used: number; limit: number; label: string; full: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit}
      aria-valuenow={Math.min(used, limit)}
      className="mt-2 h-2.5 overflow-hidden rounded-full bg-zinc-100"
    >
      <div
        className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${full ? 'bg-red-600' : 'bg-brand-500'}`}
        style={{ width: `${Math.min(100, (used / limit) * 100)}%` }}
      />
    </div>
  )
}
