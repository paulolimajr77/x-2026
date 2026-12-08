// O que as funções do banco devolvem para o menu do lançamento (contato de cobrança, dados do
// recibo e resumo da venda). Módulo puro: confere a forma do JSON antes de a tela usá-lo.
import { z } from 'zod'

const text = z.string().nullable()

export const contactRowSchema = z.object({
  first_name: z.string().min(1),
  phone_e164: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
})

export const receiptSchema = z.object({
  clinic: z.object({
    name: z.string(),
    tax_id: text,
    email: text,
    city: text,
    address: text,
  }),
  payer: z.object({
    // Nulo fora do alcance de "Ver pacientes" de quem emite (1.32-J3).
    name: text,
    tax_id: text,
    // Seguro do paciente e o número (1.10c); nulo = sem seguro.
    insurance: z.object({ name: z.string(), number: text }).nullable().optional(),
  }),
  description: z.string(),
  amount_cents: z.number().int().positive(),
  currency: z.string(),
  timezone: z.string(),
  paid_at: z.string(),
  paid_method: text,
  method_name: text,
})
export type Receipt = z.infer<typeof receiptSchema>

export const INSTALLMENT_STATES = ['paid', 'overdue', 'upcoming'] as const

export const saleSummarySchema = z.object({
  sale_id: z.string(),
  // Id e nome nulos fora do alcance de quem pede (1.32-J3).
  patient_id: z.string().nullable(),
  patient_name: z.string().nullable(),
  service_id: z.string(),
  service_name: z.string(),
  kind: z.enum(['package', 'plan']),
  quantity: z.number().int(),
  // Nulo sem permissão de valores (1.32-J3).
  total_cents: z.number().int().nullable(),
  payment_mode: z.enum(['upfront', 'installments', 'per_session']),
  sold_on: z.string(),
  cancelled_at: text,
  balance: z.object({
    quantity: z.number().int(),
    consumed: z.number().int(),
    scheduled: z.number().int(),
    remaining: z.number().int(),
    unscheduled: z.number().int(),
  }),
  installments: z.array(
    z.object({
      n: z.number().int(),
      count: z.number().int(),
      state: z.enum(INSTALLMENT_STATES),
      // Só com finance.view.
      amount_cents: z.number().int().optional(),
      due_date: z.string().optional(),
    }),
  ),
})
export type SaleSummary = z.infer<typeof saleSummarySchema>
