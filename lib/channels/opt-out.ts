// Pedido de saída das mensagens de marketing: só vale a mensagem INTEIRA ("sair", "parar"...).
// Frase solta dentro de outra ("preciso sair mais cedo") nunca conta.
const PHRASES = new Set([
  'sair',
  'parar',
  'stop',
  'descadastrar',
  'cancelar mensagens',
  'nao quero mais mensagens',
])

// O pedido vale igual em pt-BR e pt-PT; o argumento fica para quando um idioma divergir.
export function detectOptOutMarketing(text: string, locale?: 'pt-BR' | 'pt-PT'): boolean {
  void locale
  const plain = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return PHRASES.has(plain)
}
