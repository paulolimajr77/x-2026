// SÓ O WORKER. Único arquivo de workers/ com a chave de serviço: não há sessão, e a clínica vem
// sempre da linha do job.
import { setTimeout as sleep } from 'node:timers/promises'
import type { TurnSnapshot } from '@/lib/agent/eligibility'
import { createWahaAdapter } from '@/lib/channels/adapters/waha'
import { createChannelDb } from '@/lib/channels/db'
import { getAdapter, registerAdapter } from '@/lib/channels/registry'
import { decryptSecret } from '@/lib/crypto/aes-gcm'
import { sendGateRawSchema } from '@/lib/agent/guards/gate-context'
import type { AgentService, ClinicInfo, TurnContext, TurnDeps } from '@/lib/agent/turn/contract'
import { callModel } from '@/lib/ai/call'
import { notifyVeto } from '@/lib/ai/notify'
import { embedTexts } from '@/lib/ai/embed'
import { resolveFamily } from '@/lib/knowledge/embedding-key'
import { buildKnowledgeIndex } from '@/lib/knowledge/index'
import { readSource } from '@/lib/knowledge/read'
import { searchKnowledge } from '@/lib/knowledge/search'
import type { IndexerDeps } from '@/lib/knowledge/indexer'
import { createKnowledgeIndexDb } from '@/lib/knowledge/indexer-db'
import { downloadKnowledgeFile } from '@/lib/knowledge/storage'
import { createQueueDb } from '@/lib/queue/claim'
import { createWorkerClient } from '@/lib/supabase/channels-admin'
import type { AppSupabaseClient } from '@/lib/supabase/types'
import { loadWahaRuntime } from '@/lib/supabase/waha-admin'
import type { AgentTurnDeps } from './handlers/agent-turn-stub'
import type { SendContext, SendMessageDeps } from './handlers/send-message'

function check<T>(res: { data: T; error: unknown }): T {
  if (res.error) throw new Error('worker_db_error')
  return res.data
}

