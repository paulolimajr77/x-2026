// SÓ SERVIDOR. As três funções do link do paciente (1.12), que o banco libera SÓ para
// service_role. Ficam aqui para a chave de serviço não ser entregue ao resto do código: quem
// importa este módulo só consegue chamar estas três, sempre pelo hash do token.
// Nenhuma recebe clínica nem paciente: o banco tira os dois da linha do link.
import 'server-only'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from './admin'

/** data false = o IP passou do limite de envios da hora. Ao banco vai só o sha256 do IP. */
export function noteIntakeAttempt(ip: string) {
  return createSupabaseAdminClient().rpc('intake_rate_note', {
    p_ip_sha256: createHash('sha256').update(ip).digest('hex'),
  })
}

export function readIntakeLink(tokenSha256: string) {
  return createSupabaseAdminClient().rpc('intake_link_lookup', { p_token_sha256: tokenSha256 })
}

/** Prova do aceite: o texto exato mostrado, a versão, o idioma, o IP e o navegador. */
export type IntakeConsent = {
  text_version: string
  text_shown: string
  locale: string
  ip: string | null
  user_agent: string | null
}

export function submitIntakeData(
  tokenSha256: string,
  data: Record<string, string>,
  consent: IntakeConsent,
) {
  return createSupabaseAdminClient().rpc('intake_link_submit', {
    p_token_sha256: tokenSha256,
    p_data: data,
    p_consent: consent,
  })
}
