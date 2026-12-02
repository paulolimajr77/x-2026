// Caminho do arquivo de saída do modo de teste (EMAIL_TRANSPORT=log). Fica em lib/ (vai na
// imagem do Docker) porque o playwright.config.ts é verificado no `pnpm build` e não pode
// importar nada de tests/. O app e os testes E2E usam este MESMO valor.
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const DEFAULT_OUTBOX_FILE = join(tmpdir(), 'clinic-ai-e2e-outbox.jsonl')
