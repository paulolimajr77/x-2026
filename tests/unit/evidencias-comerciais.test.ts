import { describe, expect, it, vi } from 'vitest'
import { criarEvidenciasComerciaisDoTurno } from '@/lib/agent/guards/promise/evidencias-comerciais'
import {
  consultaDaCandidata,
  criarRecuperadorDeEvidencias,
} from '@/lib/agent/guards/promise/recuperar-evidencias'

const trecho = (text: string, material = 'Tabela') => ({ material, text })

describe('evidências comerciais do turno', () => {
  it('guarda o material consultado e o resultado das ferramentas, com a origem certa', () => {
    const e = criarEvidenciasComerciaisDoTurno()
    e.registrarConhecimento([trecho('A avaliação é gratuita.')])
    e.registrarConsulta('list_services', { ok: true, services: [{ name: 'Limpeza' }] })
    e.registrarConsulta('find_free_slots', { ok: true, slots: [{ when: 'sexta 10:00' }] })
    expect(
      e
        .ler()
        .map((x) => x.origem)
        .sort(),
    ).toEqual(['catalogo', 'conhecimento', 'servidor_externo'])
    expect(e.materialDaOrganizacao()).not.toContain('sexta 10:00')
  })

  it('não guarda erro, recusa nem ferramenta que não consulta', () => {
    const e = criarEvidenciasComerciaisDoTurno()
    e.registrarConsulta('list_services', { ok: false, error: { code: 'x' } })
    e.registrarConsulta('send_message', { ok: true, text: 'oi' })
    expect(e.ler()).toEqual([])
  })

  it('evidência acima do teto fica de fora inteira (a ressalva do fim não se corta)', () => {
    const e = criarEvidenciasComerciaisDoTurno()
    e.registrarConhecimento([trecho('a'.repeat(4000))])
    expect(e.ler()).toEqual([])
  })

  it('o pacote tem no máximo 20 itens e o mais pertinente à candidata entra', () => {
    const e = criarEvidenciasComerciaisDoTurno()
    e.registrarConhecimento([trecho('Clareamento custa 90 euros.')])
    e.registrarConhecimento(Array.from({ length: 30 }, (_, i) => trecho(`assunto ${i} diverso`)))
    const pacote = e.ler('o clareamento sai por 90')
    expect(pacote).toHaveLength(20)
    expect(pacote[0]?.conteudo).toContain('Clareamento')
  })
})

describe('busca complementar de evidências', () => {
  it('monta a consulta sem palavras vazias nem repetidas', () => {
    expect(consultaDaCandidata('Olá, a sua avaliação é gratuita, gratuita!')).toBe(
      'avaliação OR gratuita',
    )
  })

  it('repete a mesma consulta sem ir ao banco, no máximo 4 por turno, e falha só avisa', async () => {
    const buscar = vi.fn(async () => [trecho('x')])
    const registrar = vi.fn()
    const warn = vi.fn()
    const recuperar = criarRecuperadorDeEvidencias({ buscar, registrar, warn })
    await recuperar('limpeza gratuita')
    await recuperar('limpeza gratuita')
    for (const t of ['clareamento', 'implante', 'aparelho', 'extração']) await recuperar(t)
    expect(buscar).toHaveBeenCalledTimes(4)
    expect(registrar).toHaveBeenCalledTimes(4)
    const falha = criarRecuperadorDeEvidencias({
      buscar: async () => Promise.reject(new Error('caiu')),
      registrar,
      warn,
    })
    await expect(falha('limpeza')).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })
})
