'use server'
// Troca da clínica ativa. O id recebido é só um PEDIDO: chooseActiveOrg confere no banco
// (RLS) se o usuário é membro ativo dessa clínica antes de gravar o cookie assinado.
import { redirect } from 'next/navigation'
import { chooseActiveOrg } from './active-org'

/** Server action. Só aceita clínica em que o usuário é membro ativo; senão lança 'invalid_org'. */
export async function setActiveOrg(orgId: string): Promise<void> {
  await chooseActiveOrg(orgId)
}

/** Formulário do seletor de clínica. Pedido inválido é ignorado sem dizer por quê. */
export async function switchClinic(formData: FormData): Promise<void> {
  const orgId = formData.get('orgId')
  try {
    await setActiveOrg(typeof orgId === 'string' ? orgId : '')
  } catch {
    // Clínica alheia, inexistente ou id inválido: mesma resposta (não revela existência).
  }
  redirect('/')
}
