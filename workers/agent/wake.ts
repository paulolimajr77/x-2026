// A espera do laço. Com o aviso do banco (LISTEN) dorme o tempo pedido; sem ele, olha a fila de
// poucos em poucos segundos, para a mensagem não demorar a sair. A geração é a de soneca.ts do
// Deskcomm: o aviso que chega com o laço trabalhando faz o laço perguntar de novo, sem guardar um
// "pendente" que cortaria uma espera qualquer lá na frente.
export const POLL_MS = 2_000

export function createWaker() {
  let listening = false
  let generation = 0
  let wake: (() => void) | null = null
  return {
    setListening(value: boolean) {
      listening = value
    },
    notify() {
      generation += 1
      wake?.()
    },
    generation: () => generation,
    /** `pollMs`: de quanto em quanto olhar sem o LISTEN (o recuo da fila vazia alonga). */
    wait(ms: number, pollMs = POLL_MS): Promise<void> {
      // A espera anterior foi abandonada (acabou um job): encerra-a para não roubar o aviso.
      wake?.()
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer)
          wake = null
          resolve()
        }
        const timer = setTimeout(done, listening ? ms : Math.min(ms, pollMs))
        wake = done
      })
    },
  }
}
