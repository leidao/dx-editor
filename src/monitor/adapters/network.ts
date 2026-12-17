import type { SourceConfig } from '../model'

export type Timer = ReturnType<typeof setTimeout>
export type RuntimeIO = {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => Timer
  clearTimeout: (timer: Timer) => void
  frame?: (fn: () => void) => () => void
  fetch: typeof fetch
  socket: (url: string) => WebSocket
}

type Events = {
  open: () => void
  receive: (data: unknown) => boolean
  fail: (message: string, quality: 'offline' | 'bad') => void
}

const MAX_BYTES = 1024 * 1024

class InvalidBody extends Error {}

// Check the decoded body as it arrives, including compressed and chunked responses.
async function readBody(response: Response) {
  if (!response.body) throw new InvalidBody('响应为空')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  function decode(bytes?: Uint8Array) {
    try { return decoder.decode(bytes, { stream: !!bytes }) }
    catch { throw new InvalidBody('响应不是有效的 UTF-8') }
  }
  let size = 0, text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decode()
    size += value.byteLength
    if (size > MAX_BYTES) throw new InvalidBody('响应超过 1 MiB')
    text += decode(value)
  }
}

function deliver(text: string, events: Events) {
  let data: unknown
  try { data = JSON.parse(text) } catch { return events.fail('无效的 JSON', 'bad') }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return events.fail('需要 JSON 对象', 'bad')
  return events.receive(data)
}

export function poll(source: SourceConfig, io: RuntimeIO, events: Events) {
  let timer: Timer, active: AbortController
  const again = () => { timer = io.setTimeout(request, source.intervalMs) }

  async function request() {
    const controller = active = new AbortController()
    const { signal } = controller
    timer = io.setTimeout(() => {
      controller.abort()
      again()
      events.fail('HTTP 请求超时', 'offline')
    }, Math.min(source.staleMs, 10000))
    let body: string
    try {
      const response = await io.fetch(source.url, {
        method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
        referrerPolicy: 'no-referrer', signal
      })
      if (signal.aborted) return
      if (!response.ok) throw new Error('HTTP ' + response.status)
      body = await readBody(response)
    } catch (error) {
      if (signal.aborted) return
      io.clearTimeout(timer)
      controller.abort()
      again()
      events.fail(error instanceof Error ? error.message : 'HTTP 连接失败', error instanceof InvalidBody ? 'bad' : 'offline')
      return
    }
    if (signal.aborted) return
    io.clearTimeout(timer)
    again()
    deliver(body, events)
  }

  void request()
  return () => {
    io.clearTimeout(timer)
    active.abort()
  }
}

export function listen(source: SourceConfig, io: RuntimeIO, events: Events) {
  let current: WebSocket | undefined, timer: Timer
  let delay = 1000

  function close() {
    io.clearTimeout(timer)
    if (!current) return
    const ws = current
    current = undefined
    ws.onmessage = ws.onerror = ws.onopen = ws.onclose = null
    ws.close()
  }

  function retry() {
    close()
    timer = io.setTimeout(open, delay)
    events.fail('连接中断，' + delay / 1000 + ' 秒后重试', 'offline')
    delay = Math.min(30000, delay * 2)
  }

  function open() {
    let ws: WebSocket
    try { ws = current = io.socket(source.url) } catch { return retry() }
    timer = io.setTimeout(retry, Math.min(source.staleMs, 10000))
    ws.onopen = () => {
      if (current !== ws) return
      io.clearTimeout(timer)
      events.open()
    }
    ws.onerror = ws.onclose = () => { if (current === ws) retry() }
    ws.onmessage = ({ data }) => {
      if (current !== ws) return
      if (typeof data !== 'string') return events.fail('仅接受文本消息', 'bad')
      if (data.length > MAX_BYTES || new TextEncoder().encode(data).length > MAX_BYTES) {
        return events.fail('消息超过 1 MiB', 'bad')
      }
      if (deliver(data, events)) delay = 1000
    }
  }

  open()
  return close
}
