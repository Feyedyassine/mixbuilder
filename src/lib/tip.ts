import { trackEvent } from '@/lib/analytics'

/** mixbuilder's tip page. A plain link: nothing loads from Ko-fi until someone clicks it. */
export const TIP_URL = 'https://ko-fi.com/mixbuilder'

export type TipSpot = 'footer' | 'export' | 'faq'

/** Counts clicks on a tip link, by where it was. */
export const tipClicked = (from: TipSpot) => trackEvent('tip_clicked', { from })
