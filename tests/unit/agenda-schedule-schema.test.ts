// O formulário "Agendar atendimento": o que vem da tela e a cobrança decidida no ato.
import { describe, expect, it } from 'vitest'
import { readAppointmentForm } from '@/lib/agenda/schema'

const ID = 'c0000000-0000-4000-8000-00000000000c'
const SALE = 'd0000000-0000-4000-8000-00000000000d'

function form(extra: Record<string, string> = {}) {
  const data = new FormData()
  const values = {
    client_request_id: ID,
    patient_id: ID,
    service_id: ID,
    charge_kind: 'single',
    sale_id: '',
    price: '150,00',
    professional_id: ID,
    date: '2027-03-15',
    time: '10:00',
    duration_min: '60',
    room_id: '',
    status: 'scheduled',
    notes: '',
    confirm_issues: '',
    ...extra,
  }
  for (const [name, value] of Object.entries(values)) data.set(name, value)
  return data
}

const errors = (extra: Record<string, string>) => {
  const result = readAppointmentForm(form(extra), 'pt-PT')
  return result.ok ? {} : result.fieldErrors
}

describe('readAppointmentForm', () => {
  it('avulso: o preço digitado vira centavos; sem sala e sem observações ficam nulos', () => {
    const result = readAppointmentForm(form(), 'pt-PT')
    expect(result).toEqual({
      ok: true,
      value: {
        clientRequestId: ID,
        patientId: ID,
        serviceId: ID,
        chargeKind: 'single',
        saleId: null,
        priceCents: 15000,
        priceNote: null,
        professionalId: ID,
        date: '2027-03-15',
        time: '10:00',
        durationMin: 60,
        roomId: null,
        initialStatus: 'scheduled',
        statusReasonId: null,
        statusNote: null,
        notes: null,
        salesOwnerId: null,
        confirmIssues: false,
      },
    })
  })

  it('sem cobrança escolhida não agenda', () => {
    expect(errors({ charge_kind: '' })).toEqual({ charge: 'pickCharge' })
  })

  it('avulso: valor digitado tem de ser maior que zero', () => {
    for (const price of ['0', '-5', 'abc']) {
      expect(errors({ price }), price).toEqual({ price: 'invalidPrice' })
    }
  })

  it('avulso sem valor digitado: nulo, o servidor usa o de tabela (1.32-I)', () => {
    const result = readAppointmentForm(form({ price: '' }), 'pt-PT')
    expect(result.ok && result.value).toMatchObject({ priceCents: null, priceNote: null })
  })

  it('avulso leva a justificativa do preço; outras cobranças, não', () => {
    const single = readAppointmentForm(form({ price_note: ' Da casa ' }), 'pt-PT')
    expect(single.ok && single.value).toMatchObject({ priceNote: 'Da casa' })
    const courtesy = readAppointmentForm(
      form({ charge_kind: 'courtesy', price_note: 'x' }),
      'pt-PT',
    )
    expect(courtesy.ok && courtesy.value).toMatchObject({ priceNote: null })
  })

  it('pacote e plano exigem a venda e ignoram o preço', () => {
    expect(errors({ charge_kind: 'package' })).toEqual({ charge: 'pickCharge' })
    const result = readAppointmentForm(
      form({ charge_kind: 'plan', sale_id: SALE, price: 'qualquer' }),
      'pt-PT',
    )
    expect(result.ok && result.value).toMatchObject({ saleId: SALE, priceCents: null })
  })

  it('cortesia não leva preço nem venda', () => {
    const result = readAppointmentForm(form({ charge_kind: 'courtesy', sale_id: SALE }), 'pt-PT')
    expect(result.ok && result.value).toMatchObject({ saleId: null, priceCents: null })
  })

  it('aponta o campo que falta', () => {
    expect(
      errors({ patient_id: '', service_id: '', professional_id: '', date: '', time: '25:00' }),
    ).toEqual({
      patient: 'pickPatient',
      service: 'pickService',
      professional: 'pickProfessional',
      date: 'invalidDate',
      time: 'invalidTime',
    })
  })

  it('duração de 5 a 720 minutos, inteira', () => {
    for (const duration_min of ['', '4', '721', '30.5']) {
      expect(errors({ duration_min }), duration_min).toEqual({ duration: 'invalidDuration' })
    }
  })

  it('situação só entre as quatro; observações até 1000; confirmação dos avisos', () => {
    expect(errors({ status: 'confirmed' })).toEqual({ form: 'invalidValue' })
    expect(errors({ notes: 'x'.repeat(1001) })).toEqual({ notes: 'notesTooLong' })
    const result = readAppointmentForm(
      form({
        status: 'no_show',
        status_reason_id: SALE,
        status_note: ' sem aviso ',
        notes: '  veio atrasada ',
        confirm_issues: '1',
      }),
      'pt-PT',
    )
    expect(result.ok && result.value).toMatchObject({
      initialStatus: 'no_show',
      statusReasonId: SALE,
      statusNote: 'sem aviso',
      notes: 'veio atrasada',
      confirmIssues: true,
    })
  })
})

describe('readAppointmentForm: motivo da situação (1.27)', () => {
  it('Falta e Desmarcado pedem motivo; as outras situações o ignoram', () => {
    expect(errors({ status: 'no_show' })).toEqual({ reason: 'pickReason' })
    expect(errors({ status: 'cancelled' })).toEqual({ reason: 'pickReason' })
    const result = readAppointmentForm(
      form({ status: 'done', status_reason_id: SALE, status_note: 'x' }),
      'pt-PT',
    )
    expect(result.ok && result.value).toMatchObject({ statusReasonId: null, statusNote: null })
  })

  it('observação do motivo até 200 caracteres', () => {
    expect(
      errors({ status: 'no_show', status_reason_id: SALE, status_note: 'x'.repeat(201) }),
    ).toEqual({ reason: 'noteTooLong' })
  })
})

describe('readAppointmentForm: cobrança a definir (1.10c)', () => {
  it('vai sem preço e sem venda, mesmo que a tela mande', () => {
    const result = readAppointmentForm(
      form({ charge_kind: 'pending', price: '70,00', sale_id: SALE }),
      'pt-PT',
    )
    expect(result.ok && result.value).toMatchObject({
      chargeKind: 'pending',
      priceCents: null,
      saleId: null,
    })
  })
})

describe('readAppointmentEditForm: cobrança a definir (1.10c)', () => {
  it('aceita "pending" e não leva preço', async () => {
    const { readAppointmentEditForm } = await import('@/lib/agenda/schema')
    const data = form({ charge: 'pending', price: '70,00', updated_at: '2027-03-01T10:00:00Z' })
    data.set('professional_id', ID)
    const result = readAppointmentEditForm(data, 'pt-PT')
    expect(result.ok && result.value).toMatchObject({ charge: 'pending', priceCents: null })
  })
})
