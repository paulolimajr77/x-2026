/**
 * As frases que identificam CONTA SEM SALDO no texto do provedor. São frases e não o status HTTP
 * porque o status não distingue: a Anthropic devolve 400 (o mesmo de um pedido malformado) e a
 * OpenAI devolve 429 (o mesmo de um limite de ritmo, que passa sozinho).
 */
export const FRASES_DE_SEM_SALDO: ReadonlyArray<{
  padrao: RegExp
  provedor: 'anthropic' | 'openai'
}> = [
  { padrao: /credit balance is too low/i, provedor: 'anthropic' },
  // "You have no credits remaining. Add credits to continue using the API…" —
  // a frase que a OpenAI devolveu numa VPS em set/2026 (5–10/09 e 21/09). Sem
  // ela a espera não acontecia: ~102 mil chamadas recusadas e 17 mil `job_dead`.
  {
    padrao: /insufficient_quota|exceeded your current quota|no credits remaining/i,
    provedor: 'openai',
  },
]
