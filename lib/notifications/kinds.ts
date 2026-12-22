// Tipos de aviso e o som de cada um (porte de lib/notifications/kinds.ts do Deskcomm). Aqui só os
// que a clínica tem: lead, menção e ligação ficam com as tarefas deles (3.11, 2.4o).
export const NOTIFY_KINDS = {
  message_inbound: { sound: 'message', tagPrefix: 'msg' },
  conversation_assigned: { sound: 'attention', tagPrefix: 'assigned' },
  handoff: { sound: 'attention', tagPrefix: 'handoff' },
} as const

export type NotifyKind = keyof typeof NOTIFY_KINDS
