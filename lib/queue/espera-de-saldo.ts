/**
 * PROVEDOR SEM SALDO — a resposta ESPERA a recarga, em vez de morrer.
 *
 * ## O que acontecia
 *
 * Quando a conta do provedor de IA fica sem crédito, toda chamada volta
 * recusada ("Your credit balance is too low to access the Anthropic API", 400).
 * A fila tratava isso como qualquer falha: 5 tentativas com espera de 10 s a
 * 80 s — **dois minutos e meio** — e depois `dead` + `job_dead` na Central.
 * Só que saldo não volta sozinho em dois minutos e meio: volta quando alguém
 * recarrega, e isso leva o tempo de a pessoa perceber.
 *
 * Medido numa instalação real (24/09/2026): o saldo acabou às 09:48, a recarga
 * entrou às 11:02. Nesse intervalo 19 chamadas foram recusadas; um cliente foi
 * respondido 67 minutos depois (por sorte, pelo follow-up que caiu depois da
 * recarga) e outro NUNCA foi respondido pela IA — o job dele tinha morrido às
 * 09:51. Na Central, três "Uma tarefa do assistente falhou e parou de tentar",
 * que não dizem que a causa era uma só e que se resolvia com uma recarga.
 *
 * ## O que muda
 *
 *   - o job que falhou por falta de saldo volta à fila SEM gastar tentativa
 *     (`QueueDb.fail` com erro nulo), a cada 2 min na primeira meia hora e a cada 10 min
 *     depois — quem recarrega logo é respondido logo;
 *   - a espera tem teto: `JANELA_DA_ESPERA_MS` a partir da criação do job.
 *     Passado o teto, o erro segue o caminho de sempre (`failJob` → `job_dead`),
 *     e a conversa aparece na Central como qualquer outra que falhou;
 *   - o aviso aos administradores da clínica é o que já existe (`ai_note_fallback` e o
 *     e-mail de `lib/ai/notify.ts`, um por dia e fonte, apaga quando a fonte volta);
 *   - conferir se alguém já respondeu antes de enviar a resposta que esperou é do turno
 *     do agente (Task 2.11a).
 *
 * ## Por que 6 horas
 *
 * É o tempo de alguém ver o aviso num dia de trabalho e recarregar, e fica longe
 * da janela de 24 h do WhatsApp oficial (fora dela a resposta livre é recusada
 * pela plataforma). Uma resposta 3 h atrasada é ruim; nenhuma resposta é pior.
 */
import type { QueueDb } from './claim'
import { FRASES_DE_SEM_SALDO } from './frases-de-sem-saldo'
import type { Job, Lease } from './types'

/** Teto da espera, contado da criação do job. */
export const JANELA_DA_ESPERA_MS = 6 * 60 * 60_000

/** Marca no `last_error` do job que está esperando saldo. */
const MOTIVO_DA_ESPERA = 'waiting_credit'

/** As mensagens do erro e das causas (o SDK às vezes embrulha o erro do provedor). */
function mensagens(err: unknown): string[] {
  const saida: string[] = []
  let atual: unknown = err
  for (let i = 0; i < 4 && atual !== undefined && atual !== null; i += 1) {
    saida.push(atual instanceof Error ? atual.message : String(atual))
    atual = typeof atual === 'object' ? (atual as { cause?: unknown }).cause : undefined
  }
  return saida
}

/** De qual provedor é a falta de saldo — `null` quando o erro é outro. */
export function provedorSemSaldo(err: unknown): 'anthropic' | 'openai' | null {
  for (const texto of mensagens(err)) {
    for (const f of FRASES_DE_SEM_SALDO) if (f.padrao.test(texto)) return f.provedor
  }
  return null
}

/** O job deve esperar a recarga? Só se o erro é falta de saldo e o teto não venceu. */
export function deveEsperarSaldo(
  job: Partial<Pick<Job, 'createdAt'>>,
  error: string | null,
  agora: number = Date.now(),
): boolean {
  if (error !== 'no_credit' || !job.createdAt) return false
  return agora - Date.parse(job.createdAt) < JANELA_DA_ESPERA_MS
}

/**
 * Quanto esperar até a próxima tentativa: 2 min na primeira meia hora (quem
 * recarrega logo é respondido logo), 10 min depois (sem encher o registro de uso
 * de recusas durante horas).
 */
export function intervaloDaEspera(job: Pick<Job, 'createdAt'>, agora: number = Date.now()): number {
  const esperando = agora - Date.parse(job.createdAt)
  return esperando < 30 * 60_000 ? 2 * 60_000 : 10 * 60_000
}

/** Devolve o job à fila sem gastar tentativa, marcado como "esperando saldo". */
export async function adiarAteORecarregar(
  queue: QueueDb,
  job: Pick<Job, 'createdAt'>,
  lease: Lease,
  agora: number = Date.now(),
): Promise<void> {
  await queue.fail(lease, null, intervaloDaEspera(job, agora) / 1000, {
    waitReason: MOTIVO_DA_ESPERA,
  })
}
