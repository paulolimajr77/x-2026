import { describe, expect, it } from 'vitest'
import { canonicalPhone, phoneVariants, toAddress } from '@/lib/channels/address'

describe('toAddress (telefone)', () => {
  it('E.164 válido passa', () => {
    expect(toAddress('phone', '+351910000001')).toEqual({ kind: 'phone', value: '+351910000001' })
  })

  it('aceita espaços e traços dentro do número com +', () => {
    expect(toAddress('phone', ' +351 910 000 001 ')).toEqual({
      kind: 'phone',
      value: '+351910000001',
    })
  })

  it('sem + não há país padrão: nulo', () => {
    expect(toAddress('phone', '910000001')).toBeNull()
    expect(toAddress('phone', '5511900000001')).toBeNull()
  })

  it('lixo e vazio: nulo', () => {
    expect(toAddress('phone', 'abc')).toBeNull()
    expect(toAddress('phone', '')).toBeNull()
    expect(toAddress('phone', '+12')).toBeNull()
  })

  it('celular do Brasil sem o nono dígito sai com o 9', () => {
    expect(toAddress('phone', '+553198966398')).toEqual({ kind: 'phone', value: '+5531998966398' })
  })

  it('celular do Brasil com o 9 não muda; fixo não ganha 9', () => {
    expect(toAddress('phone', '+5531998966398')?.value).toBe('+5531998966398')
    expect(toAddress('phone', '+553132345678')?.value).toBe('+553132345678')
  })
})

describe('canonicalPhone / phoneVariants', () => {
  it('canonicalPhone põe o 9 no celular BR e deixa o resto', () => {
    expect(canonicalPhone('+553198966398')).toBe('+5531998966398')
    expect(canonicalPhone('+553132345678')).toBe('+553132345678')
    expect(canonicalPhone('+351910000001')).toBe('+351910000001')
  })

  it('celular BR: duas grafias, a canônica primeiro (qualquer entrada)', () => {
    expect(phoneVariants('+553198966398')).toEqual(['+5531998966398', '+553198966398'])
    expect(phoneVariants('+5531998966398')).toEqual(['+5531998966398', '+553198966398'])
  })

  it('9 grudado em fixo não vira o fixo de outra pessoa', () => {
    // mesmos casos do supabase/tests/570_contact_identity.test.sql
    expect(phoneVariants('+5531932345678')).toEqual(['+5531932345678'])
    expect(toAddress('phone', '+5531932345678')?.value).toBe('+5531932345678')
  })

  it('fixo BR e Portugal: só uma grafia', () => {
    expect(phoneVariants('+553132345678')).toEqual(['+553132345678'])
    expect(phoneVariants('+351910000001')).toEqual(['+351910000001'])
  })
})

describe('toAddress (outros tipos)', () => {
  it('texto aparado e não vazio passa', () => {
    expect(toAddress('telegram', '  12345  ')).toEqual({ kind: 'telegram', value: '12345' })
    expect(toAddress('instagram', 'abc')).toEqual({ kind: 'instagram', value: 'abc' })
    expect(toAddress('web_visitor', 'v-1')).toEqual({ kind: 'web_visitor', value: 'v-1' })
  })

  it('vazio ou só espaços: nulo', () => {
    expect(toAddress('messenger', '   ')).toBeNull()
    expect(toAddress('telegram', '')).toBeNull()
  })

  it('até 200 caracteres; 201: nulo', () => {
    expect(toAddress('telegram', 'x'.repeat(200))?.value).toHaveLength(200)
    expect(toAddress('telegram', 'x'.repeat(201))).toBeNull()
  })
})
