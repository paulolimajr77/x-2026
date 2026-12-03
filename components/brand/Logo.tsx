import Image from 'next/image'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/utils'
// Importado no código (e não em public/): a imagem Docker não copia a pasta public/.
import icon from './logo-icone.webp'

/** Ícone do produto, com ou sem o nome ao lado. */
export function Logo({
  size = 44,
  showName = true,
  className,
  eager = false,
}: {
  size?: number
  showName?: boolean
  className?: string
  /** Logotipo no topo da página (tela de entrada): carrega sem esperar. */
  eager?: boolean
}) {
  const t = useTranslations('app')

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      {/* Com o nome ao lado, a imagem é decorativa. */}
      <Image
        src={icon}
        alt={showName ? '' : t('name')}
        width={size}
        height={size}
        unoptimized
        loading={eager ? 'eager' : undefined}
        className="flex-none object-cover"
        style={{ width: size, height: size }}
      />
      {showName ? (
        <span className="truncate font-heading text-[1.15em] font-semibold">{t('name')}</span>
      ) : null}
    </span>
  )
}
