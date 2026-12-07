// Endereço antigo do link de convite. Não gasta o token: leva para a página intermediária
// /auth/accept, onde só o clique em "Continuar" o consome.
import { NextResponse, type NextRequest } from 'next/server'
import { canonicalOrigin } from '@/lib/auth/origin'

export function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const target = new URL('/auth/accept', canonicalOrigin())
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type')
  if (tokenHash) target.searchParams.set('token_hash', tokenHash.slice(0, 512))
  if (type) target.searchParams.set('type', type)
  const org = searchParams.get('org')
  if (org) target.searchParams.set('org', org.slice(0, 36))
  // Prazo e assinatura do link de troca de senha e de entrada (1.32-F).
  const exp = searchParams.get('exp')
  if (exp) target.searchParams.set('exp', exp.slice(0, 12))
  const sig = searchParams.get('sig')
  if (sig) target.searchParams.set('sig', sig.slice(0, 64))
  return NextResponse.redirect(target)
}
