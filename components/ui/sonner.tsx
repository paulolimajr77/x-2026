'use client'
// Onde os avisos aparecem: canto inferior esquerdo (ORDENS 3), encostado à direita do menu no
// computador e no tablet (`left` = largura do menu) para não tapar o cartão da pessoa, e com a
// largura inteira no celular. Até 3 na tela.
import { useTranslations } from 'next-intl'
import { Toaster as Sonner } from 'sonner'

export function Toaster({ left }: { left: string }) {
  const t = useTranslations('notices')
  return (
    <Sonner
      containerAriaLabel={t('region')}
      position="bottom-left"
      visibleToasts={3}
      closeButton
      offset={{ left: `calc(${left} + 12px)`, bottom: 16 }}
      mobileOffset={{ left: 12, right: 12, bottom: 12 }}
      toastOptions={{
        closeButtonAriaLabel: t('close'),
        classNames: { toast: 'border bg-card text-foreground shadow-md' },
      }}
    />
  )
}
