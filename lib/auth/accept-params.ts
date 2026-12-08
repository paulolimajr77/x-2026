// Parâmetros do link de e-mail (/auth/accept?token_hash=...&type=...&org=...). Sem 'use server':
// é usado pela página (servidor) e pela ação. `org` é a clínica do convite: só ela é aceita.
import { z } from 'zod'

export const ACCEPT_TYPES = ['invite', 'recovery', 'magiclink'] as const
export type AcceptType = (typeof ACCEPT_TYPES)[number]

// Clínica que não é um id vira "sem clínica" (não recusa o link).
const orgParam = z.uuid().nullable().catch(null)

export function parseOrgParam(org: unknown): string | null {
  return orgParam.parse(org ?? null)
}

export const acceptParamsSchema = z.object({
  tokenHash: z.string().min(1).max(512),
  type: z.enum(ACCEPT_TYPES),
  org: orgParam,
})

export function acceptPath(tokenHash: string, type: AcceptType, org?: string): string {
  const params = new URLSearchParams({ token_hash: tokenHash, type })
  if (org) params.set('org', org)
  return `/auth/accept?${params.toString()}`
}

export function parseAcceptParams(
  tokenHash: unknown,
  type: unknown,
  org?: unknown,
): z.infer<typeof acceptParamsSchema> | null {
  const parsed = acceptParamsSchema.safeParse({ tokenHash, type, org: org ?? null })
  return parsed.success ? parsed.data : null
}
