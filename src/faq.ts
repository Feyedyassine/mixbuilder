// Entry for the static /faq page: shared fonts + styles, and GA. No React — the
// page is plain HTML so crawlers and AI assistants can read it without running JS.
import '@fontsource-variable/chivo'
import '@fontsource-variable/chivo-mono'
import { initAnalytics } from '@/lib/analytics'
import { tipClicked, type TipSpot } from '@/lib/tip'
import '@/index.css'

initAnalytics()

// The page's tip links are plain HTML; count their clicks like the app's.
for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-tip]')) {
  a.addEventListener('click', () => tipClicked(a.dataset.tip as TipSpot))
}
