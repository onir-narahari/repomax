type Fragment = {
  text: string
  top: string
  left: string
  size: string
  opacity: number
  rotate: number
  mono?: boolean
  color?: string
  weight?: number
}

// Keep the left half clear between 28% and 75%: the headline and button are there.
const FRAGMENTS: Fragment[] = [
  // Large ghost score numbers — atmospheric depth
  { text: '88', top: '4%', left: '3%', size: '10rem', opacity: 0.05, rotate: -6, color: '#17141F', weight: 700 },
  { text: '74', top: '58%', left: '89%', size: '8rem', opacity: 0.045, rotate: 5, color: '#17141F', weight: 700 },
  { text: '42', top: '80%', left: '6%', size: '6.5rem', opacity: 0.045, rotate: -4, color: '#17141F', weight: 700 },
  { text: '91', top: '2%', left: '82%', size: '7rem', opacity: 0.04, rotate: 4, color: '#17141F', weight: 700 },

  // Lesson, practice and score labels
  { text: 'QUESTION 1 OF 3', top: '10%', left: '24%', size: '11px', opacity: 0.11, rotate: -3, mono: true },
  { text: 'TEACH ME', top: '16%', left: '70%', size: '12px', opacity: 0.1, rotate: 4, mono: true, color: '#6B3FE6' },
  { text: 'TEST ME', top: '72%', left: '46%', size: '12px', opacity: 0.09, rotate: -2, mono: true, color: '#6B3FE6' },
  { text: 'STRONG · 91', top: '25%', left: '62%', size: '11px', opacity: 0.09, rotate: -2, mono: true, color: '#047857' },
  { text: '3 QUESTIONS · 2 MIN EACH', top: '86%', left: '58%', size: '11px', opacity: 0.1, rotate: 3, mono: true },
  { text: 'GAPS FLAGGED · 3', top: '34%', left: '80%', size: '11px', opacity: 0.09, rotate: -3, mono: true, color: '#B91C1C' },
  { text: 'REPO SCORE', top: '92%', left: '20%', size: '11px', opacity: 0.09, rotate: 2, mono: true },
  { text: 'LESSON 2 OF 5', top: '6%', left: '52%', size: '10px', opacity: 0.09, rotate: -1, mono: true },
  { text: 'FOUND IT', top: '38%', left: '92%', size: '10px', opacity: 0.08, rotate: -2, mono: true },

  // Questions an interviewer asks about a project
  { text: 'What breaks if this fails?', top: '66%', left: '68%', size: '13px', opacity: 0.09, rotate: 2 },
  { text: 'Walk me through a request', top: '90%', left: '3%', size: '13px', opacity: 0.09, rotate: -1 },
  { text: 'How does login work?', top: '22%', left: '88%', size: '12px', opacity: 0.08, rotate: -2 },
  { text: 'Why not a queue?', top: '48%', left: '78%', size: '12px', opacity: 0.07, rotate: 2 },

  // Repo diagnostic fragments
  { text: 'No demo link', top: '8%', left: '58%', size: '12px', opacity: 0.09, rotate: 2 },
  { text: 'Hook fails the scan', top: '56%', left: '86%', size: '12px', opacity: 0.08, rotate: -2 },
  { text: 'README.md', top: '40%', left: '58%', size: '11px', opacity: 0.09, rotate: 1, mono: true },
  { text: 'Score: 42 → 89', top: '20%', left: '38%', size: '12px', opacity: 0.09, rotate: -3, mono: true },
  { text: 'No setup steps', top: '78%', left: '82%', size: '11px', opacity: 0.07, rotate: 2 },
  { text: 'Add a screenshot', top: '96%', left: '48%', size: '11px', opacity: 0.07, rotate: -1, mono: true },
]

export default function HeroUiCollage() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {FRAGMENTS.map((f, i) => (
        <span
          key={i}
          // On a phone the text fills the width, so only the big, faint numbers fit behind it.
          className={`absolute whitespace-nowrap select-none ${f.weight ? '' : 'max-md:hidden'} ${f.mono ? 'font-mono uppercase tracking-[0.14em]' : 'font-sans'}`}
          style={{
            top: f.top,
            left: f.left,
            fontSize: f.size,
            opacity: f.opacity,
            transform: `rotate(${f.rotate}deg)`,
            color: f.color ?? '#17141F',
            fontWeight: f.weight ?? 600,
          }}
        >
          {f.text}
        </span>
      ))}
    </div>
  )
}
