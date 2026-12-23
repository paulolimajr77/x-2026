'use client'
import { useTranslations } from 'next-intl'
import { useRef, useState } from 'react'
import { useRenderedClinic } from '@/components/tenancy/ClinicScope'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useViewport } from '@/hooks/use-viewport'
import { useOccupiedFooter } from '@/hooks/useOccupiedFooter'
import { replyInConversation } from '@/lib/inbox/actions'

/** Enter envia, Shift+Enter muda de linha. O texto só sai da caixa quando foi aceito. */
export function Composer({
  conversationId,
  onSent,
}: {
  conversationId: string
  onSent: () => void
}) {
  const t = useTranslations('inbox')
  const clinic = useRenderedClinic()
  const mobile = useViewport() === 'mobile'
  const footer = useOccupiedFooter()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Repetir o mesmo texto depois de uma falha usa a mesma chave: não manda duas vezes.
  const last = useRef<{ text: string; key: string } | null>(null)

  const send = async () => {
    const value = text.trim()
    if (!value || pending) return
    if (last.current?.text !== value) last.current = { text: value, key: crypto.randomUUID() }
    setPending(true)
    setError(null)
    try {
      const res = await replyInConversation(clinic, conversationId, value, last.current.key)
      if (!res.ok) return setError(res.error)
      last.current = null
      setText('')
      onSent()
    } catch {
      setError('generic')
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      ref={footer}
      className="flex flex-col gap-1.5 border-t bg-card px-4 py-3 max-tab:px-3"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {t(`errors.${error}` as never)}
        </p>
      ) : null}
      <div className="flex items-end gap-2">
        <Textarea
          rows={1}
          maxLength={4096}
          className="max-h-40 min-h-11 min-w-0 flex-1 resize-none"
          aria-label={t('composer.label')}
          // Durante o envio não se digita: a caixa é limpa quando ele é aceito.
          readOnly={pending}
          placeholder={t(mobile ? 'composer.placeholderShort' : 'composer.placeholder')}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            void send()
          }}
        />
        <Button type="submit" disabled={pending || !text.trim()}>
          {t('composer.send')}
        </Button>
      </div>
    </form>
  )
}
