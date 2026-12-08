// Quem faz o serviço (1.10d). Desde a 1.33 parte 2 não há preço por profissional: o preço é o do
// serviço para qualquer um, e este módulo só responde quem pode atender.
import { describe, expect, it } from 'vitest'
import * as professionalPrice from '@/lib/services/professional-price'
import {
  professionalsForService,
  type ServiceProfessionalRows,
} from '@/lib/services/professional-price'

const rows: ServiceProfessionalRows = {
  professionals: [{ userId: 'ana' }, { userId: 'rui' }],
}

describe('quem faz o serviço', () => {
  it('lista vazia: todos fazem', () => {
    expect(professionalsForService({ professionals: [] }, ['ana', 'bia'])).toEqual(['ana', 'bia'])
  })

  it('com lista: só os da lista, na ordem dada', () => {
    expect(professionalsForService(rows, ['bia', 'rui', 'ana'])).toEqual(['rui', 'ana'])
  })
})

describe('sem preço por profissional (1.33 parte 2)', () => {
  it('o módulo só exporta quem faz o serviço (sem conta de preço)', () => {
    expect(Object.keys(professionalPrice)).toEqual(['professionalsForService'])
  })
})
