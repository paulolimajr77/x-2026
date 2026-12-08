// Tarefa 1.29: os números do topo do painel da venda (falta receber, recebido e a próxima
// parcela para o botão "Registrar <valor>"). A situação da venda vem do banco
// (app.sale_payment_status); aqui só se soma o que a pessoa pode ver.
import { describe, expect, it } from 'vitest'
import { saleNumbers, type NumbersInstallment } from '@/lib/sales/sale-numbers'

const paid = (
  entryId: string,
  amountCents: number,
  dueDate = '2030-06-01',
): NumbersInstallment => ({
  entryId,
  state: 'paid',
  amountCents,
  dueDate,
})
const pending = (
  entryId: string,
  amountCents: number,
  dueDate: string,
  state: 'overdue' | 'upcoming' = 'upcoming',
): NumbersInstallment => ({ entryId, state, amountCents, dueDate })

describe('saleNumbers', () => {
  it('parcelado com uma paga: recebido, falta receber e a próxima parcela', () => {
    expect(
      saleNumbers({ cancelled: false }, [paid('e1', 4000), pending('e2', 6000, '2030-07-02')]),
    ).toEqual({
      receivedCents: 4000,
      openCents: 6000,
      next: { entryId: 'e2', amountCents: 6000 },
    })
  })

  it('por atendimento: a próxima é a pendente de vencimento mais antigo', () => {
    expect(
      saleNumbers({ cancelled: false }, [
        paid('e1', 2000),
        pending('e3', 2000, '2030-06-19'),
        pending('e2', 2500, '2030-06-12', 'overdue'),
      ]),
    ).toEqual({
      receivedCents: 2000,
      openCents: 4500,
      next: { entryId: 'e2', amountCents: 2500 },
    })
  })

  it('mesmo vencimento: desempata pelo id, sempre igual', () => {
    const numbers = saleNumbers({ cancelled: false }, [
      pending('b', 1000, '2030-06-12'),
      pending('a', 1000, '2030-06-12'),
    ])
    expect(numbers.next?.entryId).toBe('a')
  })

  it('tudo pago: nada a receber e sem próxima parcela', () => {
    expect(saleNumbers({ cancelled: false }, [paid('e1', 10000)])).toEqual({
      receivedCents: 10000,
      openCents: 0,
      next: null,
    })
  })

  it('venda sem lançamento: zero e sem próxima (a situação vem do banco)', () => {
    expect(saleNumbers({ cancelled: false }, [])).toEqual({
      receivedCents: 0,
      openCents: 0,
      next: null,
    })
  })

  it('cancelada: o pendente que sobrou não é cobrado', () => {
    expect(
      saleNumbers({ cancelled: true }, [paid('e1', 1000), pending('e2', 5000, '2030-06-12')]),
    ).toEqual({ receivedCents: 1000, openCents: 0, next: null })
  })

  it('sem ver valores: os números de dinheiro vêm nulos', () => {
    const hidden: NumbersInstallment[] = [
      { entryId: 'e1', state: 'paid', amountCents: null, dueDate: null },
      { entryId: 'e2', state: 'upcoming', amountCents: null, dueDate: null },
    ]
    expect(saleNumbers({ cancelled: false }, hidden)).toEqual({
      receivedCents: null,
      openCents: null,
      next: null,
    })
  })
})
