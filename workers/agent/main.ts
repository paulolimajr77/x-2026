// Entrada do worker (contêiner clinic-ai-worker): saúde, aviso do banco (LISTEN) e o laço.
// Variáveis em deploy/README.txt.
import { createServer } from 'node:http'
import { hostname } from 'node:os'
import pg from 'pg'
import { createCronDb, runCronLoop } from '@/lib/cron/scheduler'
import { isFakeTransport } from '@/lib/ai/fake-model'
import { intervaloDoPollingDoEnv, tetoDoRecuoDoEnv } from '@/lib/queue/recuo'
import { armShutdown, hasSchema } from './boot'
import { runCatalogSync } from './catalog'
import { runTracePurge } from './trace-purge'
import { runChannelWatch } from './channels'
import { createWorkerDeps } from './deps'
import { createMediaPersistDeps } from './media-deps'
import { createMediaPersistDeps } from './media-deps'
import { createAgentTurnHandler } from './handlers/agent-turn'
import { createAgentTurnHandler as createTurnCheckHandler } from './handlers/agent-turn-stub'
import { createKbIndexHandler } from './handlers/kb-index'
import { createMediaPersistHandler } from './handlers/media-persist'
import { createMediaPersistHandler } from './handlers/media-persist'
import { createSendMessageHandler } from './handlers/send-message'
import { createHealth } from './health'
import { LEASE_MAX_MS, runWorker } from './loop'
import { createWaker } from './wake'

// Volta do agendador, espalhamento, recuo da falha e disparos por volta: padrões do Deskcomm.
const CRON = { intervalMs: 30_000, staggerWindowMs: 60_000, retryBaseMs: 30_000, batchSize: 100 }
const RECONNECT_MS = 5_000

const log = (event: string, detail?: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ event, ...detail })}\n`)
const warn = (message: string) => log(message)

// Os dois são opcionais; valor inválido avisa e fica no padrão (recuo.ts).
const idleMaxMs = tetoDoRecuoDoEnv(process.env.QUEUE_IDLE_MAX_INTERVAL_MS, {
  nome: 'QUEUE_IDLE_MAX_INTERVAL_MS',
  avisar: warn,
})
const leaseMaxMs = intervaloDoPollingDoEnv(process.env.QUEUE_LEASE_MAX_MS, {
  nome: 'QUEUE_LEASE_MAX_MS',
  padraoMs: LEASE_MAX_MS,
  avisar: warn,
})

const deps = createWorkerDeps()
const onlyKinds = process.env.WORKER_KINDS?.split(',').map((k) => k.trim())
const handlers = [
  // Desligado, o job só registra se a IA podia responder.
  process.env.AGENT_TURN_ENABLED === 'true'
    ? createAgentTurnHandler(deps)
    : createTurnCheckHandler(deps),
  createSendMessageHandler(deps),
  createKbIndexHandler(deps.knowledge),
  createMediaPersistHandler(createMediaPersistDeps(deps.catalogDb)),
  createMediaPersistHandler(createMediaPersistDeps(deps.catalogDb)),
].filter((h) => !onlyKinds?.length || onlyKinds.includes(h.kind))

const controller = new AbortController()
const health = createHealth({
  now: Date.now,
  version: process.env.APP_VERSION ?? 'dev',
  loops: {
    // Com o recuo ligado a fila dorme até o teto dele.
    queue: Math.max(60_000, (idleMaxMs ?? 0) + 30_000),
    cron: 5 * 60_000,
    channels: 5 * 60_000,
    // De hora em hora; no transporte falso o catálogo não roda.
    ...(isFakeTransport() ? {} : { catalog: 2 * 3_600_000 }),
  },
})

const waker = createWaker()

// Sem o LISTEN a fila anda do mesmo jeito, olhando a cada 2 s.
let listener: pg.Client | null = null
controller.signal.addEventListener('abort', () => void listener?.end().catch(() => {}))

async function listen(connectionString: string): Promise<void> {
  if (controller.signal.aborted) return
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 })
  let lost = false
  const retry = () => {
    if (lost || controller.signal.aborted) return
    lost = true
    waker.setListening(false)
    log('listen_lost')
    void client.end().catch(() => {})
    setTimeout(() => void listen(connectionString), RECONNECT_MS).unref()
  }
  client.on('error', retry)
  client.on('end', retry)
  client.on('notification', () => waker.notify())
  try {
    await client.connect()
    await client.query('LISTEN app_jobs')
    log('listening')
    waker.setListening(true)
    listener = client
    waker.notify()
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
    armShutdown(controller, (code) => process.exit(code))
    waker.notify()
  })
}

if (process.env.WORKER_DATABASE_URL) void listen(process.env.WORKER_DATABASE_URL)
else log('listen_disabled')

// Sem a migration desta versão o worker não sobe: o Docker reinicia até ela chegar.
if (!(await hasSchema(deps.catalogDb))) {
  log('schema_missing')
  process.exit(1)
}

log('started')
// Fora dos laços esperados no desligamento.
void runCatalogSync(deps.catalogDb, controller.signal, () => health.beat('catalog'))
void runChannelWatch(deps.catalogDb, controller.signal, () => health.beat('channels'))
void runTracePurge(deps.catalogDb, controller.signal)
await Promise.all([
  runWorker({
    queue: deps.queue,
    handlers,
    concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
    waitForWake: (ms, pollMs) => waker.wait(ms, pollMs),
    wakeGeneration: () => waker.generation(),
    onBeat: () => health.beat(),
    signal: controller.signal,
    workerId: `${hostname()}:${process.pid}`,
    idleMaxMs,
    leaseMaxMs,
  }),
  runCronLoop(createCronDb(deps.catalogDb), CRON, log, controller.signal, () =>
    health.beat('cron'),
  ),
])
server.close()
log('stopped')
