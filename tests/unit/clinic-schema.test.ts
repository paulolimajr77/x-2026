import { describe, expect, it } from 'vitest'
import { clinicProfileSchema, taxIdKindFor, toE164 } from '@/lib/clinic/profile'

describe('taxIdKindFor', () => {
  it('BR empresa cnpj, BR pessoa cpf, PT nif', () => {
    expect(taxIdKindFor('BR', 'company')).toBe('cnpj')
    expect(taxIdKindFor('BR', 'individual')).toBe('cpf')
    expect(taxIdKindFor('PT', 'company')).toBe('nif')
    expect(taxIdKindFor('PT', 'individual')).toBe('nif')
  })
})

describe('toE164', () => {
  it('telemóvel de Portugal sem prefixo', () => {
    expect(toE164('912 345 678', 'PT')).toBe('+351912345678')
  })
  it('celular do Brasil com máscara', () => {
    expect(toE164('(11) 91234-5678', 'BR')).toBe('+5511912345678')
  })
  it('com + ou 00 mantém o código informado', () => {
    expect(toE164('+44 20 7946 0958', 'PT')).toBe('+442079460958')
    expect(toE164('0044 20 7946 0958', 'PT')).toBe('+442079460958')
  })
  it('número curto ou com letras é inválido', () => {
    expect(toE164('12345', 'PT')).toBeNull()
    expect(toE164('91234abc8', 'PT')).toBeNull()
  })
})

describe('clinicProfileSchema', () => {
  it('identificação: NIF válido em Portugal, inválido recusado', () => {
    const s = clinicProfileSchema('PT').identification
    expect(
      s.safeParse({
        account_type: 'company',
        legal_name: 'X Lda',
        trade_name: '',
        tax_id: '501964843',
      }).success,
    ).toBe(true)
    expect(
      s.safeParse({
        account_type: 'company',
        legal_name: 'X Lda',
        trade_name: '',
        tax_id: '501964844',
      }).success,
    ).toBe(false)
  })
  it('identificação: BR empresa exige CNPJ e pessoa exige CPF', () => {
    const s = clinicProfileSchema('BR').identification
    expect(
      s.safeParse({
        account_type: 'company',
        legal_name: 'X',
        trade_name: '',
        tax_id: '11.222.333/0001-81',
      }).success,
    ).toBe(true)
    expect(
      s.safeParse({
        account_type: 'company',
        legal_name: 'X',
        trade_name: '',
        tax_id: '529.982.247-25',
      }).success,
    ).toBe(false)
    expect(
      s.safeParse({
        account_type: 'individual',
        legal_name: 'Ana',
        trade_name: '',
        tax_id: '529.982.247-25',
      }).success,
    ).toBe(true)
  })
  it('identificação: vazio vira null (campos opcionais no cadastro)', () => {
    const r = clinicProfileSchema('PT').identification.safeParse({
      account_type: 'company',
      legal_name: '',
      tax_id: '',
      trade_name: ' ',
    })
    expect(r.success && r.data).toMatchObject({ legal_name: null, tax_id: null, trade_name: null })
  })
  it('contato: e-mail inválido e telefone fora do formato são recusados', () => {
    const s = clinicProfileSchema('PT').contact
    expect(s.safeParse({ email: 'x', phone: '' }).success).toBe(false)
    expect(s.safeParse({ email: 'a@b.pt', phone: '123' }).success).toBe(false)
    const ok = s.safeParse({ email: 'a@b.pt', phone: '912 345 678' })
    expect(ok.success && ok.data).toEqual({ email: 'a@b.pt', phone_e164: '+351912345678' })
  })
  it('endereço: código postal tem de ser do país', () => {
    const s = clinicProfileSchema('PT').address
    const base = {
      state: '',
      city: 'Lisboa',
      district: '',
      street: 'Rua A',
      street_number: '1',
      complement: '',
    }
    expect(s.safeParse({ ...base, postal_code: '1000-001' }).success).toBe(true)
    expect(s.safeParse({ ...base, postal_code: '01310-100' }).success).toBe(false)
  })
  it('segmentos: lista fechada; "none" é exclusivo; tamanho de equipe fechado', () => {
    const s = clinicProfileSchema('PT').segments
    expect(
      s.safeParse({ specialties: ['psychology', 'nutrition'], team_size: '2_5' }).success,
    ).toBe(true)
    expect(s.safeParse({ specialties: ['xyz'], team_size: '' }).success).toBe(false)
    expect(s.safeParse({ specialties: ['none', 'psychology'], team_size: '' }).success).toBe(false)
    expect(s.safeParse({ specialties: [], team_size: '11' }).success).toBe(false)
  })
  it('responsável legal: tudo vazio remove; documento validado', () => {
    const s = clinicProfileSchema('PT').legalRep
    const empty = s.safeParse({
      legal_rep_name: '',
      legal_rep_role: '',
      legal_rep_tax_id: '',
      legal_rep_email: '',
      legal_rep_phone: '',
    })
    expect(empty.success && empty.data.legal_rep_name).toBeNull()
    expect(
      s.safeParse({
        legal_rep_name: 'Ana',
        legal_rep_role: '',
        legal_rep_tax_id: '123',
        legal_rep_email: '',
        legal_rep_phone: '',
      }).success,
    ).toBe(false)
  })
  it('redes: website sem esquema ganha https', () => {
    const r = clinicProfileSchema('PT').social.safeParse({
      website: 'exemplo.pt',
      instagram: '@clinica',
      facebook: '',
      linkedin: '',
      youtube: '',
      tiktok: '',
    })
    expect(r.success && r.data.website).toBe('https://exemplo.pt')
    expect(
      clinicProfileSchema('PT').social.safeParse({
        website: 'nao é site',
        instagram: '',
        facebook: '',
        linkedin: '',
        youtube: '',
        tiktok: '',
      }).success,
    ).toBe(false)
  })
})
