'use client'
import { Minus, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const MIN = 1
const MAX = 500

/** Máximo de usuários com os botões de menos e mais. O servidor e o banco conferem o valor. */
export function MaxUsersField({ initial }: { initial: number }) {
  const t = useTranslations('admin.detail')
  const [value, setValue] = useState(String(initial))
  const step = (delta: number) =>
    setValue((v) => String(Math.min(MAX, Math.max(MIN, (Number(v) || 0) + delta))))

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
        name="maxUsers"
        type="number"
        inputMode="numeric"
        min={MIN}
        max={MAX}
        aria-label={t('maxUsers')}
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
