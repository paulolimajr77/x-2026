'use server'
// Segundo fator (TOTP) do administrador da plataforma, no SERVIDOR (1.32-A). Com o cookie de
// sessão HttpOnly o navegador não lê mais a sessão, então cadastro e confirmação saem daqui.
// As duas ações exigem administrador da plataforma, mas NÃO aal2: é a etapa que sobe para aal2.
// Quem decide de fato é o banco (platform_admin_status e as funções platform_*).
import { z } from 'zod'
import { platformAdminStatus } from '@/lib/admin/guard'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type MfaStart =
  | { kind: 'failed' }
  | { kind: 'verify'; factorId: string }
  | { kind: 'enroll'; factorId: string; qr: string; secret: string }

export type MfaVerify = { ok: true } | { ok: false; error: 'invalidCode' | 'forbidden' }

const verifyInput = z.object({
  factorId: z.uuid(),
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/),
})

async function isPlatformAdmin(): Promise<boolean> {
  try {
    const status = await platformAdminStatus()
    return status === 'needs_mfa' || status === 'ok'
  } catch {
    return false
  }
}

/** Sem fator confirmado: apaga os abandonados e cadastra um novo (QR e chave). Com fator: só pede o código. */
export async function startMfa(): Promise<MfaStart> {
  if (!(await isPlatformAdmin())) return { kind: 'failed' }
  const auth = (await createSupabaseServerClient()).auth
  const { data, error } = await auth.mfa.listFactors()
  if (error || !data) return { kind: 'failed' }
  const verified = data.totp[0]
  if (verified) return { kind: 'verify', factorId: verified.id }
  for (const f of data.all.filter((x) => x.status === 'unverified')) {
    await auth.mfa.unenroll({ factorId: f.id })
  }
  const enrolled = await auth.mfa.enroll({ factorType: 'totp' })
  if (enrolled.error || !enrolled.data) return { kind: 'failed' }
  return {
    kind: 'enroll',
    factorId: enrolled.data.id,
    qr: enrolled.data.totp.qr_code,
    secret: enrolled.data.totp.secret,
  }
}

/** Confere o código; certo, a sessão sobe para aal2 (o cookie renovado sai nesta resposta). */
export async function verifyMfa(factorId: unknown, code: unknown): Promise<MfaVerify> {
  if (!(await isPlatformAdmin())) return { ok: false, error: 'forbidden' }
  const parsed = verifyInput.safeParse({ factorId, code })
  if (!parsed.success) return { ok: false, error: 'invalidCode' }
  const auth = (await createSupabaseServerClient()).auth
  const { error } = await auth.mfa.challengeAndVerify({
    factorId: parsed.data.factorId,
    code: parsed.data.code,
  })
  if (error) return { ok: false, error: 'invalidCode' }
  return { ok: true }
}
