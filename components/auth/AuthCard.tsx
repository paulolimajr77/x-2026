import { Logo } from '@/components/brand/Logo'
import { Card, CardContent } from '@/components/ui/card'

/**
 * Tela de entrada: página centrada com o logotipo e um cartão por vez (login, recuperar, aceitar
 * convite, definir senha, sem clínica e segundo fator). Abaixo de 1101 px, links e botões do
 * miolo têm alvo de toque de pelo menos 44 px.
 */
export function AuthCard({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-8">
      <Card className="w-full max-w-sm py-[26px] max-tab:py-5" data-testid="auth-card">
        <CardContent className="flex min-w-0 flex-col gap-3.5 px-[26px] max-tab:px-5">
          <div data-testid="auth-logo" className="self-center">
            <Logo size={76} showName={false} eager />
          </div>
          <div className="text-center">
            <h1 className="text-[1.4em] leading-tight font-bold break-words text-ink">{title}</h1>
            {subtitle ? (
              <p className="mt-1.5 text-xs break-words text-muted-foreground">{subtitle}</p>
            ) : null}
          </div>
          {children}
        </CardContent>
      </Card>
    </main>
  )
}
