// Saúde do app para o balanceador, o Docker e o CI. Sem sessão, sem banco, sem dado nenhum.
// Rota pública no proxy (proxy.ts). `version` vem da variável APP_VERSION (a imagem a grava).
export const dynamic = 'force-dynamic'

export function GET() {
  return Response.json({ ok: true, version: process.env.APP_VERSION ?? 'dev' })
}
