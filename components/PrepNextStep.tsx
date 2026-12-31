import Link from 'next/link'
import posthog from 'posthog-js'
import { panel, primaryButton, secondaryButton } from '@/components/dashboard-styles'
import { repoUrlToSlug } from '@/lib/repo-url'

/** Under a score: the other half of getting the repo ready. */
export default function PrepNextStep({ repoUrl }: { repoUrl: string }) {
  const repo = repoUrlToSlug(repoUrl)
  const track = (action: string) => posthog.capture('prep_repo_clicked', { repo, action, from: 'score' })
  return (
    <section className={`mt-14 flex flex-col gap-6 p-5 sm:p-8 lg:flex-row lg:items-center lg:justify-between ${panel}`}>
      <div>
        <h2 className="text-xl font-semibold leading-7 tracking-[-0.01em] text-dash-text">Could you explain this repo in an interview?</h2>
        <p className="mt-2 max-w-xl text-[15px] leading-6 text-dash-secondary">Learn how your own code works, or answer three questions about it out loud.</p>
      </div>
      <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
        <Link href={`/learn/${repo}?start=1`} prefetch={false} onClick={() => track('Teach me')} className={primaryButton}>Teach me</Link>
        <Link href={`/practice/${repo}?start=1`} prefetch={false} onClick={() => track('Test me')} className={`${secondaryButton} sm:h-13 sm:px-6`}>Test me</Link>
      </div>
    </section>
  )
}
