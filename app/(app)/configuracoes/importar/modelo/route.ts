// Modelo da planilha de pacientes (.xlsx ou ?formato=csv): só a linha dos títulos, no idioma da
// clínica. Não lê nem grava dado nenhum; ainda assim, só para quem pode importar.
import { getTranslations } from 'next-intl/server'
import { getMyPermissions } from '@/lib/auth/guards'
import { canImport } from '@/lib/import/access'
import { templateCsv, templateHeaders, templateXlsx } from '@/lib/import/template'

export async function GET(request: Request) {
  if (!canImport(await getMyPermissions())) {
    return new Response(null, { status: 404 })
  }
  const t = await getTranslations('patientImport')
  const headers = templateHeaders((column) => t(`columns.${column}`))
  const csv = new URL(request.url).searchParams.get('formato') === 'csv'
  const body = csv ? templateCsv(headers) : await templateXlsx(headers)
  return new Response(body, {
    headers: {
      'content-type': csv
        ? 'text/csv; charset=utf-8'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${t('template.fileName')}.${csv ? 'csv' : 'xlsx'}"`,
      'cache-control': 'private, no-store',
    },
  })
}
