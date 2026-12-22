// Dia + hora citados sem data DD/MM ("amanhã às 14h", "quinta-feira às 11h", "dia 22 às 15h",
// "2026-12-22 15:00"). Sem ferramenta de agenda no turno, esses horários são invenção como os do
// DD/MM; o horário de funcionamento ("abrimos de segunda a sexta, das 8h às 18h") passa.
const sem = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const DIA =
  /\b(?:(?:seg|ter|qua|qui|sex|sab|dom)\.|\d{1,2}\s+de\s+(?:jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b)|\b(?:amanha|hoje|depois\s+de\s+amanha|(?:segunda|terca|quarta|quinta|sexta)(?:-?\s*feira)?|sabado|domingo|dia\s+\d{1,2}|\d{1,2}\s+de\s+(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)|\d{4}-\d{2}-\d{2})\b/
const HORA_DO_RELOGIO = /\b\d{1,2}(?:h(?:\d{2})?|:\d{2})(?![\d/])|\b\d{1,2}\s+horas\b/
const HORA_POR_EXTENSO =
  /\bas\s+(?:um|uma|duas|dois|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)(?:\s+horas?)?\s+(?:da|de)\s+(?:manha|tarde|noite)\b/
const FUNCIONAMENTO =
  /\b(?:atendemos|abrimos|funcionamos|fechamos|funcionamento|aberto|horario\s+de\s+(?:atendimento|funcionamento)|todos\s+os\s+dias|dias\s+uteis)\b|\b(?:segunda|terca|quarta|quinta|sexta|sabado)(?:-?\s*feira)?\s+a\s+(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)/

/** As frases (sem acento, minúsculas) que citam dia e hora do relógio e não são o horário de funcionamento. */
export function frasesComDiaEHora(corpo: string): string[] {
  return sem(corpo)
    .split(/(?<=[.!?\n])\s+/u)
    .filter(
      (f) =>
        DIA.test(f) &&
        (HORA_DO_RELOGIO.test(f) || HORA_POR_EXTENSO.test(f)) &&
        !FUNCIONAMENTO.test(f),
    )
}

/** True quando alguma frase cita dia e hora do relógio que não são o horário de funcionamento. */
export function citaDiaEHoraSemData(corpo: string): boolean {
  return frasesComDiaEHora(corpo).length > 0
}
