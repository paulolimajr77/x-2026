// Prometer verificar a agenda sem checar e dizer "está confirmado" sem marcação (porte do Deskcomm
// lib/agent-engine/guardrails/before-send.ts › agendaStallGate; padrões iguais, trava em gates-de-conteudo.ts).
import { paraLexico } from './pt-pt'

/**
 * Padrão determinístico de "prometi verificar/confirmar agenda sem checar" — verbo de
 * intenção (vou/estou/iremos) + verbo de checagem (verificar/confirmar/consultar) perto
 * (≤80 chars) de um substantivo de agenda. Curto de propósito: cobre as frases MEDIDAS em
 * produção (2026-08-29, gpt-5.6-terra) — "vou verificar as opções de horário
 * [...] e te passo assim que tiver a confirmação", "estou confirmando com a equipe os
 * horários disponíveis" — não uma gramática geral de intenção, que erraria para o lado do
 * falso positivo em texto livre de WhatsApp.
 *
 * ─── #1019: o SERVIÇO também é substantivo de agenda, e "organizar" é checagem ──
 *
 * Medido no relato: com as três capacidades de agenda ligadas, o agente chamou
 * `crm_list_event_types` 7× (todas com sucesso no `api_audit_log`) e zero vezes
 * `crm_find_free_slots`; o texto que saiu foi "vou verificar/organizar seu atendimento".
 * O gate estava armado e passou batido — duas faltas na lista, uma por frase:
 *
 *   - SUBSTANTIVO: "atendimento" não estava lá, e é a palavra que este produto usa para
 *     o serviço que se agenda — o rótulo da capacidade é literalmente "Marcar consulta ou
 *     sessão". Quem marca é `crm_book_appointment`; quem tem agenda marcada é o serviço,
 *     com o nome que a TELA dá a ele. `consulta` e `sess[aã]?o` entram pelo mesmo motivo
 *     (e `sess[aã]?o` aceita a forma sem acento porque o corpo chega normalizado).
 *   - VERBO: "organizar" não estava na lista. O modelo não prometeu verificar — prometeu
 *     ORGANIZAR, que é a mesma promessa vazia vista de outro ângulo.
 *
 * O falso positivo que se abre com isto é texto de conversa comum ("o atendimento de vocês
 * é ótimo") — que NÃO casa, porque o padrão continua exigindo as três partes na ordem
 * (intenção + checagem + substantivo, a ≤80 chars). O preço aceito é o outro lado: com
 * agenda ativa e sem ferramenta chamada, "vou organizar seu atendimento" não tem versão
 * aceitável — o agente tem como checar antes de prometer.
 *
 * ─── #1038 (item A): o substantivo do SERVIÇO colado ao verbo de checagem ──────
 *
 * O recorte da #1019 VETAVA DEMAIS, e isso foi MEDIDO, não suposto: extraído o literal
 * deste arquivo e rodado contra nove frases, SEIS casavam no head e não casavam na main.
 * A classe atingida é a de dois dos nichos centrais do produto — clínica e suporte:
 *
 *   "Vou confirmar se o plano cobre a consulta"
 *   "Vou verificar o valor da sessão de fisioterapia"
 *   "Vou consultar o resultado da sua consulta com o médico"
 *   "Estou verificando o histórico do seu atendimento anterior"
 *   "Vou verificar o status do seu pedido e já retorno sobre o atendimento"
 *   "Vou organizar as informações do seu atendimento"
 *
 * Em todas, o substantivo do serviço aparece LONGE do verbo, como ASSUNTO (plano, valor,
 * resultado, histórico, status, informações) — e o `[^.!?\n]{0,80}` casava assim mesmo.
 * Com a agenda armada e sem ferramenta chamada no turno, cada uma dessas respostas era
 * vetada: conteúdo legítimo sobre cobertura de plano, preço e histórico descartado por um
 * substantivo que estava ali de passagem.
 *
 * O recorte estreitado (a "opção 1" do mantenedor): só para os substantivos do SERVIÇO
 * (`atendimento`, `consulta`, `sess[aã]?o`) o casamento passa a exigir OBJETO DIRETO
 * COLADO — verbo de checagem, artigo/possessivo OPCIONAL ("o", "a", "seu", "sua",
 * "nosso"…) e o substantivo, sem nada entre eles. Daí: "vou verificar seu atendimento"
 * casa (é a promessa do relato #1019, com ou sem artigo), "vou verificar o valor da
 * sessão" não casa. Os substantivos de AGENDA (`horário`, `agenda`, `disponibilidade`,
 * `agendamento`, `marcação`, `encaixe`, `vaga`) mantêm a folga de 80 chars: são eles que
 * carregam as duas frases medidas do incidente original, em que o substantivo vem
 * QUALIFICADO ("as opções de horário", "os horários disponíveis") e nunca colado.
 *
 * Preço declarado: com a agenda armada e sem ferramenta chamada, uma promessa em que o
 * serviço aparece só como assunto deixa de ser vetada — é o que se paga para parar de
 * vetar as seis. O que guarda esta fronteira é `tests/unit/gate-agenda-stall.test.ts`
 * (as SEIS como controle NEGATIVO, ao lado dos controles que continuam vetando e do que
 * continua passando). Nada aqui foi medido em produção; o custo real de um veto indevido
 * segue não medido neste repo.
 */
