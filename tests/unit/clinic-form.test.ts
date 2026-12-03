import { describe, expect, it, vi } from 'vitest'
import ptBR from '@/messages/pt-BR.json'
import ptPT from '@/messages/pt-PT.json'
import {
  createWithFreeSlug,
  isValidTimezone,
  newClinicSchema,
  slugify,
  TIMEZONES,
} from '@/lib/admin/clinic-form'
import { getCountryConfig } from '@/lib/country'

// Mesma regra de platform_create_clinic.
const DB_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
const validForDb = (slug: string) => DB_SLUG.test(slug) && slug.length >= 3 && slug.length <= 60

describe('slugify', () => {
  it('tira acento, baixa a caixa e troca o resto por hífen', () => {
    expect(slugify('Clínica São João!')).toBe('clinica-sao-joao')
    expect(slugify('  Fisio & Saúde -- 24h ')).toBe('fisio-saude-24h')
  })

  it('nome sem letra nem número vira clinica', () => {
    expect(slugify('***')).toBe('clinica')
    expect(slugify('')).toBe('clinica')
  })

  it('nome curto ganha o prefixo clinica- (o banco exige 3 caracteres)', () => {
    expect(slugify('Zé')).toBe('clinica-ze')
    expect(slugify('A')).toBe('clinica-a')
    expect(slugify('Ana')).toBe('ana')
  })

  it('corta em 60 sem terminar em hífen', () => {
    expect(slugify('a'.repeat(120))).toBe('a'.repeat(60))
    expect(slugify(`${'a'.repeat(59)} bbb`)).toBe('a'.repeat(59))
  })
})

describe('fusos por país', () => {
  it('lista os fusos do desenho e o padrão de cada país está nela', () => {
    expect(TIMEZONES.BR.map((z) => z.id)).toEqual([
      'America/Sao_Paulo',
      'America/Manaus',
      'America/Rio_Branco',
      'America/Noronha',
    ])
    expect(TIMEZONES.PT.map((z) => z.id)).toEqual(['Europe/Lisbon', 'Atlantic/Azores'])
    for (const country of ['BR', 'PT'] as const) {
      expect(isValidTimezone(country, getCountryConfig(country).defaultTimezone)).toBe(true)
    }
  })

  it('recusa fuso de outro país ou inventado', () => {
    expect(isValidTimezone('PT', 'America/Manaus')).toBe(false)
    expect(isValidTimezone('BR', 'Europe/Lisbon')).toBe(false)
    expect(isValidTimezone('BR', 'Marte/Olimpo')).toBe(false)
    expect(isValidTimezone('BR', '')).toBe(false)
    expect(isValidTimezone('BR', 'America/Manaus')).toBe(true)
  })

  it('todo rótulo existe nas duas línguas', () => {
    for (const messages of [ptBR, ptPT]) {
      for (const zone of [...TIMEZONES.BR, ...TIMEZONES.PT]) {
        const text = zone.labelKey
          .split('.')
          .reduce<unknown>((node, k) => (node as Record<string, unknown>)?.[k], messages.admin)
        expect(text, zone.labelKey).toMatch(/\(UTC[+−]\d\)$/)
      }
    }
  })
})

describe('dados da nova clínica', () => {
  const ok = {
    name: '  Clínica X  ',
    country: 'BR',
    locale: 'pt-BR',
    timezone: 'America/Manaus',
    adminEmail: ' dona@exemplo.com.br ',
  }
  const errorOf = (patch: Partial<typeof ok>) =>
    newClinicSchema.safeParse({ ...ok, ...patch }).error?.issues[0]?.message

  it('apara os textos', () => {
    expect(newClinicSchema.parse(ok)).toEqual({
      ...ok,
      name: 'Clínica X',
      adminEmail: 'dona@exemplo.com.br',
    })
  })

  it('devolve a chave do erro de cada campo', () => {
    expect(errorOf({ name: '   ' })).toBe('invalidName')
    expect(errorOf({ name: 'a'.repeat(121) })).toBe('invalidName')
    expect(errorOf({ country: 'ES' })).toBe('invalidCountry')
    expect(errorOf({ locale: 'en' })).toBe('invalidCountry')
    expect(errorOf({ country: 'PT' })).toBe('invalidTimezone')
    expect(errorOf({ adminEmail: 'sem-arroba' })).toBe('invalidEmail')
    expect(errorOf({ adminEmail: `${'a'.repeat(320)}@x.com` })).toBe('invalidEmail')
  })
})

describe('createWithFreeSlug', () => {
  const taken = { data: null, error: { code: '23505', message: 'slug_taken' } }
  const race = {
    data: null,
    error: {
      code: '23505',
      message: 'duplicate key value violates unique constraint "organizations_slug_key"',
    },
  }
  const done = { data: 'id-1', error: null }

  it('tenta slug, slug-2, slug-3 enquanto o banco recusar por repetição', async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce(taken)
      .mockResolvedValueOnce(race)
      .mockResolvedValueOnce(done)
    await expect(createWithFreeSlug('fisio', create)).resolves.toEqual(done)
    expect(create.mock.calls.map((c) => c[0])).toEqual(['fisio', 'fisio-2', 'fisio-3'])
  })

  it('para em slug-20 e devolve a recusa', async () => {
    const create = vi.fn().mockResolvedValue(taken)
    await expect(createWithFreeSlug('fisio', create)).resolves.toEqual(taken)
    expect(create).toHaveBeenCalledTimes(20)
    expect(create).toHaveBeenLastCalledWith('fisio-20')
  })

  it('outro erro volta na hora, mesmo sendo de unicidade em outra coisa', async () => {
    for (const error of [
      { code: '42501', message: 'platform_admin_required' },
      { code: '23505', message: 'duplicate key value violates unique constraint "roles_name_key"' },
      { code: '22023', message: 'invalid_timezone' },
    ]) {
      const create = vi.fn().mockResolvedValue({ data: null, error })
      await expect(createWithFreeSlug('fisio', create)).resolves.toEqual({ data: null, error })
      expect(create).toHaveBeenCalledTimes(1)
    }
  })

  it('o sufixo cabe em 60 e o endereço continua válido', async () => {
    for (const base of [slugify('a'.repeat(80)), slugify(`${'a'.repeat(56)} bb c`)]) {
      const create = vi.fn().mockResolvedValue(taken)
      await createWithFreeSlug(base, create)
      const tried = create.mock.calls.map((c) => c[0] as string)
      expect(tried.every(validForDb), tried.join(' ')).toBe(true)
      expect(new Set(tried).size).toBe(20)
      expect(tried[19].endsWith('-20')).toBe(true)
    }
  })
})
