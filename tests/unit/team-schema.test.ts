import { describe, expect, it } from 'vitest'
import {
  JOB_TITLE_MAX,
  MESSAGE_MAX,
  inviteLinkType,
  inviteSchema,
  mapTeamDbError,
  professionalInfoSchema,
  usagePercent,
} from '@/lib/team/schema'

const ROLE = '0b000000-0000-4000-8000-000000000001'
const base = {
  email: ' Recepcao@Teste.local ',
  jobTitle: ' Recepção ',
  roleId: ROLE,
  collaboratorType: 'administrative',
  message: '',
}

describe('inviteSchema', () => {
  it('normaliza e-mail (minúsculas, sem espaço) e apara cargo; mensagem vazia vira nula', () => {
    const r = inviteSchema.safeParse(base)
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.email).toBe('recepcao@teste.local')
      expect(r.data.jobTitle).toBe('Recepção')
      expect(r.data.message).toBeNull()
    }
  })
  it('recusa e-mail inválido, perfil que não é uuid e tipo desconhecido', () => {
    expect(inviteSchema.safeParse({ ...base, email: 'sem-arroba' }).success).toBe(false)
    expect(inviteSchema.safeParse({ ...base, roleId: 'abc' }).success).toBe(false)
    expect(inviteSchema.safeParse({ ...base, collaboratorType: 'dono' }).success).toBe(false)
  })
  it('aceita os dois tipos de colaborador', () => {
    for (const t of ['administrative', 'health_professional']) {
      expect(inviteSchema.safeParse({ ...base, collaboratorType: t }).success).toBe(true)
    }
  })
  it(`cargo até ${JOB_TITLE_MAX} e mensagem até ${MESSAGE_MAX} caracteres`, () => {
    expect(inviteSchema.safeParse({ ...base, jobTitle: 'x'.repeat(JOB_TITLE_MAX) }).success).toBe(
      true,
    )
    expect(
      inviteSchema.safeParse({ ...base, jobTitle: 'x'.repeat(JOB_TITLE_MAX + 1) }).success,
    ).toBe(false)
    expect(inviteSchema.safeParse({ ...base, message: 'm'.repeat(MESSAGE_MAX) }).success).toBe(true)
    expect(inviteSchema.safeParse({ ...base, message: 'm'.repeat(MESSAGE_MAX + 1) }).success).toBe(
      false,
    )
  })
})

describe('mapTeamDbError', () => {
  it.each([
    ['user_limit_reached', 'userLimitReached'],
    ['already_member', 'alreadyMember'],
    ['invalid_role', 'invalidRole'],
    ['role_exceeds_own', 'roleExceedsOwn'],
    ['cannot_deactivate_self', 'cannotDeactivateSelf'],
    ['last_admin', 'lastAdmin'],
    ['rate_limited', 'rateLimited'],
    ['forbidden', 'forbidden'],
    ['not_found', 'notFound'],
    ['not_invited', 'notInvited'],
    ['role_audience_mismatch', 'roleAudienceMismatch'],
  ])('%s vira %s', (message, key) => {
    expect(mapTeamDbError({ message })).toBe(key)
  })
  it('mensagem desconhecida vira generic (sem vazar o texto do banco)', () => {
    expect(mapTeamDbError({ message: 'permission denied for table memberships' })).toBe('generic')
  })
})

describe('inviteLinkType / usagePercent', () => {
  it('conta nova usa link de convite; conta com senha usa link de entrada', () => {
    expect(inviteLinkType('new_user')).toBe('invite')
    expect(inviteLinkType('existing_user')).toBe('magiclink')
  })
  it('percentual da barra fica entre 0 e 100', () => {
    expect(usagePercent(1, 2)).toBe(50)
    expect(usagePercent(5, 2)).toBe(100)
    expect(usagePercent(0, 0)).toBe(0)
  })
})

describe('dados profissionais do membro', () => {
  const info = { council: ' Ordem ', councilNumber: '', specialty: '', agendaColor: 'blue' }

  it('apara e transforma vazio em null; cor vazia = não mexe', () => {
    expect(professionalInfoSchema.parse(info)).toEqual({
      council: 'Ordem',
      councilNumber: null,
      specialty: null,
      agendaColor: 'blue',
    })
    expect(professionalInfoSchema.parse({ ...info, agendaColor: '' }).agendaColor).toBeNull()
  })

  it.each([
    ['council', 'x'.repeat(41), 'tooLong'],
    ['councilNumber', 'x'.repeat(31), 'tooLong'],
    ['specialty', 'x'.repeat(61), 'tooLong'],
    ['agendaColor', 'violet', 'invalidValue'],
  ])('recusa %s', (field, value, code) => {
    const result = professionalInfoSchema.safeParse({ ...info, [field]: value })
    expect(result.error?.issues[0]).toMatchObject({ path: [field], message: code })
  })
})
