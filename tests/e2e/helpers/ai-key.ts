// Chave de IA própria de uma clínica, direto no banco LOCAL, com cifrado falso (nunca é decifrado).
import { db } from './db'

export async function seedAiKey(orgId: string, label: string, last4 = 'aaaa'): Promise<string> {
  const [row] = await db<{ credential_id: string }>(
    `with c as (
       insert into public.ai_credentials (organization_id, provider, label, key_last4, terms_ack_at)
       values ($1, 'openai', $2, $3, now()) returning id)
     insert into app.ai_credential_secrets (credential_id, organization_id, api_key_ciphertext)
     select c.id, $1, 'v1.aaa.bbb.ccc' from c
     returning credential_id`,
    [orgId, label, last4],
  )
  return row.credential_id
}