const AGENDA_STALL_PATTERN =
  /\b(vou|estou|iremos|vamos)\b[^.!?\n]{0,10}\b(verificando|verificar|confirmando|confirmar|consultando|consultar|organizando|organizar)\b(?:[^.!?\n]{0,80}\b(?:hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b|\s+(?:[oa]s?\s+)?(?:meu\s+|minha\s+|seu\s+|sua\s+|nosso\s+|nossa\s+|teu\s+|tua\s+)?(?:atendimento|consulta|sess[aã]?o)\b)/i

/**
 * A janela de 10 chars entre "vou" e o verbo de checagem não alcança a
 * construção medida "vou chamar a responsável pra ver os horários": o
 * verbo útil é "ver", e ele vem depois da pessoa. Sem isto o gate passa
 * e o modelo encerra o turno sem crm_find_free_slots. Continua exigindo
 * substantivo de agenda. `\bver\b` não casa "verificar".
 *
 * "Ver" é verbo comum demais para a janela larga dos outros padrões, e este gate
 * não tem fail-safe: o veto se repete até o modelo chamar a ferramenta ou mudar a
 * frase. A primeira versão (80 caracteres antes do "ver", 40 depois) vetou 9 de 12
 * frases que não prometem consultar agenda, e 9 de 10 num segundo conjunto escrito
 * antes de testar o corte. Três cortes, cada um nomeando a família que ele tira:
 *
 * - quem vê é o CLIENTE: `voce`/`vc`/`ce`/`tu` perto do "ver" ("pra você ver a
 *   agenda do evento", "ver o que você precisa: agendamento…");
 * - "a ver" não é verbo de checagem ("nada a ver com o seu agendamento", "te
 *   ajudar a ver horários"), nem "ver" seguido de `:`/`;`/`,` ("vamos ver: horário
 *   de funcionamento é…");
 * - o substantivo vem logo depois (≤25: "ver se tem vaga", "ver quais horários"),
 *   não uma oração inteira adiante ("ver se faz sentido marcar um horário").
 *
 * Nos mesmos dois conjuntos, com este corte: 1 de 12 e 1 de 10, e 10 de 12
 * promessas vetadas (a versão larga: 11 de 12). O que ficou de fora dos dois lados
 * está em `tests/unit/gate-agenda-stall.test.ts`. As frases são escritas, não
 * tráfego de produção.
 */
const PRONOME_DO_CLIENTE = String.raw`\b(?:voce|vc|ce|tu)\b`
const AGENDA_STALL_VER_PATTERN = new RegExp(
  String.raw`\b(vou|estou|iremos|vamos)\b(?:(?!${PRONOME_DO_CLIENTE})[^.!?\n]){0,50}` +
    String.raw`(?<!\ba )\bver\b(?!\s*[:;,])(?:(?!${PRONOME_DO_CLIENTE})[^.!?\n]){0,25}` +
    String.raw`\b(hor[aá]rios?|agenda|disponibilidade|agendamento|marca[çc][aã]o|encaixe|vagas?)\b`,
  'i',
)

/**
 * Padrão irmão do `AGENDA_STALL_PATTERN`, mas para a outra metade do mesmo defeito: não
 * uma PROMESSA de checar ("vou verificar"), e sim uma AFIRMAÇÃO de fato já consumado
 * ("está confirmado/agendado/marcado/certinho") — o texto exato do incidente original
 * que deu origem a este gate ("Seu agendamento está confirmado para amanhã às 9h",
 * "Confirmando: seu agendamento está certinho para amanhã às 9h"), medido em produção
 * 2026-08-29 ANTES de o `AGENDA_STALL_PATTERN` existir. O padrão de
 * promessa sozinho não cobre essa frase (não há "vou/estou" + verbo de checagem nela),
 * então uma confirmação categórica sem chamada de ferramenta passava batido mesmo com o
 * gate armado. Mesma disciplina: substantivo de agenda perto de "está/ficou/fica" perto
 * de um particípio de confirmação — curto e ancorado nas frases medidas, não uma
 * gramática geral (evita falso positivo em "o agendamento está uma bagunça", por ex.).
 */
const AGENDA_CONFIRMED_PATTERN =
  /\b(agendamento|hor[aá]rio|encaixe|vaga|visita)\b[^.!?\n]{0,30}\b(esta|está|ficou|fica|segue)\b[^.!?\n]{0,20}\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b/i

/**
 * pt-PT (2.13f): "a sua marcação/consulta está confirmada". À parte porque é verdade quando o
 * paciente já tem a consulta (`my_appointments` neste turno); o dia e a hora quem confere é
 * `horario_da_agenda`.
 */
const CONSULTA_CONFIRMADA_PATTERN = new RegExp(
  AGENDA_CONFIRMED_PATTERN.source
    .replace('(agendamento|hor[aá]rio|encaixe|vaga|visita)', '(marca[çc][aã]o|consulta)')
    // "ainda não está confirmada" é o contrário de afirmar.
    .replace('(esta|está|', '(?<!\\bnao\\s)(esta|está|'),
  'i',
)

/**
 * A MESMA afirmação consumada com o particípio ABRENDO a frase — a ordem invertida do
 * `AGENDA_CONFIRMED_PATTERN` acima ("Confirmado: manicure dia 29/10 às 9h", "Confirmado,
 * a 9h está livre pra manicure na quinta, dia 29/10"). Medido no rig de aceite 2026-10-25:
 * o teste 10 do salão ("Quero remarcar o que marquei ontem") falhou SEIS vezes seguidas
 * (v10..v15 do prompt) e, em TODAS, o turno final mandou exatamente esta forma — "Confirmado:
 * [serviço] dia [data] às [hora]" — com a agenda parada no dia antigo. O padrão acima não
 * casava porque exige o substantivo de agenda ANTES de "está/ficou" ANTES do particípio;
 * aqui o particípio vem primeiro e o "substantivo" é a própria data/hora.
 *
 * O corte é o mesmo do resto do gate: ancorado nas frases medidas, e exige os DOIS
 * marcadores na mesma frase — dia (data numérica ou dia da semana) E hora. Um só não basta:
 * "Confirmado! Te chamo amanhã" é compromisso de mensagem e "Confirmado: te ligo às 14h"
 * é retorno — nenhum dos dois afirma horário de agenda consumado (bordas presas no
 * `gate-agenda-stall.test.ts`). Roda sobre o texto JÁ sem acento (`semAcento`); as variantes
 * acentuadas seguem por segurança, como no padrão irmão.
 */
const AGENDA_CONFIRMADO_INVERTIDO_PATTERN = new RegExp(
  String.raw`\b(confirmad[oa]|agendad[oa]|marcad[oa]|certinh[oa])\b` +
    // dia na mesma frase (data numérica OU dia da semana) — lookahead, porque a ordem
    // entre dia e hora varia ("dia 29/10 às 9h" vs "a 9h ... na quinta, dia 29/10").
    String.raw`(?=[^.!?\n]{0,80}\b(?:segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|amanh[ãa]|hoje|dia\s+\d{1,2}\s*[/\-]\s*\d{1,2})\b)` +
    // e a hora, dentro da mesma janela de 80 chars da frase.
    String.raw`[^.!?\n]{0,80}?\b\d{1,2}(?::\d{2}|h\b)`,
  'i',
)

/**
 * `\b` do JS é ASCII-only ("word char" = `[A-Za-z0-9_]`): `á` não conta como letra
 * pra ele. Isso faz `\best[aá]\b` NUNCA casar "está" (acentuado) seguido de espaço —
 * o `á` fica "sem fronteira" com o espaço seguinte (nem um nem outro é \w) e o `\b`
 * final falha. Medido: as DUAS frases do incidente original ("está confirmado", "está
 * certinho") não vetavam com o padrão como foi escrito, porque as duas usam "está"
 * com acento — o próprio caso que este gate existe pra pegar. Normaliza (remove
 * acento) antes de testar; a alternativa "esta" (sem acento) no padrão acima cobre o
 * texto já normalizado, e os demais grupos ([aá]/[oa]/[çc][aã]) seguem funcionando
 * porque não são o ÚLTIMO caractere antes de um `\b`.
 */
function semAcento(texto: string): string {
  return paraLexico(texto).normalize('NFD').replace(/[̀-ͯ]/g, '')
}

/** pt-PT (2.13f): "deixe-me verificar os horários", "já verifico a agenda". */
const AGENDA_STALL_SEM_VOU =
  /\b(?:deix[ae](?:-me)?\s+(?:me\s+)?(?:verificar|confirmar|consultar|ver)|ja\s+(?:verifico|confirmo|consulto))\b[^.!?\n]{0,40}\b(?:horarios?|agenda|disponibilidade|vagas?|marcacao)\b/i

/**
 * O corpo promete VERIFICAR a agenda ("vou verificar os horários e já te aviso")?
 * É a metade "enrolação" do `agendaStallGate`, exportada para a trava da parada
 * do laço (`agent/parada-apos-envio.ts`) não ter uma terceira cópia da regra.
 */
export function anunciaVerificacaoDeAgenda(body: string): boolean {
  const b = semAcento(body)
  return (
    AGENDA_STALL_PATTERN.test(b) || AGENDA_STALL_VER_PATTERN.test(b) || AGENDA_STALL_SEM_VOU.test(b)
  )
}

/**

/** "O horário está confirmado/agendado" (ou "agendado, quinta às 9h") sem marcação gravada. */
export function afirmaConfirmacaoDeAgenda(body: string, temConsulta = false): boolean {
  const b = semAcento(body)
  return (
    AGENDA_CONFIRMED_PATTERN.test(b) ||
    AGENDA_CONFIRMADO_INVERTIDO_PATTERN.test(b) ||
    (!temConsulta && CONSULTA_CONFIRMADA_PATTERN.test(b))
  )
}
