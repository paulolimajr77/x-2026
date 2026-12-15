// Envio de arquivo de material (2.12c; porte de sources/upload/route.ts do Deskcomm). Sessão por
// cookie, mesma origem, clínica ativa conferida com a da tela, permissão e módulo ANTES de ler um
// byte do corpo, corpo em fluxo com teto, extensão pelo nome (nunca pelo tipo do navegador).
import { checkPermission, hasModule } from '@/lib/auth/guards'
import { createMaterial } from '@/lib/knowledge/create'
import {
  cleanFileName,
  BODY_SLACK_BYTES,
  MAX_UPLOAD_BYTES,
  readBodyWithLimit,
  resolveExtension,
} from '@/lib/knowledge/upload'
import { materialNameSchema } from '@/lib/knowledge/validation'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export const dynamic = 'force-dynamic'

const reply = (body: { ok: true; id: string } | { ok: false; error: string }, status: number) =>
  Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
const refuse = (error: string, status: number) => reply({ ok: false, error }, status)

const STATUS: Record<string, number> = {
  fileEmpty: 422,
  fileTooBig: 422,
  pdfNoText: 422,
  pdfFailed: 422,
  notText: 422,
  csvInvalid: 422,
  csvTooMany: 422,
  unsupported: 415,
  payloadTooLarge: 413,
  storageUnavailable: 503,
  forbidden: 403,
  moduleOff: 403,
}

export async function POST(request: Request): Promise<Response> {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return refuse('forbidden', 403)

  // A clínica da tela vem na URL só para comparar com a ativa; quem grava é a ativa.
  const rendered = new URL(request.url).searchParams.get('clinic')
  const { org, refusal } = await getOrgForWrite(rendered)
  if (!org) return refuse(refusal, refusal === 'clinicChanged' ? 409 : 403)
  if (!(await checkPermission('ai_channels.agents_edit')).allowed) return refuse('forbidden', 403)
  if (!(await hasModule('ai_agent'))) return refuse('moduleOff', 403)
  const db = await createAuditedServerClient()
  if (!db) return refuse('forbidden', 403)

  const body = await readBodyWithLimit(request, MAX_UPLOAD_BYTES + BODY_SLACK_BYTES)
  if (!body.ok) {
    return body.error === 'too_big' ? refuse('payloadTooLarge', 413) : refuse('badRequest', 400)
  }
  let form: FormData
  try {
    form = await body.body.formData()
  } catch {
    return refuse('badRequest', 400)
  }

  const file = form.get('file')
  if (!(file instanceof File)) return refuse('badRequest', 400)
  const name = materialNameSchema.safeParse(form.get('name'))
  if (!name.success) return refuse('invalidName', 422)
  if (file.size > MAX_UPLOAD_BYTES) return refuse('payloadTooLarge', 413)

  const fileName = cleanFileName(file.name)
  const resolved = resolveExtension(fileName)
  if ('error' in resolved) return refuse(resolved.error, 415)

  const created = await createMaterial(db, org.id, {
    name: name.data,
    kind: 'file',
    fileName,
    ext: resolved.ext,
    bytes: new Uint8Array(await file.arrayBuffer()),
  })
  if (!created.ok) return refuse(created.error, STATUS[created.error] ?? 500)
  return reply({ ok: true, id: created.id }, 201)
}
