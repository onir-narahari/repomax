import LandingHero from '@/components/LandingHero'
import HomeReadmeLiveEdit from '@/components/HomeReadmeLiveEdit'
import InterviewPrepPreview from '@/components/InterviewPrepPreview'
import { ProofStats } from '@/components/HomePageSections'
import { footerSectionBg } from '@/lib/landing-layout'

export default function Home() {
  return (
    <main className="flex flex-col bg-dash-bg">
      <LandingHero />
      <HomeReadmeLiveEdit />
      <InterviewPrepPreview />
      <ProofStats />
      <footer className={`${footerSectionBg} border-t border-dash-line px-6 py-10 sm:px-8 sm:py-12 lg:px-12`}>
        <div className="mx-auto flex max-w-[74rem] flex-col items-center gap-4 text-center sm:flex-row sm:justify-between sm:gap-3 sm:text-left">
          <span className="text-[13px] font-medium tracking-[-0.01em] text-dash-muted">
            © {new Date().getFullYear()} RepoMax
          </span>
          <div className="flex items-center gap-6 text-[13px] text-dash-muted">
            <a href="/privacy" className="transition-colors hover:text-dash-text">Privacy</a>
            <a href="/terms" className="transition-colors hover:text-dash-text">Terms</a>
          </div>
        </div>
      </footer>
    </main>
  )
}
