'use client'
// Ponto único do navegador: em qual clínica a tela foi desenhada. Toda ação que grava recebe
// esse id (useRenderedClinic) e o servidor o compara com a clínica ativa (getOrgForWrite).
//
// O id vem do MESMO desenho do servidor que trouxe os dados da tela (cada página envolve o seu
// conteúdo em ClinicScope); nunca é relido na hora do envio.
// - A tela foi redesenhada já em outra clínica (a troca foi feita em outra aba): a chave muda e
//   os formulários recomeçam com os dados dela. O rascunho antigo não segue para a nova.
// - Navegação sem recarregar depois da troca: o menu (casca) continua o da clínica anterior e a
//   página já é da outra. A pessoa não sabe em qual está: avisa e não deixa gravar.
// - Desencontrou uma vez, a recusa vale até o carregamento completo da página: um redesenho que
//   iguale menu e página (ex.: o ícone do tema) não torna gravável o que foi escrito antes.
// - Página sem ClinicScope: o id vai vazio e o servidor recusa (falha fechada).
import { useTranslations } from 'next-intl'
import { createContext, useContext, useLayoutEffect, useSyncExternalStore } from 'react'
import { Alert } from '@/components/ui/alert'

const ShellClinicContext = createContext('')
const RenderedClinicContext = createContext('')

// Fica na memória do documento, fora do React: sobrevive a navegação, redesenho e remontagem,
// e só o carregamento completo zera. Só o navegador escreve aqui (efeito não roda no servidor).
let mismatchSeen = false
const listeners = new Set<() => void>()

function rememberMismatch() {
  if (mismatchSeen) return
  mismatchSeen = true
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Posto pelo layout autenticado: a clínica que o menu está mostrando. */
export function ShellClinic({ orgId, children }: { orgId: string; children: React.ReactNode }) {
  return <ShellClinicContext.Provider value={orgId}>{children}</ShellClinicContext.Provider>
}

/** Posto por cada página que grava, com a clínica dos dados que ela carregou. */
export function ClinicScope({ orgId, children }: { orgId: string; children: React.ReactNode }) {
  const t = useTranslations('shell')
  const mismatch = useContext(ShellClinicContext) !== orgId
  const seen = useSyncExternalStore(
    subscribe,
    () => mismatchSeen,
    () => false,
  )
  useLayoutEffect(() => {
    if (mismatch) rememberMismatch()
  }, [mismatch])
  const blocked = mismatch || seen
  return (
    <RenderedClinicContext.Provider key={orgId} value={blocked ? '' : orgId}>
      {blocked ? (
        <Alert variant="danger" className="mb-4">
          {t('clinicChanged')}
        </Alert>
      ) : null}
      {children}
    </RenderedClinicContext.Provider>
  )
}

/** Id a mandar em toda ação que grava. Vazio = o servidor recusa. */
export function useRenderedClinic(): string {
  return useContext(RenderedClinicContext)
}
