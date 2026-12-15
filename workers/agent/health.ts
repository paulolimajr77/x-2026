// Saúde do worker: 200 só se CADA laço deu a volta há pouco (healthz.ts do Deskcomm).
export function createHealth({
  now,
  version,
  maxAgeMs = 60_000,
  loops,
}: {
  now: () => number
  version: string
  maxAgeMs?: number
  /** Laço -> idade máxima da última volta. Sem isto, só o da fila. */
  loops?: Record<string, number>
}) {
  const limits = loops ?? { queue: maxAgeMs }
  const last = new Map<string, number>()
  const age = (name: string) => {
    const at = last.get(name)
    return at === undefined ? null : now() - at
  }
  return {
    beat(name = 'queue') {
      last.set(name, now())
    },
    check() {
      const ages = Object.fromEntries(Object.keys(limits).map((name) => [name, age(name)]))
      const ok = Object.entries(limits).every(([name, max]) => {
        const value = ages[name]
        return typeof value === 'number' && value < max
      })
      const body = { ok, version, lastLoopAgeMs: age('queue') }
      return { status: ok ? 200 : 503, body: loops ? { ...body, loops: ages } : body }
    },
  }
}
