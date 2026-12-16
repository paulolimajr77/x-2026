// Ritmo e proteção de envio. Puro.
import { z } from 'zod'
import { todayIn } from '@/lib/dates'
import { HEALTH_DEFAULTS, type HealthKnobs } from './circuit'

// O que fazer com a resposta de public.reserve_send_slot.
const MAX_INLINE_WAIT_SECONDS = 60

export function paceDelay(reserve: {
  allowed: boolean
  waitSeconds: number
  reason: string
}): { send: true } | { waitMs: number } | { retryInSeconds: number } {
  // 'unavailable' segue para o envio: o sendOutbound já recusa canal desligado ou inexistente.
  if (reserve.allowed || reserve.reason === 'unavailable') return { send: true }
  return reserve.waitSeconds <= MAX_INLINE_WAIT_SECONDS
    ? { waitMs: reserve.waitSeconds * 1000 }
    : { retryInSeconds: reserve.waitSeconds }
}

export type Protection = {
  replyFrom: number
  replyTo: number
  initiateFrom: number
  initiateTo: number
  /** 1 = segunda … 6 = sábado; domingo é `sundays`. */
  initiateDays: number[]
  sundays: boolean
  warmedUp: boolean
  /** 'AAAA-MM-DD'; sem data o número tem idade 0. */
  numberStartedOn: string | null
  dailyCap: number
  maxPerHour: number
  minGapSeconds: number
  jitterSeconds: number
  repeatWindow: number
  repeatSimilarity: number
  repeatCopies: number
  delayReadMs: number
  delayPerCharMs: number
  delayMinMs: number
  delayMaxMs: number
  /** null = o fuso da clínica. */
  timezone: string | null
}

// Envio iniciado (9h–19h, seg a sex): mais curto que o do Deskcomm (7h–22h, todos os dias) de
// propósito; não se manda mensagem a paciente à noite nem no domingo. A clínica pode mudar.
export const PROTECTION_DEFAULTS: Protection = {
  replyFrom: 7,
  replyTo: 22,
  initiateFrom: 9,
  initiateTo: 19,
  initiateDays: [1, 2, 3, 4, 5],
  sundays: false,
  warmedUp: false,
  numberStartedOn: null,
  dailyCap: 50,
  maxPerHour: 120,
  minGapSeconds: 1.2,
  jitterSeconds: 0.8,
  repeatWindow: 20,
  repeatSimilarity: 0.8,
  repeatCopies: 2,
  delayReadMs: 900,
  delayPerCharMs: 22,
  delayMinMs: 1200,
  delayMaxMs: 7500,
  timezone: null,
}

/** O jsonb gravado no canal: o ritmo e os limiares do disjuntor (padrões em circuit.ts). */
export type StoredProtection = Partial<Protection & HealthKnobs>

export function effectiveProtection(stored: Partial<Protection>): Protection {
  return { ...PROTECTION_DEFAULTS, ...stored }
}

const num = (min: number, max: number) => z.number().min(min).max(max).optional()
const int = (min: number, max: number) => z.number().int().min(min).max(max).optional()

function isTimeZone(value: string): boolean {
  try {
    todayIn(value)
    return true
  } catch {
    return false
  }
}

