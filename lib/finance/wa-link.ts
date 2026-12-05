// Link do WhatsApp Web para cobrar um lançamento. Módulo puro: só monta o endereço.
const PHONE_E164 = /^\+[1-9][0-9]{7,14}$/

/**
 * `https://wa.me/<dígitos>?text=<texto codificado>`. Telefone fora do padrão E.164 ou texto vazio
 * (ou só com espaços): Error.
 */
export function waLink(phoneE164: string, text: string): string {
  if (!PHONE_E164.test(phoneE164)) throw new Error('invalid_phone')
  if (text.trim() === '') throw new Error('empty_text')
  return `https://wa.me/${phoneE164.slice(1)}?text=${encodeURIComponent(text)}`
}
