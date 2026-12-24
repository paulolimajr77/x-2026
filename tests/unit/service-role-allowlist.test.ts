// Cerca do acesso que atravessa clínicas (restrição global 16 da Onda 2): o cliente `service_role`
// ignora a RLS, então todo arquivo que o alcança está nesta lista, com o motivo. Arquivo novo
// reprova até alguém justificar aqui.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ALLOWED: Record<string, string> = {
  'lib/admin/waha-actions.ts':
    'testar ligação de servidor salvo: lê endereço e chave gravados depois de requirePlatformAdmin',
  'app/api/webhooks/channels/[token]/route.ts': 'webhook sem sessão; a clínica vem do canal',
  'app/api/webhooks/waha/[token]/route.ts': 'webhook do WAHA, sem sessão; a clínica vem do canal',
  'lib/channels/actions.ts':
    'sessão do WAHA (chave do servidor e segredo do canal), depois de conferir a permissão',
  'lib/account/actions.ts': 'troca de e-mail e de sessões da própria conta no Auth',
  'lib/admin/actions.ts':
    'ações da plataforma (convite e usuários no Auth), depois de exigir admin',
  'lib/auth/events.ts': 'registro de acesso, função que o banco libera só para service_role',
  'lib/auth/failure-log.ts': 'registro de falha de login, sem sessão',
  'lib/auth/recover.ts': 'recuperação de senha, sem sessão',
  'lib/email/settings.ts': 'segredo do e-mail da plataforma, lido só pelo servidor',
  'lib/storage/objects.ts':
    'chave de serviço para ler e gravar arquivos no Storage (material 2.12b, som da clínica 2.4n); o caminho é conferido contra a clínica antes',
  'lib/supabase/admin.ts': 'a fábrica do cliente service_role',
  'lib/supabase/ai-meter.ts':
    'medidor de IA (2.7): só callModel; a clínica vem da sessão ou do job',
  'lib/supabase/ai-secrets.ts':
    'leitura da chave de IA cifrada (2.6): só as duas funções de segredo',
  'lib/supabase/channels-admin.ts': 'banco de canais do webhook (2.1)',
  'lib/supabase/intake-link.ts': 'link público do paciente: três funções pelo hash do token',
  'lib/supabase/waha-admin.ts': 'chave do servidor WAHA, segredo, saúde e webhook do canal (2.2)',
  'lib/team/actions.ts': 'convite de equipe no Auth',
  'workers/agent/channels.ts': 'vigia dos números (2.2r): funções do worker, por canal; sem sessão',
  'workers/agent/deps.ts': 'worker da fila: não há sessão; a clínica vem da linha do job',
  'workers/agent/media-deps.ts':
    'worker da fila (media_persist): grava o caminho da mídia pela função do banco; a clínica vem da linha do job',
}

const ROOT = resolve(__dirname, '../..')
// import do cliente de serviço (ou de quem o entrega pronto) e leitura direta da chave
const REACHES_SERVICE_ROLE =
  /['"](?:@\/lib\/supabase|\.{1,2}(?:\/(?:\.\.|[\w-]+))*\/supabase|\.)\/(?:admin|channels-admin|waha-admin)['"]|env(?:\.|\[['"])SUPABASE_SERVICE_ROLE_KEY/

function sources(dir: string): string[] {
  let entries
  try {
    entries = readdirSync(join(ROOT, dir), { withFileTypes: true })
  } catch {
    return [] // workers/ só nasce na 2.8
  }
  return entries.flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sources(path)
    return /\.(?:ts|tsx|mts|mjs|js)$/.test(e.name) ? [path] : []
  })
}

function reaches(path: string): boolean {
  const code = readFileSync(join(ROOT, path), 'utf8')
  // './admin' só é o cliente de serviço dentro de lib/supabase (há outras pastas "admin")
  const relevant = path.startsWith('lib/supabase/') ? code : code.replaceAll("'./admin'", '')
  return REACHES_SERVICE_ROLE.test(relevant)
}

describe('cerca do service_role', () => {
  const found = ['app', 'lib', 'workers', 'components'].flatMap(sources).filter(reaches).sort()

  it('só os arquivos da lista alcançam o cliente service_role', () => {
    expect(found).toEqual(Object.keys(ALLOWED).sort())
  })

  it('o padrão pega as formas de alcançar a chave', () => {
    for (const line of [
      "import { createSupabaseAdminClient } from '@/lib/supabase/admin'",
      "await import('../supabase/admin')",
      "import { createSupabaseAdminClient } from '../../lib/supabase/admin'",
      "import { createAdminChannelDb } from '@/lib/supabase/channels-admin'",
      "import { loadWahaRuntime } from '@/lib/supabase/waha-admin'",
      'createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!)',
      "env['SUPABASE_SERVICE_ROLE_KEY']",
    ]) {
      expect(line).toMatch(REACHES_SERVICE_ROLE)
    }
  })
})
