/** An empty property in a multi-selection means there is no single design value. */
export function sharedValue<T, V>(items: T[], read: (item: T) => V): V | undefined {
  if (!items.length) return undefined
  const first = read(items[0])
  for (let i = 1; i < items.length; i++) if (read(items[i]) !== first) return undefined
  return first
}
