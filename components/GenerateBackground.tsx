export default function GenerateBackground() {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden bg-dash-bg" aria-hidden="true">
      {/* Soft purple glow behind the headline and input */}
      <div
        className="absolute inset-0"
        style={{ background: 'radial-gradient(ellipse 50% 38% at 50% 34%, rgba(107, 63, 230, 0.07) 0%, transparent 72%)' }}
      />
      <div className="gen-grid absolute inset-0" />
    </div>
  )
}
