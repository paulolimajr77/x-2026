import Link from 'next/link'
import { Button } from '@/components/ui/button'

/** Link de texto centrado de uma tela de entrada ("Voltar ao login", "Esqueci minha senha"). */
export function AuthLink({
  href,
  children,
  testId,
}: {
  href: string
  children: React.ReactNode
  testId?: string
}) {
  return (
    <Button
      asChild
      variant="link"
      className="h-auto min-h-6 self-center text-center whitespace-normal max-desk:h-auto max-desk:min-h-11"
    >
      <Link href={href} data-testid={testId}>
        {children}
      </Link>
    </Button>
  )
}
