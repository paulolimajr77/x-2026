// SÓ SERVIDOR. Ponto único da clínica para GRAVAR (ou disparar efeito, como mandar convite).
//
// Quem é de várias clínicas pode abrir uma tela na A, trocar para B em outra aba e enviar a da A:
// a clínica ativa (cookie) já é B. Por isso cada envio traz a clínica em que a tela foi
// desenhada, SÓ para comparar. A gravação continua usando a clínica ativa conferida no
// servidor; o valor enviado nunca é gravado nem escolhe clínica. Ausente ou diferente: recusa.
//
// Ação de servidor não chama getActiveOrg: usa esta função (tests/unit/server-actions-clinic).
import 'server-only'
import { getActiveOrg, type ActiveOrg } from './active-org'

export type WriteRefusal = 'forbidden' | 'clinicChanged'

export type OrgForWrite = { org: ActiveOrg; refusal: null } | { org: null; refusal: WriteRefusal }

export async function getOrgForWrite(renderedOrgId: unknown): Promise<OrgForWrite> {
  const org = await getActiveOrg()
  if (!org) return { org: null, refusal: 'forbidden' }
  if (renderedOrgId !== org.id) return { org: null, refusal: 'clinicChanged' }
  return { org, refusal: null }
}
