// Sons do produto, feitos na hora (porte de lib/notifications/sounds.ts do Deskcomm): sem arquivo.
export const SOUND_IDS = ['message', 'attention', 'silent'] as const
export type SoundId = (typeof SOUND_IDS)[number]

const PEAK = 0.08
let ctx: AudioContext | null = null

function audioContextCtor(): typeof AudioContext | undefined {
  return (
    globalThis.AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  )
}

function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = audioContextCtor()
  if (!Ctor) return null
  if (!ctx) {
    ctx = new Ctor()
    ctx.onstatechange = notifyAudio // o navegador libera sozinho no gesto: a tela precisa saber
  }
  return ctx
}

/**
 * O navegador só deixa o som tocar depois de um gesto (clique, toque ou tecla) NESTA página carregada:
 * um contexto criado antes disso fica 'suspended' e o aviso chega mudo. A casca destrava no primeiro gesto
 * (`useAudioUnlock`) e a tela de Notificações mostra o estado.
 */
export type AudioState = 'running' | 'suspended' | 'unsupported'
const listeners = new Set<() => void>()
const notifyAudio = () => listeners.forEach((fn) => fn())

export function subscribeAudio(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => void listeners.delete(onChange)
}

export function audioState(): AudioState {
  if (typeof window === 'undefined') return 'suspended'
  if (!ctx) return audioContextCtor() ? 'suspended' : 'unsupported'
  return ctx.state === 'running' ? 'running' : 'suspended'
}

/** Chamar DENTRO de um gesto da pessoa: cria o contexto (se faltar) e o libera. */
export async function unlockAudio(): Promise<void> {
  const audio = audioContext()
  if (!audio) return
  try {
    await audio.resume()
  } catch {
    // o navegador ainda recusa: o estado segue 'suspended'
  }
  notifyAudio()
}

function beep(audio: AudioContext, freq: number, duration: number, type: OscillatorType, at = 0) {
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  const t = audio.currentTime + at
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(PEAK, t + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  osc.connect(gain)
  gain.connect(audio.destination)
  osc.start(t)
  osc.stop(t + duration + 0.02)
}

/** O navegador pode recusar o som (aba nunca clicada): o aviso aparece sem som, nunca falha. */
export function playSound(id: SoundId): void {
  if (id === 'silent') return
  try {
    const audio = audioContext()
    if (!audio) return
    void audio.resume().catch(() => undefined)
    if (id === 'message') {
      beep(audio, 880, 0.09, 'sine')
      beep(audio, 1174, 0.11, 'sine', 0.1)
    } else {
      beep(audio, 740, 0.12, 'triangle')
      beep(audio, 740, 0.12, 'triangle', 0.16)
    }
  } catch {
    // sem som
  }
}

/**
 * O som que a clínica escolheu para "Aguarda uma pessoa" (a rota entrega o arquivo da sessão). Se o
 * arquivo não carregar ou o navegador recusar, toca o do produto: o aviso nunca fica sem som por isso.
 */
export function playCustomSound(url: string, fallback: SoundId): void {
  try {
    const audio = new Audio(url)
    audio.volume = 0.6
    let fell = false // play() recusado e o evento 'error' podem vir juntos: a reserva toca uma vez
    const fall = () => {
      if (!fell) playSound(fallback)
      fell = true
    }
    void audio.play().catch(fall)
    audio.addEventListener('error', fall, { once: true })
  } catch {
    playSound(fallback)
  }
}
