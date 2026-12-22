// As preferências DESTE APARELHO por tipo de aviso (porte de lib/notifications/prefs.ts do Deskcomm,
// só os 3 tipos daqui): na tela, no navegador e som. Ficam no armazenamento do navegador, por
// pessoa E por clínica: quem divide o computador, ou tem duas clínicas, não herda a escolha do outro.
// Qualquer coisa estranha guardada cai no padrão (tudo ligado): avisar a mais incomoda, avisar a menos
// deixa o paciente sem resposta.
import { NOTIFY_KINDS, type NotifyKind } from './kinds'

export const PREF_CHANNELS = ['screen', 'browser', 'sound'] as const
export type PrefChannel = (typeof PREF_CHANNELS)[number]
export type KindPrefs = Record<PrefChannel, boolean>
export type DevicePrefs = Record<NotifyKind, KindPrefs>

export const NOTIFY_KIND_IDS = Object.keys(NOTIFY_KINDS) as NotifyKind[]

const allOn = (): KindPrefs => ({ screen: true, browser: true, sound: true })

export const DEFAULT_PREFS: DevicePrefs = Object.fromEntries(
  NOTIFY_KIND_IDS.map((kind) => [kind, allOn()]),
) as DevicePrefs

export const prefsKey = (userId: string, orgId: string) => `notify.prefs.${userId}.${orgId}`

export function parsePrefs(raw: string | null): DevicePrefs {
  const out = structuredClone(DEFAULT_PREFS)
  if (!raw) return out
  try {
    const stored: unknown = JSON.parse(raw)
    if (typeof stored !== 'object' || stored === null) return out
    for (const kind of NOTIFY_KIND_IDS) {
      const one = (stored as Record<string, unknown>)[kind]
      if (typeof one !== 'object' || one === null) continue
      for (const channel of PREF_CHANNELS) {
        const value = (one as Record<string, unknown>)[channel]
        if (typeof value === 'boolean') out[kind][channel] = value
      }
    }
  } catch {
    // JSON quebrado: vale o padrão
  }
  return out
}

export function readPrefs(userId: string, orgId: string): DevicePrefs {
  if (typeof window === 'undefined') return structuredClone(DEFAULT_PREFS)
  try {
    return parsePrefs(window.localStorage.getItem(prefsKey(userId, orgId)))
  } catch {
    return structuredClone(DEFAULT_PREFS)
  }
}

/** `false` = o navegador não deixou guardar (armazenamento bloqueado ou cheio). */
export function writePrefs(userId: string, orgId: string, prefs: DevicePrefs): boolean {
  try {
    window.localStorage.setItem(prefsKey(userId, orgId), JSON.stringify(prefs))
    window.dispatchEvent(new Event(PREFS_EVENT))
    return true
  } catch {
    return false
  }
}

/** Aviso a quem escuta nesta mesma aba (o evento `storage` só chega às outras). */
export const PREFS_EVENT = 'notify-prefs-changed'

/** Sem saber quem é a pessoa (a rota de aviso caiu), vale o padrão do tipo. */
export function kindPrefs(userId: string | null, orgId: string, kind: NotifyKind): KindPrefs {
  return userId ? readPrefs(userId, orgId)[kind] : allOn()
}
