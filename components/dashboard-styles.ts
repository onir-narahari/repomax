// Shared classes for the signed-in dashboard. Colours are the dash-* tokens in app/globals.css.

const focus = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-dash-accent'
const button = `inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full transition-colors ${focus}`

/** One per view. Home has two, because scoring and Interview Prep are equal choices there. */
export const primaryButton = `${button} h-13 bg-dash-accent px-7 text-[15px] font-semibold text-dash-bg hover:bg-dash-accent-hover`
export const secondaryButton = `${button} h-11 border border-dash-control px-4 text-sm font-medium text-dash-text hover:bg-dash-hover sm:h-9`
/** For a span inside a row that is itself the link: it lights up with the row. */
export const rowAction = `${button} h-11 border border-dash-control px-4 text-sm font-medium text-dash-text group-hover:border-dash-muted sm:h-9`
/** The same, for the one row that holds the view's main action. */
export const rowActionPrimary = `${button} h-11 bg-dash-accent px-4 text-sm font-semibold text-dash-bg group-hover:bg-dash-accent-hover sm:h-9`
export const textButton = `inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded text-sm font-medium text-dash-secondary transition-colors hover:text-dash-text sm:min-h-9 ${focus}`

export const focusRing = focus
export const pane = 'flex-1 overflow-y-auto'
export const page = 'mx-auto w-full max-w-[69rem] px-5 py-8 sm:px-8 sm:py-12'
export const pageTitle = 'text-[30px] font-semibold leading-[34px] tracking-[-0.03em] text-dash-text sm:text-[40px] sm:leading-[44px]'
export const sectionTitle = 'text-xl font-semibold leading-7 tracking-[-0.01em] text-dash-text'
export const lead = 'mt-2 text-[15px] leading-6 text-dash-secondary'

export const panel = 'rounded-xl border border-dash-line bg-dash-surface'
/** A panel that is one big link or button. */
export const card = `group flex h-full w-full flex-col p-5 text-left transition-colors hover:border-dash-control hover:bg-dash-hover ${panel} ${focus}`
export const list = 'divide-y divide-dash-line border-y border-dash-line'
export const row = `group -mx-3 flex min-h-16 items-center gap-4 rounded-lg px-3 py-3 text-left transition-colors hover:bg-dash-hover ${focus}`
export const repoName = 'break-words font-mono text-sm font-medium leading-5 text-dash-text'
