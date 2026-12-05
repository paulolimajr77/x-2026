// Token do link de anamnese: 32 bytes aleatórios em base64url; o banco guarda só o SHA-256.
export function generateIntakeToken(): { token: string; sha256: string } {
  throw new Error('not_implemented')
}

export function hashIntakeToken(token: string): string | null {
  throw new Error('not_implemented')
}
