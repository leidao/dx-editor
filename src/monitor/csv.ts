import type { Scalar } from './model'

// Prefix potentially executable text and escape a literal leading apostrophe the same way.
const protectedPrefix = /^(?:'|\s*[\t\r\n=+\-@＝＋－＠])/u

export function encodeCsvCell(value: Scalar | undefined) {
  if (typeof value !== 'string') return String(value ?? '')
  const text = protectedPrefix.test(value) ? "'" + value : value
  return !text || /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function decodeCsvText(text: string | undefined) {
  return text?.startsWith("'") && protectedPrefix.test(text.slice(1)) ? text.slice(1) : text
}
