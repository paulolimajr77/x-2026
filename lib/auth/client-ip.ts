// SÓ SERVIDOR. IP real do cliente para o limite de tentativas do Supabase Auth (GoTrue).
// Sem isto, toda chamada do servidor do app chega ao GoTrue com o IP do próprio servidor:
// um atacante esgotaria o limite de todos, ou o limite por IP não valeria nada.
//
// TRUSTED_CLIENT_IP_HEADER = nome do cabeçalho que o PROXY REVERSO da frente (Caddy) escreve
// com o IP real, SOBRESCREVENDO o que o cliente mandou (ex.: x-real-ip, cf-connecting-ip).
// Sem a variável, nada é repassado (o app não confia em cabeçalho que o cliente possa forjar).
// Na VPS (tarefa 0.12): o proxy sobrescreve esse cabeçalho e o GoTrue lê o IP em
// GOTRUE_RATE_LIMIT_HEADER=x-forwarded-for (o cabeçalho que este módulo envia).
import 'server-only'
import { headers } from 'next/headers'
import { isIP } from 'node:net'

export const FORWARD_IP_HEADER = 'x-forwarded-for'

export async function trustedClientIp(): Promise<string | undefined> {
  const name = process.env.TRUSTED_CLIENT_IP_HEADER?.trim().toLowerCase()
  if (!name) return undefined
  const raw = (await headers()).get(name)?.split(',')[0]?.trim()
  return raw && isIP(raw) !== 0 ? raw : undefined
}

/** Cabeçalhos para o cliente Supabase que fala com o GoTrue (vazio se não houver IP confiável). */
export async function authForwardHeaders(): Promise<Record<string, string>> {
  const ip = await trustedClientIp()
  return ip ? { [FORWARD_IP_HEADER]: ip } : {}
}
