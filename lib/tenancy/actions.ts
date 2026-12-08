'use server'
// Troca da clínica ativa. O id recebido é só um PEDIDO: chooseActiveOrg confere no banco
// (RLS) se o usuário é membro ativo dessa clínica antes de gravar o cookie assinado.
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { chooseActiveOrg } from './active-org'

/** Formulário do seletor de clínica. Pedido inválido é ignorado sem dizer por quê. */
export async function switchClinic(formData: FormData): Promise<void> {
  const orgId = z.uuid().safeParse(formData.get('orgId'))
  try {
    // Só aceita clínica em que o usuário é membro ativo; senão lança 'invalid_org'.
    if (orgId.success) await chooseActiveOrg(orgId.data)
  } catch {
    // Clínica alheia, inexistente ou id inválido: mesma resposta (não revela existência).
  }
  redirect('/')
}
