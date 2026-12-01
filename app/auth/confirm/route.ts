// Link do e-mail de convite (token_hash). Troca o token por uma sessão e leva a quem foi
// convidado para escolher a senha. Só aceita o tipo 'invite'. Sem sessão válida: /login.
import { NextResponse, type NextRequest } from 'next/server'
import { authForwardHeaders } from '@/lib/auth/client-ip'
import { canonicalOrigin } from '@/lib/auth/origin'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type')
  const origin = canonicalOrigin()
  const failure = () => NextResponse.redirect(new URL('/login?error=invite', origin))

  if (!tokenHash || type !== 'invite' || tokenHash.length > 512) return failure()

  const supabase = await createSupabaseServerClient({ headers: await authForwardHeaders() })
  const { error } = await supabase.auth.verifyOtp({ type: 'invite', token_hash: tokenHash })
  if (error) return failure()

  return NextResponse.redirect(new URL('/auth/set-password', origin))
}