export function createWorkerDeps(): SendMessageDeps &
  AgentTurnDeps &
  TurnDeps & { catalogDb: AppSupabaseClient; knowledge: IndexerDeps } {
  const client = createWorkerClient()
  registerAdapter(createWahaAdapter({ loadRuntime: (id) => loadWahaRuntime(id, 15_000) }))
  return {
    // Só o catálogo de modelos (global, sem dado de clínica).
    catalogDb: client,
    knowledge: {
      db: createKnowledgeIndexDb(client),
      resolveFamily: (organizationId) => resolveFamily(client, organizationId, 'kb_index'),
      embed: (texts, family, organizationId) =>
        embedTexts(client, { organizationId, family, texts, purpose: 'kb_index' }),
      download: downloadKnowledgeFile,
      warn: (message, detail) => console.warn(message, detail),
    },
    db: createChannelDb(client),
    queue: createQueueDb(client),
    getAdapter,
    decrypt: (cipher, context) =>
      decryptSecret(cipher, process.env.APP_ENCRYPTION_KEY ?? '', context),
    async markRestriction(channelId, code) {
      check(await client.rpc('set_channel_restriction', { p_channel_id: channelId, p_code: code }))
    },

    async noteThrottled(organizationId, messageId) {
      return check(
        await client.rpc('note_message_throttled', {
          p_org: organizationId,
          p_message_id: messageId,
        }),
      )
    },

    sleep: (ms) => sleep(ms),
    now: () => new Date(),

    async sendContext(organizationId, messageId) {
      const data = check(
        await client.rpc('send_context', { p_org: organizationId, p_message_id: messageId }),
      )
      return data as SendContext | null
    },

    async reserve(channelId, initiated) {
      const rows = check(
        await client.rpc('reserve_send_slot', {
          p_channel_id: channelId,
          p_initiated: initiated,
        }),
      )
      const row = rows?.[0]
      if (!row) throw new Error('worker_db_error')
      return { allowed: row.allowed, waitSeconds: row.wait_seconds, reason: row.reason }
    },

    async turnSnapshot(organizationId, conversationId) {
      const data = check(
        await client.rpc('turn_snapshot', {
          p_org: organizationId,
          p_conversation_id: conversationId,
        }),
      )
      return data as TurnSnapshot | null
    },

    async recordTurnCheck(jobId, eligible, reason) {
      check(
        await client.rpc('record_turn_check', {
          p_job_id: jobId,
          p_eligible: eligible,
          p_reason: reason,
        }),
      )
    },

    async turnContext(jobId, limit) {
      const data = check(
        await client.rpc('agent_turn_context', { p_job_id: jobId, p_limit: limit }),
      )
      return data as TurnContext | null
    },

    async turnBegin(jobId, organizationId, conversationId, agentId, versionId) {
      const data = check(
        await client.rpc('agent_turn_begin', {
          p_job_id: jobId,
          p_org: organizationId,
          p_conversation_id: conversationId,
          // Sem agente publicado o traço nasce sem agente: o banco aceita ausente (default null).
          p_agent_id: agentId ?? undefined,
          p_version_id: versionId ?? undefined,
        }),
      )
      return data as 'started' | 'done'
    },

    async turnFinish(jobId, row) {
      check(
        await client.rpc('agent_turn_finish', {
          p_job_id: jobId,
          p_status: row.status,
          p_outcome_code: row.outcomeCode ?? undefined,
          p_steps: row.steps,
          p_tool_calls: row.toolCalls,
          p_sends: row.sends,
          p_cost_micros: row.costMicros ?? undefined,
          p_citations: row.citations,
        }),
      )
    },

    async queueReply(jobId, text, index, key) {
      const data = check(
        await client.rpc('agent_queue_reply', {
          p_job_id: jobId,
          p_text: text,
          p_bubble_index: index,
          p_key: key,
        }),
      )
      return data as Awaited<ReturnType<TurnDeps['queueReply']>>
    },

    async requestHandoff(jobId, reason) {
      check(await client.rpc('agent_request_handoff', { p_job_id: jobId, p_reason: reason }))
    },

    async sendGateContext(jobId) {
      const data = check(await client.rpc('agent_send_gate_context', { p_job_id: jobId }))
      return sendGateRawSchema.parse(data)
    },

    async recordGateTrace(jobId, attempt, chainVersion, entries, blockedText) {
      check(
        await client.rpc('agent_record_gate_trace', {
          p_job_id: jobId,
          p_attempt: attempt,
          p_chain_version: chainVersion,
          p_entries: entries.map((entry) => ({ ...entry })),
          p_blocked_text: blockedText ?? undefined,
        }),
      )
    },

    async pauseForReplyCap(jobId, minutes) {
      const paused = check(
        await client.rpc('agent_pause_for_reply_cap', { p_job_id: jobId, p_minutes: minutes }),
      )
      return paused === true
    },

    async noticeVeto(organizationId, veto) {
      await notifyVeto(client, organizationId, veto)
    },

    async services(jobId) {
      return check(await client.rpc('agent_services', { p_job_id: jobId })) as AgentService[]
    },
    async slotContext(jobId, serviceId, professionalIds, from, to) {
      return check(
        await client.rpc('agent_slot_context', {
          p_job_id: jobId,
          p_service_id: serviceId,
          p_professional_ids: professionalIds,
          p_from: from.toISOString(),
          p_to: to.toISOString(),
        }),
      ) as Awaited<ReturnType<TurnDeps['slotContext']>>
    },
    async groupSessions(jobId, serviceId, from, to) {
      return (check(
        await client.rpc('agent_group_sessions', {
          p_job_id: jobId,
          p_service_id: serviceId,
          p_from: from.toISOString(),
          p_to: to.toISOString(),
        }),
      ) ?? []) as Awaited<ReturnType<TurnDeps['groupSessions']>>
    },
    async setSubjectPatient(jobId, fullName, birthDate, turnFailures) {
      return check(
        await client.rpc('agent_set_subject_patient', {
          p_job_id: jobId,
          p_full_name: fullName,
          p_birth_date: birthDate,
          p_turn_failures: turnFailures,
        }),
      ) as Awaited<ReturnType<TurnDeps['setSubjectPatient']>>
    },
    async patientAppointments(jobId) {
      return check(await client.rpc('agent_patient_appointments', { p_job_id: jobId })) as Awaited<
        ReturnType<TurnDeps['patientAppointments']>
      >
    },
    async packageBalance(jobId) {
      return check(await client.rpc('agent_package_balance', { p_job_id: jobId })) as Awaited<
        ReturnType<TurnDeps['packageBalance']>
      >
    },
    async openBalance(jobId) {
      return check(await client.rpc('agent_open_balance', { p_job_id: jobId })) as Awaited<
        ReturnType<TurnDeps['openBalance']>
      >
    },
    async clinicInfo(jobId) {
      return check(await client.rpc('agent_clinic_info', { p_job_id: jobId })) as ClinicInfo
    },

    // A RPC devolve jsonb (camada → ligada), que o gerador de tipos só conhece como Json.
    guardrailLayers: async (jobId) =>
      check(await client.rpc('agent_turn_guardrails', { p_job_id: jobId })) as Record<
        string,
        boolean
      >,
    knowledgeEvidence: async (jobId, sourceIds, query) =>
      (
        check(
          await client.rpc('agent_knowledge_evidence', {
            p_job_id: jobId,
            // Nulo = todos os materiais; o tipo gerado não aceita nulo no parâmetro.
            p_source_ids: sourceIds as string[],
            p_query: query,
          }),
        ) ?? []
      ).map((row) => ({ material: row.source_name, text: row.content })),
    callModel: (request) => callModel(client, request),

    // Conhecimento no turno (2.12e): sempre a clínica da linha do job.
    turnKnowledge: {
      search: (args) =>
        searchKnowledge(client, args, { warn: (message, detail) => console.warn(message, detail) }),
      read: (args) => readSource(client, args),
      index: (organizationId, sourceIds, budgetTokens) =>
        buildKnowledgeIndex(client, organizationId, sourceIds, budgetTokens, {
          warn: (message) => console.warn(message),
        }),
    },
  }
}
