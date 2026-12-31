'use client'

import RepoScoreCard from '@/components/RepoScoreCard'
import RepoScoreCardGhost from '@/components/RepoScoreCardGhost'
import PrepNextStep from '@/components/PrepNextStep'
import type { AnalyzeResponse } from '@/types'

interface Props {
  data?: AnalyzeResponse
  repoUrl?: string
  isLoading?: boolean
  onRescore?: () => void
  aside?: React.ReactNode
  /** On the dashboard, where the page already names the repo. */
  dashboard?: boolean
}

export default function OutputTabs({ data, repoUrl, isLoading = false, onRescore, aside, dashboard }: Props) {
  const hasScore = !!data?.repoScore

  return (
    <div>
      {data && data.warnings.length > 0 && (
        <div className="mb-6 overflow-hidden rounded-2xl border px-5 py-4 border-dash-line bg-dash-surface">
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-700">Heads up</p>
          <ul className="space-y-1">
            {data.warnings.map((w, i) => (
              <li key={i} className="text-sm leading-relaxed text-dash-secondary">{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div key={hasScore ? 'data' : 'idle'} className="relative output-panel-enter">
        {isLoading && (
          <div
            className="absolute inset-0 z-10 flex items-start justify-center rounded-2xl bg-dash-bg/55 pt-8 backdrop-blur-[2px]"
            aria-live="polite"
          >
            <p className="text-sm font-medium text-dash-secondary">Scoring your repo…</p>
          </div>
        )}

        {hasScore && data?.repoScore ? (
          <>
            <RepoScoreCard score={data.repoScore} repoUrl={repoUrl} onRescore={onRescore} aside={aside} dashboard={dashboard} />
            {repoUrl && <PrepNextStep repoUrl={repoUrl} />}
          </>
        ) : (
          <RepoScoreCardGhost />
        )}
      </div>
    </div>
  )
}
