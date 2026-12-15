// Releitura pedida pelos eventos (porte de hooks/inbox/recargaDasConversas.ts do Deskcomm): a rajada
// vira uma só, e a que já está em voo não é atropelada: termina e relê de novo.

export type Reloader<T> = {
  /** Relê depois da janela. */
  request: () => void
  /** Relê já; com uma em voo, devolve essa (e relê de novo depois). */
  now: () => Promise<T>
  /** A tela mudou por evento: a resposta que está em voo é mais velha que ela. */
  touch: () => void
  cancel: () => void
  /** Troca a função de leitura (a tela redesenhou). */
  use: (run: () => Promise<T>) => void
}

export function createReloader<T>(run: () => Promise<T>, windowMs: number): Reloader<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let current: Promise<T> | null = null
  let dirty = false

  const now = () => {
    if (current) {
      dirty = true
      return current
    }
    current = run().finally(() => {
      current = null
      if (dirty) request()
      dirty = false
    })
    return current
  }
  const request = () => {
    timer ??= setTimeout(() => {
      timer = undefined
      // Falhou: a releitura de segurança cobre.
      now().catch(() => {})
    }, windowMs)
  }
  return {
    request,
    now,
    use: (next) => {
      run = next
    },
    touch: () => {
      if (current) dirty = true
    },
    cancel: () => {
      clearTimeout(timer)
      timer = undefined
      dirty = false
    },
  }
}
