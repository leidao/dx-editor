type ChildKey = string | number

/** Reads through an Immer draft allocate proxies. Compare the two plain
 * snapshots first, following a path in the draft only to apply an actual edit. */
export function reconcileSnapshot(draft: any, data: any, previous = draft): void {
  const path: ChildKey[] = []

  function writable() {
    let node = draft
    for (const key of path) node = node[key]
    return node
  }

  function compare(before: any, after: any, key: ChildKey) {
    const value = after[key]
    if (!Object.hasOwn(before, key)) {
      writable()[key] = value
      return
    }
    const old = before[key]
    if (Object.is(old, value)) return
    if (old !== null && value !== null && typeof old === 'object' && typeof value === 'object'
      && Array.isArray(old) === Array.isArray(value)) {
      path.push(key)
      walk(old, value)
      path.pop()
    } else {
      writable()[key] = value
    }
  }

  function walk(before: any, after: any) {
    if (Array.isArray(after)) {
      if (before.length > after.length) writable().length = after.length
      for (let i = 0; i < after.length; i++) compare(before, after, i)
      return
    }
    for (const key of Object.keys(before)) {
      if (!Object.hasOwn(after, key)) delete writable()[key]
    }
    for (const key of Object.keys(after)) compare(before, after, key)
  }

  walk(previous, data)
}
