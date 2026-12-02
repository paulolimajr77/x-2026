// Parâmetros do link de e-mail (/auth/accept?token_hash=...&type=...). Sem 'use server': é
// usado pela página (servidor) e pela ação.
export const ACCEPT_TYPES = ['invite', 'recovery', 'magiclink'] as const
export type AcceptType = (typeof ACCEPT_TYPES)[number]

export function parseAcceptParams(
  tokenHash: unknown,
  type: unknown,
): { tokenHash: string; type: AcceptType } | null {
  if (typeof tokenHash !== 'string' || tokenHash.length === 0 || tokenHash.length > 512) return null
  if (typeof type !== 'string' || !(ACCEPT_TYPES as readonly string[]).includes(type)) return null
  return { tokenHash, type: type as AcceptType }
}
