'use client'
import { useTranslations } from 'next-intl'
import { useState, useTransition } from 'react'
import { Alert } from '@/components/ui/alert'
import { testWahaServer } from '@/lib/admin/waha-actions'

/** "Testar ligação": '' = respondeu e aceitou a chave; outro texto = chave do erro. */
export function useConnectionTest() {
  const [result, setResult] = useState<string | null>(null)
  const [testing, startTransition] = useTransition()
  const run = (fd: FormData) => {
    setResult(null)
    startTransition(async () => {
      const res = await testWahaServer(null, fd)
      setResult(res.ok ? '' : (res.error ?? 'generic'))
    })
  }
  return { result, testing, run, fail: setResult }
}

export function TestResult({ result }: { result: string | null }) {
  const t = useTranslations('adminWaha')
  if (result === null) return null
  return (
    <Alert variant={result ? 'danger' : 'ok'} data-testid="waha-test-result">
      {result ? t(`errors.${result}` as never) : t('testOk')}
    </Alert>
  )
}
