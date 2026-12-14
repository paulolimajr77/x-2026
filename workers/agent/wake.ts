// A espera do laço. Com o aviso do banco (LISTEN) dorme o tempo pedido; sem ele, olha a fila de
// poucos em poucos segundos, para a mensagem não demorar a sair.
const POLL_MS = 2_000

export function createWaker() {
  let listening = false
  // O aviso que chega sem ninguém esperando vale para a próxima espera.
  let pending = false
  let wake: (() => void) | null = null
  return {
    setListening(value: boolean) {
      listening = value
    },
    notify() {
      if (wake) wake()
      else pending = true
    },
    wait(ms: number): Promise<void> {
      if (pending) {
        pending = false
        return Promise.resolve()
      }
      // A espera anterior foi abandonada (acabou um job): encerra-a para não roubar o aviso.
      wake?.()
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer)
          wake = null
          resolve()
        }
        const timer = setTimeout(done, listening ? ms : Math.min(ms, POLL_MS))
        wake = done
      })
    },
  }
}
