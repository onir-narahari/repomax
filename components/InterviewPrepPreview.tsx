import LessonDemo from '@/components/LessonDemo'
import PracticeDemo from '@/components/PracticeDemo'
import { featuresSectionBg, featuresSectionBorder, sectionX, sectionY } from '@/lib/landing-layout'

const rowTitle = 'text-balance text-2xl font-bold leading-8 tracking-[-0.02em] text-dash-text sm:text-[28px] sm:leading-9'
const rowText = 'mt-3 max-w-md text-base leading-7 text-dash-secondary'
const mode = 'mb-3 text-sm font-semibold leading-5 text-dash-accent'
const row = 'grid items-center gap-8 lg:gap-16'

/** Interview Prep on the landing page: both modes, playable, on the same example project. */
export default function InterviewPrepPreview() {
  return (
    <section id="interview-prep" className={`border-t ${featuresSectionBorder} ${featuresSectionBg} ${sectionY}`}>
      <div className={`mx-auto max-w-7xl ${sectionX}`}>
        <h2 className="mx-auto max-w-2xl text-balance text-center text-[28px] font-bold leading-9 tracking-[-0.03em] text-dash-text sm:text-[40px] sm:leading-[46px]">
          Could you explain your own code in an interview?
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-balance text-center text-base leading-7 text-dash-secondary sm:text-lg">
          RepoMax reads your repo, teaches you how it works, then asks what an interviewer would. Try both on this example chatbot.
        </p>

        <div className={`mt-14 sm:mt-20 ${row} lg:grid-cols-[5fr_7fr]`}>
          <div>
            <p className={mode}>Teach me</p>
            <h3 className={rowTitle}>Learn how your project really works</h3>
            <p className={rowText}>Short lessons made from your own code. Find bugs, follow a request, and learn why it was built that way.</p>
          </div>
          <LessonDemo place="landing" />
        </div>

        <div className={`mt-16 sm:mt-24 ${row} lg:grid-cols-[7fr_5fr]`}>
          <div className="lg:order-2">
            <p className={mode}>Test me</p>
            <h3 className={rowTitle}>Practice before it counts</h3>
            <p className={rowText}>Answer three questions about your project out loud. We check what you said against your code and show you what you missed.</p>
          </div>
          <PracticeDemo />
        </div>
      </div>
    </section>
  )
}
