// Tipos do banco para o app. `database.types.ts` é gerado (`pnpm db:types`), nunca editado à mão.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database as Generated } from './database.types'

type Fns = Generated['public']['Functions']

/**
 * Argumentos SEM `DEFAULT` que o código manda como `null` (a função SQL trata o null): o gerador
 * tipa o argumento sem null. Cada linha cita a versão vigente da função (migration:linha).
 */
type NullableArgs = {
  ai_note_fallback: 'p_credential' // 20261212000710 (nulo quando a chave nem abriu)
  ai_settle: 'p_reservation' // 20261212000710 (nulo: chave própria ou chamada recusada)
  adjust_sale: 'p_total_cents' | 'p_quantity' // 20261208002300_pack_only.sql:501
  cancel_sale: 'p_reason' // 20261208001760_security_fixes.sql:1387
  change_appointment_status_reason: 'p_note' // 20261208002400_onda1_fixes_c.sql:406
  fail_cron: 'p_retry_at' // 20261212001440_queue_repair.sql (nulo: desliga sem novo instante)
  fail_job: 'p_error' | 'p_retry_in' // 20261212001440_queue_repair.sql (erro nulo = adiamento; prazo nulo = recuo)
  fire_cron: 'p_next_run_at' // 20261212001440_queue_repair.sql (nulo = disparo único)
  schedule_cron: 'p_contact_id' | 'p_interval_ms' | 'p_cron_expr' // 20261212001440 (conforme o tipo)
  ingest_inbound_message:
    'p_display_name' | 'p_media_meta' | 'p_media_url' | 'p_media_mime' | 'p_media_filename' // 20261212000100_channels_core.sql (nome e anexo são opcionais; a função trata o nulo)
  message_media_stored: 'p_filename' // 20261212001530_media_inbound.sql (arquivo sem nome)
  knowledge_match: 'p_source_ids' | 'p_model' // 20261212001400_knowledge.sql (fontes nulas = todos os materiais; modelo nulo = qualquer)
  knowledge_record_search: 'p_agent' | 'p_job' | 'p_source_ids' | 'p_top_score' // 20261212001400_knowledge.sql (telemetria; busca sem agente, sem job ou sem nenhum trecho)
  log_auth_event: 'p_email' // 20261202000800_my_profile.sql:490
  log_patient_contact: 'p_outcome' // 20261208000400_return_queue.sql:252
  mark_entry_paid: 'p_method' // 20261202001100_finance.sql:392
  mark_outbound_result: 'p_external_id' | 'p_error_code' // 20261212000100_channels_core.sql (nulo = não muda / sem erro)
  mark_outbound_result_by_external: 'p_error_code' // 20261212000100_channels_core.sql
  patient_list: 'p_query' // 20261208002200_patient_list_badges.sql:221
  platform_set_ai_allowance: 'p_cents' // 20261208000200_ai_allowance_usd.sql:32
  platform_save_ai_credential: 'p_ciphertext' | 'p_last4' | 'p_base_url' // 20261212000570 (nulo mantém a chave; endereço só no próprio)
  platform_set_ai_price:
    // 20261212000710 (sem cache ou sem faixa de contexto longo)
    'p_cached' | 'p_long_threshold' | 'p_long_input' | 'p_long_output' | 'p_long_cached'
  platform_set_ai_choice: 'p_point' | 'p_credential' // 20261212000570 (point nulo = padrão; credential nulo remove)
  platform_set_email_settings: 'p_api_key_ciphertext' | 'p_api_key_last4' // 20261202000550_platform_email.sql:77-78
  platform_set_module: 'p_allowance_cents' // 20261201000500_platform_admin.sql:264
  platform_save_waha_server: 'p_ciphertext' // 20261212000500_whatsapp_waha.sql (nulo mantém a chave)
  record_channel_event: 'p_external_id' | 'p_error_code' // 20261212000100_channels_core.sql
  record_turn_check: 'p_reason' // 20261212000700_jobs.sql (nulo quando elegível)
  reschedule_appointment:
    | 'p_new_professional'
    | 'p_new_room'
    | 'p_requested_by'
    | 'p_waiver_note'
    | 'p_expected_updated_at' // 20261208003320_late_cancel.sql (nulo = não muda; sem pergunta fora da janela)
  save_ai_credential: 'p_id' | 'p_ciphertext' | 'p_last4' | 'p_base_url' // 20261212000570 (id nulo = nova)
  save_role: 'p_role_id' // 20261202001650_role_audience.sql:211
  set_conversation_subject: 'p_patient_id' // 20261212000900_contact_identity.sql (nulo limpa)
  save_service: 'p_expected_updated_at' // 20261208002400_onda1_fixes_c.sql:76 (tem DEFAULT; serviço novo manda null)
  set_ai_default_model: 'p_credential' // 20261212000570 (nulo remove)
  set_appointment_status: 'p_reason_id' | 'p_note' | 'p_requested_by' | 'p_waiver_note' // 20261208003320_late_cancel.sql (os dois últimos têm DEFAULT; a tela manda null fora de Desmarcado)
  set_booking_payment: 'p_percent' // 20261208003330_payment_required.sql (só vale no modo Sinal; nos outros vai null)
  set_my_membership_prefs: 'p_agenda_color' | 'p_agenda_default_view' // 20261202000800_my_profile.sql:264
  set_patient_next_contact: 'p_day' // 20261208000400_return_queue.sql:205
  team_add_invited: 'p_job_title' | 'p_message' // 20261202001150_team_admin_only.sql:123
  team_set_professional_info: 'p_council' | 'p_council_number' | 'p_specialty' | 'p_agenda_color' // 20261202001150_team_admin_only.sql:291-292
  team_update_member: 'p_job_title' // 20261202001150_team_admin_only.sql:334
}

type WithNullable<F extends { Args: object }, K extends PropertyKey> = Omit<F, 'Args'> & {
  Args: Omit<F['Args'], K> & { [P in K & keyof F['Args']]: F['Args'][P] | null }
}

export type Database = Omit<Generated, 'public'> & {
  public: Omit<Generated['public'], 'Functions'> & {
    Functions: {
      [N in keyof Fns]: N extends keyof NullableArgs
        ? WithNullable<Fns[N], NullableArgs[N]>
        : Fns[N]
    }
  }
}

export type AppSupabaseClient = SupabaseClient<Database>
