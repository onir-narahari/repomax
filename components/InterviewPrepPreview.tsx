import LessonDemo from '@/components/LessonDemo'
import PracticeDemo from '@/components/PracticeDemo'
import { featuresSectionBg, featuresSectionBorder, sectionX } from '@/lib/landing-layout'

const MODES = [
  { name: 'Teach me', text: 'Your code, explained one line at a time.', Demo: () => <LessonDemo place="landing" /> },
  { name: 'Test me', text: 'Answer out loud. We check it against your code.', Demo: PracticeDemo },
]

/** Interview Prep on the landing page: both modes side by side, playable, on the same example project. */
export default function InterviewPrepPreview() {
  return (
    <section id="interview-prep" className={`border-t py-16 sm:py-24 ${featuresSectionBorder} ${featuresSectionBg}`}>
      <div className={`mx-auto max-w-7xl ${sectionX}`}>
        <h2 className="mx-auto max-w-2xl text-balance text-center text-[28px] font-bold leading-9 tracking-[-0.03em] text-dash-text sm:text-[40px] sm:leading-[46px]">
          Could you explain your own code in an interview?
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-balance text-center text-base leading-7 text-dash-secondary sm:text-lg">
          RepoMax reads your repo, teaches you how it works, then asks what an interviewer would. Try both on this example chatbot.
        </p>

        <div className="mt-10 grid gap-5 sm:mt-12 lg:grid-cols-2 lg:gap-6">
          {MODES.map(({ name, text, Demo }) => (
            <div key={name} className="flex min-w-0 flex-col rounded-2xl bg-dash-accent/10 p-4 sm:p-6">
              <h3 className="px-1 text-2xl font-bold leading-8 tracking-[-0.02em] text-dash-text">{name}</h3>
              <p className="mb-5 mt-1 px-1 text-base leading-6 text-dash-secondary">{text}</p>
              <div className="flex-1"><Demo /></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
