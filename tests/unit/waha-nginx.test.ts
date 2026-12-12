import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (path: string) =>
  readFileSync(join(__dirname, '../..', path), 'utf8').replaceAll('\r', '')

describe('WAHA não fica exposto na internet', () => {
  it('o nginx responde 404 no webhook do WAHA (ele só chega pela rede interna)', () => {
    expect(read('deploy/nginx-clinicai.conf')).toMatch(
      /location\s+\^~\s+\/api\/webhooks\/waha\/\s*\{\s*return\s+404;\s*\}/,
    )
  })

  it('o serviço waha do compose é opcional e não publica porta', () => {
    const block = /\n {2}waha:\n([\s\S]*?)(?=\n {2}\S|\n\S|$)/.exec(read('deploy/compose.yml'))?.[1]
    expect(block, 'serviço waha').toBeDefined()
    expect(block).not.toMatch(/^\s*ports:/m)
    expect(block).toMatch(/profiles:\s*\[\s*['"]?waha/)
    // Versão fixa antiga para de conectar quando o WhatsApp a recusa (12/2026): sempre a mais nova.
    expect(block).toMatch(/image: devlikeapro\/waha:latest\n/)
    expect(block).toContain('pull_policy: always')
    expect(block).toContain('WAHA_NOWEB_WA_VERSION: auto-web')
  })
})
