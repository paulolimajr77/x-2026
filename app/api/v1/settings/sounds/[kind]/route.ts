// O som que a clínica escolheu para "Aguarda uma pessoa" (2.4n PR B; porte de settings/sons do
// Deskcomm). O bucket é privado: a rota entrega o arquivo (GET, a quem é da clínica) e troca ou
// tira o som (POST e DELETE, só com clinic_settings.hours_edit). A clínica é SEMPRE a da sessão
// (`?org` só é comparado); o tipo do arquivo vem dos bytes; o caminho é montado aqui, o nome do
// arquivo de fora nunca entra nele.
import { checkPermission } from '@/lib/auth/guards'
import { guardNoticeRoute, NO_STORE, refuse as refuseRead } from '@/lib/notifications/route-guard'
import {
  detectSoundType,
  isOwnSoundPath,
  MAX_SOUND_BYTES,
  SOUND_BUCKET,
  soundPathFor,
} from '@/lib/notifications/sound-file'
import { readBodyWithLimit } from '@/lib/knowledge/upload'
import { logError } from '@/lib/observability/log-error'
import { deleteObject, downloadObject, uploadObject } from '@/lib/storage/objects'
import { createAuditedServerClient } from '@/lib/supabase/server'
import { getOrgForWrite } from '@/lib/tenancy/write-org'

export const dynamic = 'force-dynamic'

/** Folga do envelope multipart. */
const BODY_SLACK_BYTES = 64 * 1024
const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
}

type Params = { params: Promise<{ kind: string }> }

const reply = (
  body: { ok: true; soundId?: string } | { ok: false; error: string },
  status: number,
) => Response.json(body, { status, headers: NO_STORE })
const refuse = (error: string, status: number) => reply({ ok: false, error }, status)

export async function GET(request: Request, context: Params): Promise<Response> {
  // Só existe o som do pedido de pessoa (o de venda vem com o funil, 3.11).
  if ((await context.params).kind !== 'handoff') return refuseRead('not_found', 404)
  const guard = await guardNoticeRoute(request)
  if (guard instanceof Response) return guard
  const { data, error } = await guard.db
    .from('org_settings')
    .select('notice_sound_path')
    .eq('organization_id', guard.orgId)
    .maybeSingle()
  if (error) return refuseRead('unavailable', 502)
  const path = data?.notice_sound_path
  if (!path || !isOwnSoundPath(guard.orgId, path)) return refuseRead('not_found', 404)

  const file = await downloadObject(SOUND_BUCKET, path, MAX_SOUND_BYTES)
  if (!file.ok) return refuseRead(file.error, file.error === 'file_missing' ? 404 : 502)
  const ext = path.slice(path.lastIndexOf('.') + 1)
  return new Response(file.bytes as BodyInit, {
    headers: {
      'content-type': MIME_BY_EXT[ext] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      // O endereço muda a cada troca (`v`), então o navegador pode guardar um pouco.
      'cache-control': 'private, max-age=3600',
    },
  })
}

/** Mesma origem, clínica da sessão e permissão ANTES de ler um byte do corpo. */
async function guardWrite(request: Request, kind: string) {
  if (kind !== 'handoff') return refuse('not_found', 404)
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return refuse('forbidden', 403)
  // A clínica da tela vem na URL só para comparar com a ativa; quem grava é a ativa.
  const { org, refusal } = await getOrgForWrite(new URL(request.url).searchParams.get('org'))
  if (!org) return refuse(refusal, refusal === 'clinicChanged' ? 409 : 403)
  if (!(await checkPermission('clinic_settings.hours_edit')).allowed)
    return refuse('forbidden', 403)
  const db = await createAuditedServerClient()
  if (!db) return refuse('forbidden', 403)
  return { org, db }
}

/** Grava o caminho (nulo = som do produto) e apaga o arquivo que valia. */
async function register(
  guard: Exclude<Awaited<ReturnType<typeof guardWrite>>, Response>,
  path: string | null,
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data, error } = await guard.db.rpc('set_notice_sound', {
    p_org: guard.org.id,
    p_path: path ?? undefined,
  })
  if (error) {
    if (error.code !== '42501') logError(error, { route: 'notice-sounds', orgId: guard.org.id })
    return error.code === '42501'
      ? { ok: false, status: 403, error: 'forbidden' }
      : { ok: false, status: 500, error: 'generic' }
  }
  if (data && data !== path && !(await deleteObject(SOUND_BUCKET, data)))
    logError(new Error('som antigo ficou órfão no Storage'), {
      route: 'notice-sounds',
      orgId: guard.org.id,
    })
  return { ok: true }
}

export async function POST(request: Request, context: Params): Promise<Response> {
  const guard = await guardWrite(request, (await context.params).kind)
  if (guard instanceof Response) return guard

  const body = await readBodyWithLimit(request, MAX_SOUND_BYTES + BODY_SLACK_BYTES)
  if (!body.ok) return body.error === 'too_big' ? refuse('tooBig', 413) : refuse('badRequest', 400)
  let form: FormData
  try {
    form = await body.body.formData()
  } catch {
    return refuse('badRequest', 400)
  }
  const file = form.get('file')
  if (!(file instanceof File)) return refuse('badRequest', 400)
  if (file.size === 0) return refuse('empty', 422)
  if (file.size > MAX_SOUND_BYTES) return refuse('tooBig', 413)

  const bytes = new Uint8Array(await file.arrayBuffer())
  const type = detectSoundType(bytes)
  if (!type) return refuse('unsupported', 415)

  const path = soundPathFor(guard.org.id, type.ext)
  if (!(await uploadObject(SOUND_BUCKET, path, bytes, type.mime))) return refuse('storage', 503)
  const done = await register(guard, path)
  if (!done.ok) {
    // O arquivo novo não foi registrado: não deixa órfão.
    await deleteObject(SOUND_BUCKET, path)
    return refuse(done.error, done.status)
  }
  return reply({ ok: true, soundId: path.slice(path.indexOf('/') + 1, path.lastIndexOf('.')) }, 201)
}

export async function DELETE(request: Request, context: Params): Promise<Response> {
  const guard = await guardWrite(request, (await context.params).kind)
  if (guard instanceof Response) return guard
  const done = await register(guard, null)
  return done.ok ? reply({ ok: true }, 200) : refuse(done.error, done.status)
}
