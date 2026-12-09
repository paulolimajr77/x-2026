// A preferência "painel de profissionais neste aparelho", compartilhada pela agenda e por Meu perfil.
// Sem armazenamento (janela privativa, bloqueio), vale só até recarregar a página.
import { PANEL_MODES, PANEL_STORAGE_KEY, type PanelMode } from './schema'

const listeners = new Set<() => void>()
let memory: PanelMode | null = null

export function readPanel(): PanelMode {
  if (memory) return memory
  try {
    const stored = window.localStorage.getItem(PANEL_STORAGE_KEY) as PanelMode
    return PANEL_MODES.includes(stored) ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

export function writePanel(mode: PanelMode): void {
  memory = mode
  try {
    window.localStorage.setItem(PANEL_STORAGE_KEY, mode)
  } catch {
    // Só deixa de ser lembrado.
  }
  for (const listener of listeners) listener()
}

export function subscribe(listener: () => void): () => void {
  // Quem mudou a preferência do outro lado (Meu perfil ou agenda) vale ao assinar de novo.
  memory = null
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
