import { once } from 'node:events'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { WebSocket, WebSocketServer } from 'ws'

const host = '127.0.0.1'

// All clients see the same 30-second cycle, independent of polling frequency.
function frame(start, ts) {
  const seconds = (ts - start) / 1000
  const phase = Math.floor(seconds / 6) % 5
  const wave = (base, amplitude) => Number((base + amplitude * Math.sin(seconds + base)).toFixed(2))
  const reading = (value, quality = 'good') => ({ value, ts, quality })
  const open = phase === 4
  return JSON.stringify({
    tr1: { voltage: wave(10.46, 0.09) },
    tr2: { voltage: wave(10.32, 0.09) },
    qf101: { power: wave(2.84, 0.13), closed: true },
    qf102: { power: wave(open ? 1.25 : 1.96, 0.13), closed: true },
    qf100: { closed: false },
    qf111: { current: reading(wave(phase === 1 ? 172 : 126.8, 6)), closed: true },
    qf112: { current: phase === 2 ? reading(null, 'bad') : reading(wave(94.2, 7)), closed: true },
    qf121: { current: phase === 3 ? reading(null, 'offline') : reading(wave(108.5, 8)), closed: true },
    qf122: { current: open ? 0 : wave(68.3, 9), closed: !open }
  })
}

function localRequest({ headers, socket }) {
  const { origin, host: authority } = headers
  return (authority === `${host}:${socket.localPort}` || authority === `localhost:${socket.localPort}`) &&
    (origin === undefined || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin))
}

export async function startDemoGateway({ port = 8790, now = Date.now } = {}) {
  const start = now()
  const server = createServer((request, response) => {
    if (!localRequest(request)) return response.writeHead(403).end()
    if (request.url !== '/data') return response.writeHead(404).end()
    if (request.method !== 'GET') return response.writeHead(405, { Allow: 'GET' }).end()
    const { origin } = request.headers
    if (origin) response.setHeader('Access-Control-Allow-Origin', origin)
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin'
    }).end(frame(start, now()))
  })

  const stream = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  server.on('upgrade', (request, socket, head) => {
    if (!localRequest(request)) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    if (request.url !== '/stream') return socket.end('HTTP/1.1 404 Not Found\r\n\r\n')
    stream.handleUpgrade(request, socket, head, client => {
      client.on('error', () => client.terminate())
      client.once('message', () => client.close(1008, 'Read only'))
      client.send(frame(start, now()))
    })
  })

  server.listen(port, host)
  await once(server, 'listening')
  const address = server.address()
  const timer = setInterval(() => {
    if (!stream.clients.size) return
    const payload = frame(start, now())
    for (const client of stream.clients) {
      if (client.readyState === WebSocket.OPEN && !client.bufferedAmount) client.send(payload)
    }
  }, 1000)

  let closing
  return {
    port: address.port,
    httpUrl: `http://${host}:${address.port}/data`,
    wsUrl: `ws://${host}:${address.port}/stream`,
    close() {
      if (closing) return closing
      closing = Promise.all([once(server, 'close'), once(stream, 'close')])
      clearInterval(timer)
      server.close()
      server.closeAllConnections()
      stream.close()
      for (const client of stream.clients) client.terminate()
      return closing
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gateway = await startDemoGateway()
  console.log('本机只读演示网关，按 Ctrl+C 停止', gateway.httpUrl, gateway.wsUrl)
  process.once('SIGINT', gateway.close)
  process.once('SIGTERM', gateway.close)
}
