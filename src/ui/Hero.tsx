import HowItWorks from '@/ui/HowItWorks'
import MobileNotice from '@/ui/MobileNotice'

// Empty-state landing (collapses to the header once tracks are added). Keep copy in
// sync with the prerendered version in index.html.
export default function Hero({
  onAdd,
  onAddFolder,
  busy,
  status,
}: {
  onAdd: () => void
  onAddFolder?: () => void
  busy: boolean
  status: string | null
}) {
  return (
    <div className="flex w-full max-w-2xl flex-col items-center gap-6 py-4">
      <div className="flex max-w-xl flex-col items-center gap-3 text-center">
        <h1 className="text-5xl font-semibold tracking-tight text-neutral-100 sm:text-6xl">
          mix<span className="text-signal-500">builder</span>
        </h1>
        <p className="text-lg text-neutral-300">
          Turn your tracks into a set that flows.{' '}
          <span className="text-signal-500">100% free to use.</span>
        </p>
        <p className="text-sm text-neutral-500">
          mixbuilder analyzes each track&apos;s BPM, key, energy and structure, then sequences your
          playlist into a mixed set — warm-up to peak to close.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          className="rounded-lg bg-signal-500 px-5 py-2.5 font-semibold text-neutral-950 transition hover:bg-signal-400 disabled:opacity-40"
          onClick={onAdd}
          disabled={busy}
        >
          Add tracks
        </button>
        {onAddFolder && (
          <button
            className="rounded-lg border border-neutral-700 px-5 py-2.5 font-semibold text-neutral-200 transition hover:border-neutral-500 hover:text-neutral-100 disabled:opacity-40"
            onClick={onAddFolder}
            disabled={busy}
          >
            Add folder
          </button>
        )}
      </div>
      <div
        className={`h-4 font-mono text-xs ${
          status?.startsWith('analyzing') ? 'animate-pulse text-purple-400' : 'text-signal-500'
        }`}
      >
        {status}
      </div>
      <MobileNotice />
      <div className="w-full">
        <HowItWorks />
      </div>
    </div>
  )
}
