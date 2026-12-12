'use client'
import { Minus, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const MIN = 1

/** Limite do plano com os botões de menos e mais. O servidor e o banco conferem o valor. */
export function MaxUsersField({
  initial,
  name = 'maxUsers',
  max = 500,
  label,
  ...aria
}: {
  initial: number
  name?: string
  max?: number
  /** Nome do campo para o leitor de tela; sem ele, o de usuários. */
  label?: string
  id?: string
  'aria-describedby'?: string
}) {
  const t = useTranslations('admin.detail')
  const [value, setValue] = useState(String(initial))
  const step = (delta: number) =>
    setValue((v) => String(Math.min(max, Math.max(MIN, (Number(v) || 0) + delta))))

  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t('decrease')}
        onClick={() => step(-1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <Input
        {...aria}
        name={name}
        type="number"
        inputMode="numeric"
        min={MIN}
        max={max}
        aria-label={label ?? t('maxUsers')}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="w-20 text-center font-bold"
      />
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={t('increase')}
        onClick={() => step(1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  )
}
