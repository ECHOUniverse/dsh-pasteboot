/**
 * Line counting for pasted text.
 *
 * The rule is deliberately small and pure: text is split on real line breaks
 * (`\n`, `\r\n` and legacy `\r` all count as one break), and trailing empty
 * lines caused by a final newline are ignored. Nothing trims or rewrites the
 * text itself — the original bytes are what reach the model.
 */

/** Minimum lines for a fold; kept local to avoid a shared->shared cycle. */
const MIN_LINES = 2

/**
 * Number of lines a paste would occupy, ignoring trailing empty lines.
 *
 * @param text - candidate clipboard text, used verbatim by callers.
 * @returns the line count; 0 for an empty/blank-only document.
 */
export function countLines(text: string): number {
  if (text.length === 0) return 0
  const parts = text.split(/\r\n|\r|\n/u)
  let end = parts.length
  // A final newline produces an empty trailing segment; several trailing empty
  // lines are still the same "one newline at the end" case.
  while (end > 0 && parts[end - 1] === '') end -= 1
  return end
}

/**
 * Whether a pasted payload should fold into a chip.
 *
 * @param text - clipboard text.
 * @returns true when the text spans at least two non-trailing lines.
 */
export function isFoldableText(text: string): boolean {
  return countLines(text) >= MIN_LINES
}
