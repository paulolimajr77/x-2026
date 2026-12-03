// Contatos de "Ajuda e suporte", a partir das variáveis do servidor SUPPORT_EMAIL e
// SUPPORT_WHATSAPP. Sem variável válida a linha não aparece; sem nenhuma, o item some.

export type SupportContacts = {
  email: string | null
  whatsapp: { label: string; url: string } | null
}

const EMAIL = /^[^\s@<>,;"']+@[^\s@<>,;"']+\.[^\s@<>,;"']+$/

export function supportContacts(env: Record<string, string | undefined>): SupportContacts | null {
  const email = env.SUPPORT_EMAIL?.trim() ?? ''
  const phone = env.SUPPORT_WHATSAPP?.trim() ?? ''
  const digits = /^\+?[\d\s().-]+$/.test(phone) ? phone.replace(/\D/g, '') : ''
  const contacts: SupportContacts = {
    email: EMAIL.test(email) ? email : null,
    whatsapp:
      digits.length >= 8 && digits.length <= 15
        ? { label: phone, url: `https://wa.me/${digits}` }
        : null,
  }
  return contacts.email || contacts.whatsapp ? contacts : null
}
