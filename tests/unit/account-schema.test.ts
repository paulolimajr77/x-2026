import { describe, expect, it } from 'vitest'
import {
  mapAccountDbError,
  mapPasswordError,
  myDataSchema,
  passwordSchema,
  prefsSchema,
} from '@/lib/account/schema'
import { supportContacts } from '@/lib/account/support'

const BASE = {
  fullName: '  Joana Silva ',
  preferredName: '',
  phone: '912 345 678',
  birthDate: '',
  taxId: '',
  emergencyName: '',
  emergencyPhone: '',
  postalCode: '',
  state: '',
  city: ' Lisboa ',
  district: '',
  street: '',
  streetNumber: '',
  complement: '',
}

describe('meus dados', () => {
  it('apara, transforma vazio em null e leva o telefone para E.164 do país', () => {
    const parsed = myDataSchema('PT').parse(BASE)
    expect(parsed).toMatchObject({
      full_name: 'Joana Silva',
      preferred_name: null,
      phone_e164: '+351912345678',
      birth_date: null,
      city: 'Lisboa',
    })
  })

  it.each([
    ['fullName', '   ', 'required'],
    ['fullName', 'a'.repeat(121), 'tooLong'],
    ['preferredName', 'a'.repeat(61), 'tooLong'],
    ['phone', '12', 'invalidPhone'],
    ['emergencyPhone', 'abc', 'invalidPhone'],
    ['taxId', '1'.repeat(21), 'tooLong'],
    ['birthDate', '2030-02-30', 'invalidDate'],
    ['birthDate', '2999-01-01', 'invalidDate'],
  ])('recusa %s inválido', (field, value, code) => {
    const result = myDataSchema('PT').safeParse({ ...BASE, [field]: value })
    expect(result.success).toBe(false)
    expect(result.error!.issues[0].message).toBe(code)
    expect(result.error!.issues[0].path[0]).toBe(field)
  })

  it('preferências: só cores e visões conhecidas; ausente = não mexe', () => {
    expect(prefsSchema.parse({ agendaColor: 'terracotta' })).toEqual({
      agendaColor: 'terracotta',
    })
    expect(prefsSchema.parse({ agendaDefaultView: 'week' })).toEqual({ agendaDefaultView: 'week' })
    expect(prefsSchema.safeParse({ agendaColor: 'violet' }).success).toBe(false)
    expect(prefsSchema.safeParse({ agendaDefaultView: 'year' }).success).toBe(false)
  })

  it('erro do banco vira chave de tela; desconhecido é generic', () => {
    expect(mapAccountDbError({ message: 'cannot_end_current' })).toBe('cannotEndCurrent')
    expect(mapAccountDbError({ message: 'not_member' })).toBe('forbidden')
    expect(mapAccountDbError({ message: 'invalid_value' })).toBe('invalidValue')
    expect(mapAccountDbError({ message: 'qualquer' })).toBe('generic')
  })
})

describe('trocar senha', () => {
  const base = { currentPassword: 'atual-123456', newPassword: 'nova-senha-123', code: '' }
  const input = { ...base, confirmPassword: base.newPassword }

  it('aceita a nova senha com 10 caracteres, letras e números, confirmada', () => {
    expect(passwordSchema.safeParse(input).success).toBe(true)
  })

  it.each([
    ['currentPassword', { currentPassword: '' }, 'required'],
    ['newPassword', { newPassword: 'curta1', confirmPassword: 'curta1' }, 'weakPassword'],
    [
      'newPassword',
      { newPassword: 'so-letras-aqui', confirmPassword: 'so-letras-aqui' },
      'weakPassword',
    ],
    ['confirmPassword', { confirmPassword: 'outra-senha-123' }, 'mismatch'],
    ['code', { code: '12ab' }, 'invalidCode'],
  ])('recusa %s', (field, change, code) => {
    const result = passwordSchema.safeParse({ ...input, ...change })
    expect(result.error?.issues[0]).toMatchObject({ path: [field], message: code })
  })

  it.each([
    ['signIn', { code: 'invalid_credentials', status: 400 }, 'wrongPassword'],
    ['signIn', { status: 429 }, 'rateLimited'],
    ['mfa', { code: 'mfa_verification_failed', status: 422 }, 'invalidCode'],
    ['update', { code: 'same_password', status: 422 }, 'samePassword'],
    ['update', { code: 'weak_password', status: 422 }, 'weakPassword'],
    ['update', { code: 'over_request_rate_limit', status: 429 }, 'rateLimited'],
    ['update', { code: 'outra', status: 500 }, 'generic'],
  ] as const)('erro do Auth em %s vira mensagem', (step, error, key) => {
    expect(mapPasswordError(step, error)).toBe(key)
  })

  it('sessão que não vale e segundo fator têm mensagem própria', () => {
    expect(mapAccountDbError({ message: 'session_not_active' })).toBe('sessionNotActive')
    expect(mapAccountDbError({ message: 'mfa_required' })).toBe('mfaRequired')
  })
})

describe('Ajuda e suporte', () => {
  it('sem variável, nada aparece', () => {
    expect(supportContacts({})).toBeNull()
    expect(supportContacts({ SUPPORT_EMAIL: ' ', SUPPORT_WHATSAPP: '' })).toBeNull()
  })

  it('cada linha aparece só com a sua variável válida', () => {
    expect(supportContacts({ SUPPORT_EMAIL: 'ajuda@exemplo.pt' })).toEqual({
      email: 'ajuda@exemplo.pt',
      whatsapp: null,
    })
    expect(supportContacts({ SUPPORT_WHATSAPP: '+351 912 345 678' })).toEqual({
      email: null,
      whatsapp: { label: '+351 912 345 678', url: 'https://wa.me/351912345678' },
    })
    expect(supportContacts({ SUPPORT_EMAIL: 'nao-e-email', SUPPORT_WHATSAPP: 'x' })).toBeNull()
  })
})
