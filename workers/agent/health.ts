// Saúde do worker: 200 só se o laço deu a volta há pouco.
export function createHealth({
  now,
  version,
  maxAgeMs = 60_000,
}: {
  now: () => number
  version: string
  maxAgeMs?: number
}) {
  let last: number | null = null
  return {
    beat() {
      last = now()
    },
    check() {
      const lastLoopAgeMs = last === null ? null : now() - last
      const ok = lastLoopAgeMs !== null && lastLoopAgeMs < maxAgeMs
      return { status: ok ? 200 : 503, body: { ok, version, lastLoopAgeMs } }
    },
  }
}