/** Só as chaves preenchidas. Os limites são os de app.channel_protection_valid; o futuro é o banco que recusa. */
export const protectionSchema = z
  .strictObject({
    replyFrom: int(0, 24),
    replyTo: int(0, 24),
    initiateFrom: int(0, 24),
    initiateTo: int(0, 24),
    initiateDays: z
      .array(z.number().int().min(1).max(6))
      .refine((days) => new Set(days).size === days.length)
      .optional(),
    sundays: z.boolean().optional(),
    warmedUp: z.boolean().optional(),
    numberStartedOn: z.iso.date().optional(),
    dailyCap: int(1, 1000),
    maxPerHour: int(1, 1000),
    minGapSeconds: num(0.5, 60),
    jitterSeconds: num(0, 30),
    repeatWindow: int(5, 100),
    repeatSimilarity: num(0.5, 1),
    repeatCopies: int(1, 10),
    delayReadMs: int(0, 10000),
    delayPerCharMs: int(0, 200),
    delayMinMs: int(0, 15000),
    delayMaxMs: int(1200, 30000),
    timezone: z.string().refine(isTimeZone).optional(),
    healthWindowMs: int(60_000, 86_400_000),
    blockRateThreshold: num(0, 1),
    blockRateMinSends: int(1, 1000),
    responseRateFloor: num(0, 1),
    responseRateMinSends: int(1, 1000),
    healthCooldownMs: int(0, 86_400_000),
  })
  .refine((stored) => {
    const p = effectiveProtection(stored)
    return p.replyFrom < p.replyTo && p.initiateFrom < p.initiateTo && p.delayMinMs <= p.delayMaxMs
  })

/** Ficou mais solto que o padrão: aumenta o risco de o WhatsApp bloquear o número. */
export function isLoosening(stored: StoredProtection): boolean {
  const p = { ...HEALTH_DEFAULTS, ...effectiveProtection(stored), ...stored }
  const d = { ...HEALTH_DEFAULTS, ...PROTECTION_DEFAULTS }
  return (
    p.dailyCap > d.dailyCap ||
    p.maxPerHour > d.maxPerHour ||
    p.minGapSeconds < d.minGapSeconds ||
    p.repeatCopies > d.repeatCopies ||
    p.repeatSimilarity > d.repeatSimilarity ||
    p.repeatWindow < d.repeatWindow ||
    p.blockRateThreshold > d.blockRateThreshold ||
    p.blockRateMinSends > d.blockRateMinSends ||
    p.healthCooldownMs < d.healthCooldownMs ||
    // Janela curta nunca junta o mínimo de envios: o disjuntor deixa de segurar.
    p.healthWindowMs < d.healthWindowMs ||
    p.responseRateFloor < d.responseRateFloor ||
    p.responseRateMinSends > d.responseRateMinSends ||
    p.warmedUp
  )
}

// [idade máxima em dias, teto do dia]; depois do último degrau vale só o teto configurado.
const WARMUP_STEPS = [
  [3, 20],
  [7, 50],
  [14, 100],
  [30, 200],
] as const

export function warmupCap(
  number: Pick<Protection, 'numberStartedOn' | 'warmedUp' | 'dailyCap'>,
  today: string,
): number {
  if (number.warmedUp) return number.dailyCap
  const age = number.numberStartedOn
    ? (Date.parse(today) - Date.parse(number.numberStartedOn)) / 86_400_000
    : 0
  const step = WARMUP_STEPS.find(([maxAge]) => age <= maxAge)
  return step ? Math.min(step[1], number.dailyCap) : number.dailyCap
}

const profile = (
  dailyCap: number,
  maxPerHour: number,
  minGapSeconds: number,
  jitterSeconds: number,
  repeatWindow: number,
  repeatSimilarity: number,
  repeatCopies: number,
  delayReadMs: number,
  delayPerCharMs: number,
  delayMinMs: number,
  delayMaxMs: number,
  warmedUp: boolean,
): Partial<Protection> => ({
  dailyCap,
  maxPerHour,
  minGapSeconds,
  jitterSeconds,
  repeatWindow,
  repeatSimilarity,
  repeatCopies,
  delayReadMs,
  delayPerCharMs,
  delayMinMs,
  delayMaxMs,
  warmedUp,
})

/** Só ritmo: perfil nunca mexe em janelas, dias, data de início nem fuso. */
export const PROTECTION_PROFILES = {
  careful: profile(20, 60, 3, 2, 30, 0.75, 1, 1500, 35, 2000, 12000, false),
  normal: profile(50, 120, 1.2, 0.8, 20, 0.8, 2, 900, 22, 1200, 7500, false),
  fast: profile(150, 240, 0.8, 0.5, 20, 0.85, 3, 600, 15, 800, 5000, true),
}
