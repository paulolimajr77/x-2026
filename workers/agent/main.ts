// Entrada do worker (contêiner clinic-ai-worker): saúde, aviso do banco (LISTEN) e o laço.
// Variáveis em deploy/README.txt.
import { createServer } from 'node:http'
import { hostname } from 'node:os'
import pg from 'pg'
import { createWorkerDeps } from './deps'
import { createAgentTurnHandler } from './handlers/agent-turn-stub'
import { createSendMessageHandler } from './handlers/send-message'
import { createHealth } from './health'
import { runWorker } from './loop'

// Menos que o stop_grace_period do compose: sair antes de o Docker matar.
const SHUTDOWN_MS = 90_000
const RECONNECT_MS = 5_000

const log = (event: string) => process.stdout.write(`${JSON.stringify({ event })}\n`)

const deps = createWorkerDeps()
const onlyKinds = process.env.WORKER_KINDS?.split(',').map((k) => k.trim())
const handlers = [createAgentTurnHandler(deps), createSendMessageHandler(deps)].filter(
  (h) => !onlyKinds?.length || onlyKinds.includes(h.kind),
)

const controller = new AbortController()
const health = createHealth({ now: Date.now, version: process.env.APP_VERSION ?? 'dev' })

// O aviso que chega enquanto ninguém espera vale para a próxima espera.
let pending = false
let wake: (() => void) | null = null
function notify() {
  if (wake) wake()
  else pending = true
}
function waitForWake(ms: number): Promise<void> {
  if (pending) {
    pending = false
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      wake = null
      resolve()
    }
    const timer = setTimeout(done, ms)
    wake = done
  })
}

// Sem o LISTEN a fila anda do mesmo jeito, só que olhando a cada 30 s.
async function listen(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 })
  let lost = false
  const retry = () => {
    if (lost || controller.signal.aborted) return
    lost = true
    log('listen_lost')
    void client.end().catch(() => {})
    setTimeout(() => void listen(connectionString), RECONNECT_MS).unref()
  }
  client.on('error', retry)
  client.on('end', retry)
  client.on('notification', notify)
  try {
    await client.connect()
    await client.query('LISTEN app_jobs')
    log('listening')
    controller.signal.addEventListener('abort', () => void client.end().catch(() => {}))
    notify()
  } catch {
    retry()
  }
}

const server = createServer((req, res) => {
  if (req.url !== '/healthz') {
    res.writeHead(404).end()
    return
  }
  const { status, body } = health.check()
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
})
server.listen(Number(process.env.WORKER_HEALTH_PORT || 8081), '127.0.0.1')

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    log('stopping')
    controller.abort()
    setTimeout(() => process.exit(1), SHUTDOWN_MS).unref()
  })
}

if (process.env.WORKER_DATABASE_URL) void listen(process.env.WORKER_DATABASE_URL)
else log('listen_disabled')

log('started')
await runWorker({
  queue: deps.queue,
  handlers,
  concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
  waitForWake,
  onBeat: () => health.beat(),
  signal: controller.signal,
  workerId: `${hostname()}:${process.pid}`,
})
server.close()
log('stopped')
