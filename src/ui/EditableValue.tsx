import { useRef, useState, type ReactNode } from 'react'

// A value on a track row that turns into a text field when clicked. Enter or clicking
// away saves, Escape cancels. Something unreadable stays open and marked on Enter, and
// is dropped on clicking away.

export default function EditableValue<T extends string | number>({
  value,
  label,
  hint,
  parse,
  onSave,
  inputClassName,
  numeric = false,
  children,
}: {
  value: string
  /** What the button does, for screen readers: "Correct BPM of Glue". */
  label: string
  hint: string
  /** Null when the text isn't a valid value. */
  parse: (text: string) => T | null
  onSave: (value: T) => void
  inputClassName: string
  numeric?: boolean
  children: ReactNode
}) {
  const [draft, setDraft] = useState<string | null>(null)
  // Removing a focused field also blurs it; this keeps that from saving a second time.
  const settled = useRef(false)

  if (draft === null) {
    return (
      <button
        type="button"
        aria-label={label}
        title={hint}
        onClick={() => {
          settled.current = false
          setDraft(value)
        }}
        className="shrink-0 cursor-text border-b border-dotted border-transparent transition-colors hover:border-neutral-400 focus-visible:border-neutral-400 pointer-coarse:border-neutral-600"
      >
        {children}
      </button>
    )
  }

  const parsed = parse(draft)
  const close = (save: boolean) => {
    if (settled.current) return
    settled.current = true
    setDraft(null)
    if (save && parsed !== null && String(parsed) !== value) onSave(parsed)
  }

  return (
    <input
      autoFocus
      value={draft}
      aria-label={label}
      aria-invalid={parsed === null}
      inputMode={numeric ? 'decimal' : 'text'}
      autoComplete="off"
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => close(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && parsed !== null) close(true)
        if (e.key === 'Escape') close(false)
      }}
      // 16px on phones: iOS zooms the page into anything smaller.
      className={`shrink-0 rounded border bg-neutral-950 px-1 py-0.5 text-center font-mono text-base text-neutral-100 outline-none sm:text-sm ${
        parsed === null ? 'border-red-400' : 'border-signal-500'
      } ${inputClassName}`}
    />
  )
}
