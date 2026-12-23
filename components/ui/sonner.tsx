'use client'
// Onde os avisos aparecem: canto inferior direito (ORDENS 52), acima do que ocupa o rodapé
// (`--footer-occupied`, ver useOccupiedFooter). No celular, com a largura inteira. Até 3 na tela.
import { useTranslations } from 'next-intl'
import { Toaster as Sonner } from 'sonner'

export function Toaster() {
  const t = useTranslations('notices')
  return (
    <Sonner
      containerAriaLabel={t('region')}
      position="bottom-right"
      visibleToasts={3}
      closeButton
      offset={{ right: 16, bottom: 'calc(16px + var(--footer-occupied, 0px))' }}
      mobileOffset={{
        left: 12,
        right: 12,
        bottom: 'calc(12px + max(env(safe-area-inset-bottom, 0px), var(--footer-occupied, 0px)))',
      }}
      toastOptions={{
        closeButtonAriaLabel: t('close'),
        // `pointer-events-auto`: com painel ou janela modal aberta o `body` fica sem clique.
        classNames: { toast: 'pointer-events-auto border bg-card text-foreground shadow-md' },
      }}
    />
  )
}
