import { list } from '@/components/dashboard-styles'

/** Placeholder for a list of repos, in the shape of the real rows. `joined` continues a list above it. */
export default function RowsSkeleton({ label = 'Loading your repos', joined = false }: { label?: string; joined?: boolean }) {
  return (
    <div role="status" aria-label={label} className={`${list} ${joined ? 'border-t-0' : ''}`}>
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex min-h-[69px] animate-pulse items-center justify-between gap-4">
          <div className="space-y-2.5">
            <div className="h-3.5 w-40 rounded-full bg-dash-control" />
            <div className="h-3 w-28 rounded-full bg-dash-line" />
          </div>
          <div className="h-9 w-24 rounded-full bg-dash-line" />
        </div>
      ))}
    </div>
  )
}
