export default function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={className}>
      Repo
      <span className="font-display italic text-dash-accent">Max</span>
    </span>
  )
}
