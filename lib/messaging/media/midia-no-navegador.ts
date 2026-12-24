/**
 * O que o NAVEGADOR faz com um arquivo de conversa. A rota entrega os bytes pelo app (o Storage fica na
 * rede interna) e usa esta lista de PERMISSÃO: foto raster, PDF, áudio e vídeo abrem na aba; qualquer
 * outro tipo, inclusive o desconhecido, sai como download. Tipo novo cai no download até alguém decidir
 * que a tela o mostra. Porte de lib/messaging/media/midia-no-navegador.ts do Deskcomm (sem a
 * assinatura do Storage).
 */
import { tipoCanonico } from '@/lib/messaging/media/tipo-canonico'

const EXIBIDOS_EM_LINHA = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'audio/3gpp',
  'audio/3gpp2',
  'audio/aac',
  'audio/aacp',
  'audio/amr',
  'audio/amr-wb',
  'audio/flac',
  'audio/m4a',
  'audio/mp3',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/opus',
  'audio/vnd.wave',
  'audio/wav',
  'audio/wave',
  'audio/webm',
  'audio/x-aac',
  'audio/x-flac',
  'audio/x-m4a',
  'audio/x-wav',
  'video/3gpp',
  'video/3gpp2',
  'video/mp4',
  'video/mpeg',
  'video/ogg',
  'video/quicktime',
  'video/webm',
  'video/x-m4v',
  'video/x-matroska',
  'video/x-msvideo',
])

/** O tipo abre na aba? Só o que está na lista: foto raster, PDF, áudio e vídeo. */
export function exibivelEmLinha(mime: string | null | undefined): boolean {
  return EXIBIDOS_EM_LINHA.has(tipoCanonico(mime).split(';')[0]!)
}

/** Os cabeçalhos de tipo de um arquivo que sai da NOSSA resposta: a mesma regra do link assinado. */
export function cabecalhosDoArquivo(mime: string | null | undefined): Record<string, string> {
  return {
    'Content-Type': tipoCanonico(mime),
    ...(exibivelEmLinha(mime) ? {} : { 'Content-Disposition': 'attachment' }),
  }
}
