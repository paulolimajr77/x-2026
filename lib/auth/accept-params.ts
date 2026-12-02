// Parâmetros do link de e-mail (/auth/accept?token_hash=...&type=...&org=...). Sem 'use server':
// é usado pela página (servidor) e pela ação. `org` é a clínica do convite: só ela é aceita.
export const ACCEPT_TYPES = ['invite', 'recovery', 'magiclink'] as const
export type AcceptType = (typeof ACCEPT_TYPES)[number]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseOrgParam(org: unknown): string | null {
  return typeof org === 'string' && UUID.test(org) ? org : null
}

export function acceptPath(tokenHash: string, type: AcceptType, org?: string): string {
  const params = new URLSearchParams({ token_hash: tokenHash, type })
  if (org) params.set('org', org)
  return `/auth/accept?${params.toString()}`
}

export function parseAcceptParams(
  tokenHash: unknown,
  type: unknown,
  org?: unknown,
): { tokenHash: string; type: AcceptType; org: string | null } | null {
  if (typeof tokenHash !== 'string' || tokenHash.length === 0 || tokenHash.length > 512) return null
  if (typeof type !== 'string' || !(ACCEPT_TYPES as readonly string[]).includes(type)) return null
  return { tokenHash, type: type as AcceptType, org: parseOrgParam(org) }
}
