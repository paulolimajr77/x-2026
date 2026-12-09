// Marcar só com pagamento confirmado (tarefa 1.35): a conta do sinal e a frase da espera. Só funções
// puras: quem decide de verdade a situação da marcação é o banco (pgTAP 396); aqui vale a mesma
// conta, para a tela nunca mostrar um valor diferente do que o banco vai gravar.
import { describe, expect, it } from 'vitest'
import { depositFor, holdLabel } from '@/lib/agenda/booking-payment'

describe('depositFor(priceCents, percent): sinal arredondado para baixo ao centavo', () => {
  it('30% de 60,00 € = 18,00 € de sinal e 42,00 € de restante', () => {
    expect(depositFor(6000, 30)).toEqual({ depositCents: 1800, balanceCents: 4200 })
  })

  it('33% de 50,00 € = 16,50 € de sinal e 33,50 € de restante', () => {
    expect(depositFor(5000, 33)).toEqual({ depositCents: 1650, balanceCents: 3350 })
  })

  it('100% é o pagamento cheio: sinal de tudo e restante zero', () => {
    expect(depositFor(6000, 100)).toEqual({ depositCents: 6000, balanceCents: 0 })
  })

  it('arredonda para baixo: 33% de 9,99 € = 3,29 € (não 3,30 €), restante 6,70 €', () => {
    expect(depositFor(999, 33)).toEqual({ depositCents: 329, balanceCents: 670 })
  })

  it('o sinal e o restante sempre somam o preço', () => {
    for (const [price, percent] of [
      [6000, 30],
      [5000, 33],
      [999, 33],
      [12345, 7],
      [1, 50],
    ]) {
      const { depositCents, balanceCents } = depositFor(price, percent)
      expect(depositCents + balanceCents).toBe(price)
    }
  })

  it('sinal mínimo de 1 centavo: 1% de 0,50 € (que daria 0) cobra 1 centavo', () => {
    expect(depositFor(50, 1)).toEqual({ depositCents: 1, balanceCents: 49 })
  })

  it('porcentagem fora de 1 a 100 é recusada', () => {
    expect(() => depositFor(6000, 0)).toThrow()
    expect(() => depositFor(6000, 101)).toThrow()
  })
})

describe('holdLabel(holdUntil, now): quanto falta da espera pelo pagamento', () => {
  const UNTIL = '2027-03-10T16:30:00.000Z'

  it('às 15:10 faltam 1 h 20 min (a tela escreve "até 16:30 · faltam 1 h 20")', () => {
    expect(holdLabel(UNTIL, '2027-03-10T15:10:00.000Z')).toEqual({
      expired: false,
      hours: 1,
      minutes: 20,
    })
  })

  it('faltando menos de uma hora: 0 h e os minutos', () => {
    expect(holdLabel(UNTIL, '2027-03-10T15:45:00.000Z')).toEqual({
      expired: false,
      hours: 0,
      minutes: 45,
    })
  })

  it('faltando duas horas cravadas: 2 h e 0 min', () => {
    expect(holdLabel(UNTIL, '2027-03-10T14:30:00.000Z')).toEqual({
      expired: false,
      hours: 2,
      minutes: 0,
    })
  })

  it('no instante do prazo já venceu (o banco expira quando payment_hold_until <= agora)', () => {
    expect(holdLabel(UNTIL, UNTIL)).toEqual({ expired: true, hours: 0, minutes: 0 })
  })

  it('depois do prazo: vencida, sem horas negativas', () => {
    expect(holdLabel(UNTIL, '2027-03-10T18:00:00.000Z')).toEqual({
      expired: true,
      hours: 0,
      minutes: 0,
    })
  })

  it('não lê o relógio da máquina: só o "agora" recebido decide', () => {
    expect(holdLabel(UNTIL, '2027-03-10T16:00:00.000Z').expired).toBe(false)
    expect(holdLabel(UNTIL, '2027-03-10T17:00:00.000Z').expired).toBe(true)
  })
})
