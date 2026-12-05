import { OPEN_CONSENT_EVENT, analyticsEnabled } from '@/lib/analytics'
import { TIP_URL, tipClicked } from '@/lib/tip'

export default function Footer() {
  return (
    <footer className="mt-8 px-4 py-6 text-xs text-neutral-500">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-4 gap-y-2">
        <span className="text-neutral-600">© 2026 mixbuilder</span>
        <a href="/faq" className="transition hover:text-neutral-300">
          FAQ
        </a>
        <a href="#/privacy" className="transition hover:text-neutral-300">
          Privacy
        </a>
        <a href="#/terms" className="transition hover:text-neutral-300">
          Terms
        </a>
        <a
          href="https://github.com/Feyedyassine/mixbuilder"
          target="_blank"
          rel="noreferrer"
          className="transition hover:text-neutral-300"
        >
          Source
        </a>
        <a
          href={TIP_URL}
          target="_blank"
          rel="noreferrer"
          onClick={() => tipClicked('footer')}
          className="text-signal-500 transition hover:text-signal-400"
        >
          Buy me a coffee ☕
        </a>
        {analyticsEnabled() && (
          <button
            className="transition hover:text-neutral-300"
            onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_EVENT))}
          >
            Cookie settings
          </button>
        )}
      </div>
    </footer>
  )
}
