// @vitest-environment jsdom
// Mídia na bolha (2.1r PR A): cada tipo no seu leitor, e os três avisos quando o arquivo não vem
// (a carregar, indisponível, apagado pela retenção). O arquivo sai sempre pela rota do app.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ThreadMessage } from '@/lib/inbox/types'

vi.mock('next-intl', () => ({
  useLocale: () => 'pt-PT',
  useTranslations: () => Object.assign((key: string) => key, { has: () => true }),
}))

import { TooltipProvider } from '@/components/ui/tooltip'
import { MessageBubble } from '@/components/inbox/MessageBubble'
import { mediaStateOf } from '@/components/inbox/media/media-utils'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW - ms).toISOString()
const message = (over: Partial<ThreadMessage> = {}): ThreadMessage => ({
  id: 'm1',
  direction: 'in',
  author_kind: 'contact',
  author_name: '',
  message_text: '',
  media_kind: 'image',
  transcript: '',
  citations: null,
  status: 'received',
  error_code: '',
  created_at: ago(60 * 60_000),
  event_kind: '',
  event_detail: null,
  target_name: '',
  media_storage_path: 'o/c/m1.jpg',
  media_mime: 'image/jpeg',
  media_filename: null,
  media_expired_at: null,
  ...over,
})
const draw = (m: ThreadMessage) =>
  render(
    <TooltipProvider>
      <ul>
        <MessageBubble message={m} contactName="Ana" timezone="Europe/Lisbon" onRetry={null} />
      </ul>
    </TooltipProvider>,
  )
afterEach(cleanup)

it('imagem: miniatura pela rota do app, com baixar', () => {
  const { container } = draw(message())
  expect(container.querySelector('img')?.getAttribute('src')).toBe('/api/v1/messages/m1/media')
  expect(screen.getByRole('link', { name: 'mediaState.download' }).getAttribute('href')).toBe(
    '/api/v1/messages/m1/media?baixar=1',
  )
})

it('imagem: o clique abre a foto ampliada', () => {
  draw(message())
  fireEvent.click(screen.getByRole('button', { name: 'mediaState.enlarge' }))
  expect(screen.getByRole('dialog').querySelector('img')?.getAttribute('src')).toBe(
    '/api/v1/messages/m1/media',
  )
})

it('áudio, vídeo e figurinha usam o leitor do navegador / a imagem', () => {
  const a = draw(message({ media_kind: 'audio', media_mime: 'audio/ogg' }))
  expect(a.container.querySelector('audio')?.getAttribute('src')).toBe('/api/v1/messages/m1/media')
  cleanup()
  const v = draw(message({ media_kind: 'video', media_mime: 'video/mp4' }))
  expect(v.container.querySelector('video')?.getAttribute('src')).toBe('/api/v1/messages/m1/media')
  cleanup()
  const s = draw(message({ media_kind: 'sticker', media_mime: 'image/webp' }))
  expect(s.container.querySelector('img')?.getAttribute('src')).toBe('/api/v1/messages/m1/media')
})

it('documento: nome do arquivo, abre e baixa; sem nome, o rótulo do tipo', () => {
  draw(message({ media_kind: 'document', media_filename: 'exame.pdf' }))
  expect(screen.getByText('exame.pdf')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'mediaState.download' }).getAttribute('href')).toContain(
    '?baixar=1',
  )
  cleanup()
  draw(message({ media_kind: 'document', media_filename: null }))
  expect(screen.getByText('media.document')).toBeTruthy()
})

it('sem arquivo e recente: a carregar; velho: indisponível; apagado: aviso da retenção', () => {
  expect(
    mediaStateOf(message({ media_storage_path: null, created_at: ago(2 * 60_000) }), NOW),
  ).toBe('loading')
  expect(
    mediaStateOf(message({ media_storage_path: null, created_at: ago(11 * 60_000) }), NOW),
  ).toBe('unavailable')
  expect(
    mediaStateOf(message({ media_storage_path: null, media_expired_at: ago(1000) }), NOW),
  ).toBe('expired')
  expect(mediaStateOf(message({ media_expired_at: ago(1000) }), NOW)).toBe('expired')
  draw(message({ media_storage_path: null, media_expired_at: ago(1000) }))
  expect(screen.getByText('mediaState.expired')).toBeTruthy()
  expect(document.querySelector('img')).toBeNull()
})

it('mensagem sem binário (texto, localização, contato) não desenha mídia', () => {
  for (const kind of ['none', 'location', 'contact']) {
    expect(mediaStateOf(message({ media_kind: kind, media_storage_path: null }), NOW)).toBe('none')
  }
  const { container } = draw(message({ media_kind: 'location', media_storage_path: null }))
  expect(container.querySelector('img, audio, video')).toBeNull()
  expect(screen.getByText('media.location')).toBeTruthy()
})
