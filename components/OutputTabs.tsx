'use client'

import RepoScoreCard from '@/components/RepoScoreCard'
import RepoScoreCardGhost from '@/components/RepoScoreCardGhost'
import type { AnalyzeResponse } from '@/types'

interface Props {
  data?: AnalyzeResponse
  repoUrl?: string
  isLoading?: boolean
  onRescore?: () => void
  aside?: React.ReactNode
}

export default function OutputTabs({ data, repoUrl, isLoading = false, onRescore, aside }: Props) {
  const hasScore = !!data?.repoScore

  return (
    <div>
      {data && data.warnings.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-2xl border border-amber-400/15 bg-[#111827] px-5 py-4">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-300/80">Heads up</p>
          <ul className="space-y-1">
            {data.warnings.map((w, i) => (
              <li key={i} className="text-sm leading-relaxed text-amber-100/65">{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div key={hasScore ? 'data' : 'idle'} className="relative output-panel-enter">
        {isLoading && (
          <div
            className="absolute inset-0 z-10 flex items-start justify-center rounded-2xl bg-[#070A12]/55 pt-8 backdrop-blur-[2px]"
            aria-live="polite"
          >
            <p className="text-sm font-medium text-[#9AA3B5]">Scoring your repo…</p>
          </div>
        )}

        {hasScore && data?.repoScore ? (
          <RepoScoreCard score={data.repoScore} repoUrl={repoUrl} onRescore={onRescore} aside={aside} />
        ) : (
          <RepoScoreCardGhost />
        )}
      </div>
    </div>
  )
}
