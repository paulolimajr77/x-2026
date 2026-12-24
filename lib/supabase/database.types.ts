export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  public: {
    Tables: {
      agenda_blocks: {
        Row: {
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          organization_id: string
          professional_user_id: string
          reason: string | null
          series_id: string | null
          starts_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          organization_id: string
          professional_user_id: string
          reason?: string | null
          series_id?: string | null
          starts_at: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          organization_id?: string
          professional_user_id?: string
          reason?: string | null
          series_id?: string | null
          starts_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'agenda_blocks_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_agent_version_channels: {
        Row: {
          agent_version_id: string
          channel_id: string
          created_at: string
          id: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          agent_version_id: string
          channel_id: string
          created_at?: string
          id?: string
          organization_id: string
        }
        Update: {
          agent_version_id?: string
          channel_id?: string
          created_at?: string
          id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'ai_agent_version_channels_channel_id_organization_id_fkey'
            columns: ['channel_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'channels'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'ai_agent_version_channels_organization_id_agent_version_id_fkey'
            columns: ['organization_id', 'agent_version_id']
            isOneToOne: false
            referencedRelation: 'ai_agent_versions'
            referencedColumns: ['organization_id', 'id']
          },
          {
            foreignKeyName: 'ai_agent_version_channels_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_agent_versions: {
        Row: {
          agent_id: string
          audio_transcription_enabled: boolean
          auto_return_enabled: boolean
          charge_on_booking: boolean
          charge_on_booking_at: string | null
          charge_on_booking_by: string | null
          cost_budget_micros: number
          created_at: string
          created_by: string | null
          credential_id: string | null
          display_name: string
          greeting: string | null
          handoff_keywords: string[]
          handoff_legal_enabled: boolean
          handoff_notice: string | null
          handoff_sentiment_enabled: boolean
          handoff_tool_enabled: boolean
          history_message_window: number
          history_token_window: number
          id: string
          ignored_phone_phrases: string[]
          image_vision_enabled: boolean
          inbound_debounce_ms: number | null
          knowledge_mode: string
          knowledge_required: boolean
          knowledge_scope: string
          knowledge_source_ids: string[]
          knowledge_threshold: number
          max_actions: number
          max_reply_chars: number
          max_steps: number
          model: string | null
          note: string | null
          organization_id: string
          phone_commands_enabled: boolean
          provider: string | null
          published_at: string | null
          published_by: string | null
          register_dependent: boolean
          register_dependent_at: string | null
          register_dependent_by: string | null
          reply_cap_count: number
          reply_cap_minutes: number
          reply_cap_pause_minutes: number
          reply_min_interval_ms: number | null
          reply_rest_ms: number
          resume_after_return: boolean
          send_intake_form: boolean
          send_intake_form_when: string
          send_payment_details: boolean
          send_payment_details_when: string
          split_max_chars: number
          split_max_messages: number
          split_messages: boolean
          status: string
          superseded_at: string | null
          system_prompt: string
          team_pause_minutes: number
          token_budget: number
          tool_ids: string[]
          trigger_config: NonNullable<Json>
          typing_indicator: boolean
          updated_at: string
          version_number: number
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          audio_transcription_enabled?: boolean
          auto_return_enabled?: boolean
          charge_on_booking?: boolean
          charge_on_booking_at?: string | null
          charge_on_booking_by?: string | null
          cost_budget_micros?: number
          created_at?: string
          created_by?: string | null
          credential_id?: string | null
          display_name: string
          greeting?: string | null
          handoff_keywords?: string[]
          handoff_legal_enabled?: boolean
          handoff_notice?: string | null
          handoff_sentiment_enabled?: boolean
          handoff_tool_enabled?: boolean
          history_message_window?: number
          history_token_window?: number
          id?: string
          ignored_phone_phrases?: string[]
          image_vision_enabled?: boolean
          inbound_debounce_ms?: number | null
          knowledge_mode?: string
          knowledge_required?: boolean
          knowledge_scope?: string
          knowledge_source_ids?: string[]
          knowledge_threshold?: number
          max_actions?: number
          max_reply_chars?: number
          max_steps?: number
          model?: string | null
          note?: string | null
          organization_id: string
          phone_commands_enabled?: boolean
          provider?: string | null
          published_at?: string | null
          published_by?: string | null
          register_dependent?: boolean
          register_dependent_at?: string | null
          register_dependent_by?: string | null
          reply_cap_count?: number
          reply_cap_minutes?: number
          reply_cap_pause_minutes?: number
          reply_min_interval_ms?: number | null
          reply_rest_ms?: number
          resume_after_return?: boolean
          send_intake_form?: boolean
          send_intake_form_when?: string
          send_payment_details?: boolean
          send_payment_details_when?: string
          split_max_chars?: number
          split_max_messages?: number
          split_messages?: boolean
          status?: string
          superseded_at?: string | null
          system_prompt: string
          team_pause_minutes?: number
          token_budget?: number
          tool_ids?: string[]
          trigger_config?: NonNullable<Json>
          typing_indicator?: boolean
          updated_at?: string
          version_number: number
        }
        Update: {
          agent_id?: string
          audio_transcription_enabled?: boolean
          auto_return_enabled?: boolean
          charge_on_booking?: boolean
          charge_on_booking_at?: string | null
          charge_on_booking_by?: string | null
          cost_budget_micros?: number
          created_at?: string
          created_by?: string | null
          credential_id?: string | null
          display_name?: string
          greeting?: string | null
          handoff_keywords?: string[]
          handoff_legal_enabled?: boolean
          handoff_notice?: string | null
          handoff_sentiment_enabled?: boolean
          handoff_tool_enabled?: boolean
          history_message_window?: number
          history_token_window?: number
          id?: string
          ignored_phone_phrases?: string[]
          image_vision_enabled?: boolean
          inbound_debounce_ms?: number | null
          knowledge_mode?: string
          knowledge_required?: boolean
          knowledge_scope?: string
          knowledge_source_ids?: string[]
          knowledge_threshold?: number
          max_actions?: number
          max_reply_chars?: number
          max_steps?: number
          model?: string | null
          note?: string | null
          organization_id?: string
          phone_commands_enabled?: boolean
          provider?: string | null
          published_at?: string | null
          published_by?: string | null
          register_dependent?: boolean
          register_dependent_at?: string | null
          register_dependent_by?: string | null
          reply_cap_count?: number
          reply_cap_minutes?: number
          reply_cap_pause_minutes?: number
          reply_min_interval_ms?: number | null
          reply_rest_ms?: number
          resume_after_return?: boolean
          send_intake_form?: boolean
          send_intake_form_when?: string
          send_payment_details?: boolean
          send_payment_details_when?: string
          split_max_chars?: number
          split_max_messages?: number
          split_messages?: boolean
          status?: string
          superseded_at?: string | null
          system_prompt?: string
          team_pause_minutes?: number
          token_budget?: number
          tool_ids?: string[]
          trigger_config?: NonNullable<Json>
          typing_indicator?: boolean
          updated_at?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: 'ai_agent_versions_agent_id_organization_id_fkey'
            columns: ['agent_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'ai_agents'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'ai_agent_versions_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_agents: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          id: string
          name: string
          operation_mode: string
          organization_id: string
          paused_at: string | null
          priority: number
          published_version_id: string | null
          purpose: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          operation_mode?: string
          organization_id: string
          paused_at?: string | null
          priority?: number
          published_version_id?: string | null
          purpose?: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          operation_mode?: string
          organization_id?: string
          paused_at?: string | null
          priority?: number
          published_version_id?: string | null
          purpose?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'ai_agents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'ai_agents_published_version_fkey'
            columns: ['published_version_id', 'organization_id', 'id']
            isOneToOne: false
            referencedRelation: 'ai_agent_versions'
            referencedColumns: ['id', 'organization_id', 'agent_id']
          },
        ]
      }
      ai_credentials: {
        Row: {
          base_url: string | null
          created_at: string
          enabled: boolean
          id: string
          key_last4: string
          key_updated_at: string | null
          label: string
          models_available: string[] | null
          organization_id: string
          provider: string
          terms_ack_at: string
          terms_ack_by: string | null
          updated_at: string
          validated_at: string | null
          validation_error: string | null
        }
        ComputedFields: never
        Insert: {
          base_url?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          key_last4: string
          key_updated_at?: string | null
          label: string
          models_available?: string[] | null
          organization_id: string
          provider: string
          terms_ack_at: string
          terms_ack_by?: string | null
          updated_at?: string
          validated_at?: string | null
          validation_error?: string | null
        }
        Update: {
          base_url?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          key_last4?: string
          key_updated_at?: string | null
          label?: string
          models_available?: string[] | null
          organization_id?: string
          provider?: string
          terms_ack_at?: string
          terms_ack_by?: string | null
          updated_at?: string
          validated_at?: string | null
          validation_error?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'ai_credentials_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_org_model_default: {
        Row: {
          credential_id: string
          model: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          credential_id: string
          model: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          credential_id?: string
          model?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'ai_org_model_default_credential_id_organization_id_fkey'
            columns: ['credential_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'ai_credentials'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'ai_org_model_default_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: true
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_point_models: {
        Row: {
          credential_id: string
          id: string
          model: string
          organization_id: string
          point: string
          provider: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          credential_id: string
          id?: string
          model: string
          organization_id: string
          point: string
          provider: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          credential_id?: string
          id?: string
          model?: string
          organization_id?: string
          point?: string
          provider?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'ai_point_models_credential_id_organization_id_fkey'
            columns: ['credential_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'ai_credentials'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'ai_point_models_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      ai_usage: {
        Row: {
          agent_id: string | null
          cached_tokens: number
          conversation_id: string | null
          cost_micros: number | null
          error_code: string | null
          fallback_from: string | null
          fallback_reason: string | null
          id: string
          input_tokens: number
          latency_ms: number | null
          model: string | null
          module_key: string
          occurred_at: string
          organization_id: string
          output_tokens: number
          point: string
          provider: string | null
          purpose: string
          source: string
          status: string
          turn_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id?: string | null
          cached_tokens?: number
          conversation_id?: string | null
          cost_micros?: number | null
          error_code?: string | null
          fallback_from?: string | null
          fallback_reason?: string | null
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model?: string | null
          module_key: string
          occurred_at?: string
          organization_id: string
          output_tokens?: number
          point: string
          provider?: string | null
          purpose: string
          source: string
          status: string
          turn_id?: string | null
        }
        Update: {
          agent_id?: string | null
          cached_tokens?: number
          conversation_id?: string | null
          cost_micros?: number | null
          error_code?: string | null
          fallback_from?: string | null
          fallback_reason?: string | null
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model?: string | null
          module_key?: string
          occurred_at?: string
          organization_id?: string
          output_tokens?: number
          point?: string
          provider?: string | null
          purpose?: string
          source?: string
          status?: string
          turn_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'ai_usage_conversation_id_organization_id_fkey'
            columns: ['conversation_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'conversations'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'ai_usage_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      appointment_status_reasons: {
        Row: {
          active: boolean
          applies_cancelled: boolean
          applies_no_show: boolean
          created_at: string
          id: string
          label: string
          organization_id: string
          sort: number
          system_key: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          applies_cancelled?: boolean
          applies_no_show?: boolean
          created_at?: string
          id?: string
          label: string
          organization_id: string
          sort?: number
          system_key?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          applies_cancelled?: boolean
          applies_no_show?: boolean
          created_at?: string
          id?: string
          label?: string
          organization_id?: string
          sort?: number
          system_key?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'appointment_status_reasons_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      appointments: {
        Row: {
          booked_without_payment_by: string | null
          booked_without_payment_note: string | null
          cancel_requested_by: string | null
          charge_kind: string
          client_request_id: string | null
          created_at: string
          created_by: string | null
          duration_min: number
          ends_at: string
          id: string
          late_cancel: boolean
          late_cancel_waived_by: string | null
          late_cancel_waiver_note: string | null
          notes: string | null
          organization_id: string
          patient_id: string
          payment_hold_until: string | null
          price_cents: number | null
          price_changed_at: string | null
          price_changed_by: string | null
          price_note: string | null
          professional_user_id: string
          room_id: string | null
          sale_id: string | null
          sales_owner_user_id: string | null
          service_id: string
          starts_at: string
          status: string
          status_changed_at: string | null
          status_changed_by: string | null
          status_changed_origin: string | null
          status_reason: string | null
          status_reason_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          booked_without_payment_by?: string | null
          booked_without_payment_note?: string | null
          cancel_requested_by?: string | null
          charge_kind: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          duration_min: number
          ends_at: string
          id?: string
          late_cancel?: boolean
          late_cancel_waived_by?: string | null
          late_cancel_waiver_note?: string | null
          notes?: string | null
          organization_id: string
          patient_id: string
          payment_hold_until?: string | null
          price_cents?: number | null
          price_changed_at?: string | null
          price_changed_by?: string | null
          price_note?: string | null
          professional_user_id: string
          room_id?: string | null
          sale_id?: string | null
          sales_owner_user_id?: string | null
          service_id: string
          starts_at: string
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_changed_origin?: string | null
          status_reason?: string | null
          status_reason_id?: string | null
          updated_at?: string
        }
        Update: {
          booked_without_payment_by?: string | null
          booked_without_payment_note?: string | null
          cancel_requested_by?: string | null
          charge_kind?: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          duration_min?: number
          ends_at?: string
          id?: string
          late_cancel?: boolean
          late_cancel_waived_by?: string | null
          late_cancel_waiver_note?: string | null
          notes?: string | null
          organization_id?: string
          patient_id?: string
          payment_hold_until?: string | null
          price_cents?: number | null
          price_changed_at?: string | null
          price_changed_by?: string | null
          price_note?: string | null
          professional_user_id?: string
          room_id?: string | null
          sale_id?: string | null
          sales_owner_user_id?: string | null
          service_id?: string
          starts_at?: string
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_changed_origin?: string | null
          status_reason?: string | null
          status_reason_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'appointments_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'appointments_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'appointments_room_id_organization_id_fkey'
            columns: ['room_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'rooms'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'appointments_sale_fkey'
            columns: ['sale_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'sales'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'appointments_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'appointments_status_reason_fk'
            columns: ['status_reason_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'appointment_status_reasons'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      business_hours: {
        Row: {
          closes_at: string | null
          is_open: boolean
          opens_at: string | null
          organization_id: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          closes_at?: string | null
          is_open?: boolean
          opens_at?: string | null
          organization_id: string
          weekday: number
        }
        Update: {
          closes_at?: string | null
          is_open?: boolean
          opens_at?: string | null
          organization_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: 'business_hours_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      channel_events: {
        Row: {
          channel_id: string
          error_code: string | null
          event_type: string
          external_id: string | null
          id: string
          organization_id: string
          outcome: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          channel_id: string
          error_code?: string | null
          event_type: string
          external_id?: string | null
          id?: string
          organization_id: string
          outcome: string
          received_at?: string
        }
        Update: {
          channel_id?: string
          error_code?: string | null
          event_type?: string
          external_id?: string | null
          id?: string
          organization_id?: string
          outcome?: string
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'channel_events_channel_id_organization_id_fkey'
            columns: ['channel_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'channels'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'channel_events_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      channel_pauses: {
        Row: {
          cancelled_at: string | null
          created_at: string
          created_by: string | null
          ends_at: string
          id: string
          organization_id: string
          starts_at: string
        }
        ComputedFields: never
        Insert: {
          cancelled_at?: string | null
          created_at?: string
          created_by?: string | null
          ends_at: string
          id?: string
          organization_id: string
          starts_at: string
        }
        Update: {
          cancelled_at?: string | null
          created_at?: string
          created_by?: string | null
          ends_at?: string
          id?: string
          organization_id?: string
          starts_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'channel_pauses_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      channel_responsibles: {
        Row: {
          channel_id: string
          created_at: string
          organization_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          channel_id: string
          created_at?: string
          organization_id: string
          user_id: string
        }
        Update: {
          channel_id?: string
          created_at?: string
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'channel_responsibles_channel_id_organization_id_fkey'
            columns: ['channel_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'channels'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'channel_responsibles_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      channels: {
        Row: {
          ai_test_mode: boolean
          config: NonNullable<Json>
          created_at: string
          created_by: string | null
          disabled_at: string | null
          external_id: string | null
          health_checked_at: string | null
          health_hold_reason: string | null
          health_hold_until: string | null
          health_reset_at: string | null
          health_restarts: number
          id: string
          kind: string
          last_status_at: string | null
          name: string
          organization_id: string
          paused_at: string | null
          phone_e164: string | null
          restarted_at: string | null
          restricted_at: string | null
          restricted_code: string | null
          starting_since: string | null
          status: string
          updated_at: string
          webhook_token_hash: string
        }
        ComputedFields: never
        Insert: {
          ai_test_mode?: boolean
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          disabled_at?: string | null
          external_id?: string | null
          health_checked_at?: string | null
          health_hold_reason?: string | null
          health_hold_until?: string | null
          health_reset_at?: string | null
          health_restarts?: number
          id?: string
          kind: string
          last_status_at?: string | null
          name: string
          organization_id: string
          paused_at?: string | null
          phone_e164?: string | null
          restarted_at?: string | null
          restricted_at?: string | null
          restricted_code?: string | null
          starting_since?: string | null
          status?: string
          updated_at?: string
          webhook_token_hash: string
        }
        Update: {
          ai_test_mode?: boolean
          config?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          disabled_at?: string | null
          external_id?: string | null
          health_checked_at?: string | null
          health_hold_reason?: string | null
          health_hold_until?: string | null
          health_reset_at?: string | null
          health_restarts?: number
          id?: string
          kind?: string
          last_status_at?: string | null
          name?: string
          organization_id?: string
          paused_at?: string | null
          phone_e164?: string | null
          restarted_at?: string | null
          restricted_at?: string | null
          restricted_code?: string | null
          starting_since?: string | null
          status?: string
          updated_at?: string
          webhook_token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: 'channels_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      clinic_appearance: {
        Row: {
          accent: string
          border_width: string
          font_size: string
          organization_id: string
          radius: string
          theme: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          accent?: string
          border_width?: string
          font_size?: string
          organization_id: string
          radius?: string
          theme?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          accent?: string
          border_width?: string
          font_size?: string
          organization_id?: string
          radius?: string
          theme?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'clinic_appearance_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: true
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      clinic_holidays: {
        Row: {
          day: number | null
          holiday_key: string | null
          id: string
          kind: string
          month: number | null
          name: string | null
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          day?: number | null
          holiday_key?: string | null
          id?: string
          kind: string
          month?: number | null
          name?: string | null
          organization_id: string
        }
        Update: {
          day?: number | null
          holiday_key?: string | null
          id?: string
          kind?: string
          month?: number | null
          name?: string | null
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'clinic_holidays_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      clinic_profiles: {
        Row: {
          account_type: string
          city: string | null
          complement: string | null
          district: string | null
          email: string | null
          facebook: string | null
          instagram: string | null
          legal_name: string | null
          legal_rep_email: string | null
          legal_rep_name: string | null
          legal_rep_phone_e164: string | null
          legal_rep_role: string | null
          legal_rep_tax_id: string | null
          linkedin: string | null
          organization_id: string
          phone_e164: string | null
          postal_code: string | null
          specialties: string[]
          state: string | null
          street: string | null
          street_number: string | null
          tax_id: string | null
          team_size: string | null
          tiktok: string | null
          trade_name: string | null
          updated_at: string
          updated_by: string | null
          website: string | null
          youtube: string | null
        }
        ComputedFields: never
        Insert: {
          account_type?: string
          city?: string | null
          complement?: string | null
          district?: string | null
          email?: string | null
          facebook?: string | null
          instagram?: string | null
          legal_name?: string | null
          legal_rep_email?: string | null
          legal_rep_name?: string | null
          legal_rep_phone_e164?: string | null
          legal_rep_role?: string | null
          legal_rep_tax_id?: string | null
          linkedin?: string | null
          organization_id: string
          phone_e164?: string | null
          postal_code?: string | null
          specialties?: string[]
          state?: string | null
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          team_size?: string | null
          tiktok?: string | null
          trade_name?: string | null
          updated_at?: string
          updated_by?: string | null
          website?: string | null
          youtube?: string | null
        }
        Update: {
          account_type?: string
          city?: string | null
          complement?: string | null
          district?: string | null
          email?: string | null
          facebook?: string | null
          instagram?: string | null
          legal_name?: string | null
          legal_rep_email?: string | null
          legal_rep_name?: string | null
          legal_rep_phone_e164?: string | null
          legal_rep_role?: string | null
          legal_rep_tax_id?: string | null
          linkedin?: string | null
          organization_id?: string
          phone_e164?: string | null
          postal_code?: string | null
          specialties?: string[]
          state?: string | null
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          team_size?: string | null
          tiktok?: string | null
          trade_name?: string | null
          updated_at?: string
          updated_by?: string | null
          website?: string | null
          youtube?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'clinic_profiles_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: true
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      contact_patient_links: {
        Row: {
          contact_id: string
          created_at: string
          created_by: string | null
          id: string
          organization_id: string
          patient_id: string
        }
        ComputedFields: never
        Insert: {
          contact_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          patient_id: string
        }
        Update: {
          contact_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'contact_patient_links_contact_id_organization_id_fkey'
            columns: ['contact_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'contacts'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'contact_patient_links_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'contact_patient_links_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      contacts: {
        Row: {
          address: string
          address_kind: string
          created_at: string
          display_name: string | null
          id: string
          is_internal: boolean
          last_inbound_at: string | null
          only_human: boolean
          opt_out_ai_at: string | null
          opt_out_marketing_at: string | null
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          address_kind: string
          created_at?: string
          display_name?: string | null
          id?: string
          is_internal?: boolean
          last_inbound_at?: string | null
          only_human?: boolean
          opt_out_ai_at?: string | null
          opt_out_marketing_at?: string | null
          organization_id: string
          updated_at?: string
        }
        Update: {
          address?: string
          address_kind?: string
          created_at?: string
          display_name?: string | null
          id?: string
          is_internal?: boolean
          last_inbound_at?: string | null
          only_human?: boolean
          opt_out_ai_at?: string | null
          opt_out_marketing_at?: string | null
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'contacts_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      conversation_events: {
        Row: {
          actor_user_id: string | null
          blocked_text: string | null
          conversation_id: string
          created_at: string
          gate: string | null
          id: string
          kind: string
          organization_id: string
          target_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          blocked_text?: string | null
          conversation_id: string
          created_at?: string
          gate?: string | null
          id?: string
          kind: string
          organization_id: string
          target_user_id?: string | null
        }
        Update: {
          actor_user_id?: string | null
          blocked_text?: string | null
          conversation_id?: string
          created_at?: string
          gate?: string | null
          id?: string
          kind?: string
          organization_id?: string
          target_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'conversation_events_conversation_id_organization_id_fkey'
            columns: ['conversation_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'conversations'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'conversation_events_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      conversations: {
        Row: {
          ai_pause_reason: string | null
          ai_paused_indefinitely: boolean
          ai_paused_until: string | null
          assigned_user_id: string | null
          channel_id: string
          contact_id: string
          created_at: string
          handoff_at: string | null
          handoff_reason: string | null
          id: string
          internal_changed_at: string | null
          last_inbound_at: string | null
          last_message_at: string | null
          last_outbound_at: string | null
          organization_id: string
          status: string
          subject_patient_id: string | null
          unread_count: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_pause_reason?: string | null
          ai_paused_indefinitely?: boolean
          ai_paused_until?: string | null
          assigned_user_id?: string | null
          channel_id: string
          contact_id: string
          created_at?: string
          handoff_at?: string | null
          handoff_reason?: string | null
          id?: string
          internal_changed_at?: string | null
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_outbound_at?: string | null
          organization_id: string
          status?: string
          subject_patient_id?: string | null
          unread_count?: number
          updated_at?: string
        }
        Update: {
          ai_pause_reason?: string | null
          ai_paused_indefinitely?: boolean
          ai_paused_until?: string | null
          assigned_user_id?: string | null
          channel_id?: string
          contact_id?: string
          created_at?: string
          handoff_at?: string | null
          handoff_reason?: string | null
          id?: string
          internal_changed_at?: string | null
          last_inbound_at?: string | null
          last_message_at?: string | null
          last_outbound_at?: string | null
          organization_id?: string
          status?: string
          subject_patient_id?: string | null
          unread_count?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'conversations_channel_id_organization_id_fkey'
            columns: ['channel_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'channels'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'conversations_contact_id_organization_id_fkey'
            columns: ['contact_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'contacts'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'conversations_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'conversations_subject_patient_id_organization_id_fkey'
            columns: ['subject_patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      finance_categories: {
        Row: {
          archived_at: string | null
          created_at: string
          default_key: string | null
          id: string
          kind: string
          name: string | null
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          default_key?: string | null
          id?: string
          kind: string
          name?: string | null
          organization_id: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          default_key?: string | null
          id?: string
          kind?: string
          name?: string | null
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'finance_categories_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      finance_entries: {
        Row: {
          amount_cents: number
          appointment_id: string | null
          appointment_part: string
          category_id: string
          client_request_id: string | null
          created_at: string
          created_by: string | null
          created_origin: string | null
          description: string
          due_date: string
          id: string
          installment_count: number | null
          installment_number: number | null
          kind: string
          notes: string | null
          organization_id: string
          paid_at: string | null
          paid_by: string | null
          paid_method: string | null
          paid_origin: string | null
          paid_recorded_at: string | null
          patient_id: string | null
          planned_method: string | null
          recurrence_group_id: string | null
          recurrence_interval: string | null
          recurrence_kind: string
          reopen_reason: string | null
          reopened_at: string | null
          reopened_by: string | null
          request_seq: number | null
          sale_id: string | null
          status: string
          supplier_name: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          appointment_id?: string | null
          appointment_part?: string
          category_id: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          created_origin?: string | null
          description: string
          due_date: string
          id?: string
          installment_count?: number | null
          installment_number?: number | null
          kind: string
          notes?: string | null
          organization_id: string
          paid_at?: string | null
          paid_by?: string | null
          paid_method?: string | null
          paid_origin?: string | null
          paid_recorded_at?: string | null
          patient_id?: string | null
          planned_method?: string | null
          recurrence_group_id?: string | null
          recurrence_interval?: string | null
          recurrence_kind?: string
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          request_seq?: number | null
          sale_id?: string | null
          status?: string
          supplier_name?: string | null
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          appointment_id?: string | null
          appointment_part?: string
          category_id?: string
          client_request_id?: string | null
          created_at?: string
          created_by?: string | null
          created_origin?: string | null
          description?: string
          due_date?: string
          id?: string
          installment_count?: number | null
          installment_number?: number | null
          kind?: string
          notes?: string | null
          organization_id?: string
          paid_at?: string | null
          paid_by?: string | null
          paid_method?: string | null
          paid_origin?: string | null
          paid_recorded_at?: string | null
          patient_id?: string | null
          planned_method?: string | null
          recurrence_group_id?: string | null
          recurrence_interval?: string | null
          recurrence_kind?: string
          reopen_reason?: string | null
          reopened_at?: string | null
          reopened_by?: string | null
          request_seq?: number | null
          sale_id?: string | null
          status?: string
          supplier_name?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'finance_entries_appointment_id_organization_id_fkey'
            columns: ['appointment_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'appointments'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'finance_entries_category_id_organization_id_kind_fkey'
            columns: ['category_id', 'organization_id', 'kind']
            isOneToOne: false
            referencedRelation: 'finance_categories'
            referencedColumns: ['id', 'organization_id', 'kind']
          },
          {
            foreignKeyName: 'finance_entries_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'finance_entries_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'finance_entries_sale_fkey'
            columns: ['sale_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'sales'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      import_jobs: {
        Row: {
          created_at: string
          created_by: string | null
          file_name: string
          id: string
          organization_id: string
          rows_error: number
          rows_imported: number
          rows_skipped: number
          rows_total: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          file_name: string
          id?: string
          organization_id: string
          rows_error: number
          rows_imported: number
          rows_skipped: number
          rows_total: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          file_name?: string
          id?: string
          organization_id?: string
          rows_error?: number
          rows_imported?: number
          rows_skipped?: number
          rows_total?: number
        }
        Relationships: [
          {
            foreignKeyName: 'import_jobs_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      insurances: {
        Row: {
          active: boolean
          created_at: string
          id: string
          name: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'insurances_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      knowledge_sources: {
        Row: {
          active_version_id: string | null
          archived_at: string | null
          blob_path: string
          chunks_count: number
          content_hash: string | null
          created_at: string
          created_by: string | null
          error_code: string | null
          file_ext: string
          file_name: string | null
          file_size: number
          id: string
          kind: string
          name: string
          organization_id: string
          status: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          active_version_id?: string | null
          archived_at?: string | null
          blob_path: string
          chunks_count?: number
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          file_ext: string
          file_name?: string | null
          file_size: number
          id?: string
          kind: string
          name: string
          organization_id: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          active_version_id?: string | null
          archived_at?: string | null
          blob_path?: string
          chunks_count?: number
          content_hash?: string | null
          created_at?: string
          created_by?: string | null
          error_code?: string | null
          file_ext?: string
          file_name?: string | null
          file_size?: number
          id?: string
          kind?: string
          name?: string
          organization_id?: string
          status?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'knowledge_sources_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      lead_channels: {
        Row: {
          archived_at: string | null
          created_at: string
          default_key: string | null
          id: string
          name: string | null
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          created_at?: string
          default_key?: string | null
          id?: string
          name?: string | null
          organization_id: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          default_key?: string | null
          id?: string
          name?: string | null
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'lead_channels_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      memberships: {
        Row: {
          agenda_color: string
          agenda_default_view: string
          collaborator_type: string
          council: string | null
          council_number: string | null
          created_at: string
          deactivated_at: string | null
          id: string
          invite_message: string | null
          invited_at: string | null
          invited_by: string | null
          job_title: string | null
          organization_id: string
          role_id: string | null
          setup_guide_hidden: boolean
          specialty: string | null
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          agenda_color: string
          agenda_default_view?: string
          collaborator_type: string
          council?: string | null
          council_number?: string | null
          created_at?: string
          deactivated_at?: string | null
          id?: string
          invite_message?: string | null
          invited_at?: string | null
          invited_by?: string | null
          job_title?: string | null
          organization_id: string
          role_id?: string | null
          setup_guide_hidden?: boolean
          specialty?: string | null
          status?: string
          user_id: string
        }
        Update: {
          agenda_color?: string
          agenda_default_view?: string
          collaborator_type?: string
          council?: string | null
          council_number?: string | null
          created_at?: string
          deactivated_at?: string | null
          id?: string
          invite_message?: string | null
          invited_at?: string | null
          invited_by?: string | null
          job_title?: string | null
          organization_id?: string
          role_id?: string | null
          setup_guide_hidden?: boolean
          specialty?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'memberships_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'memberships_role_same_org_fkey'
            columns: ['role_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'roles'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      messages: {
        Row: {
          agent_turn_id: string | null
          author_kind: string
          author_user_id: string | null
          conversation_id: string
          created_at: string
          delivered_at: string | null
          direction: string
          edited_at: string | null
          edited_text: string | null
          error_code: string | null
          external_id: string | null
          id: string
          idempotency_key: string | null
          media_derived_status: string | null
          media_derived_text: string | null
          media_expired_at: string | null
          media_filename: string | null
          media_kind: string
          media_meta: Json | null
          media_mime: string | null
          media_size_bytes: number | null
          media_storage_path: string | null
          message_text: string | null
          organization_id: string
          reply_to_message_id: string | null
          resend_count: number
          revoked_at: string | null
          revoked_by: string | null
          sent_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          agent_turn_id?: string | null
          author_kind: string
          author_user_id?: string | null
          conversation_id: string
          created_at?: string
          delivered_at?: string | null
          direction: string
          edited_at?: string | null
          edited_text?: string | null
          error_code?: string | null
          external_id?: string | null
          id?: string
          idempotency_key?: string | null
          media_derived_status?: string | null
          media_derived_text?: string | null
          media_expired_at?: string | null
          media_filename?: string | null
          media_kind?: string
          media_meta?: Json | null
          media_mime?: string | null
          media_size_bytes?: number | null
          media_storage_path?: string | null
          message_text?: string | null
          organization_id: string
          reply_to_message_id?: string | null
          resend_count?: number
          revoked_at?: string | null
          revoked_by?: string | null
          sent_at?: string | null
          status: string
        }
        Update: {
          agent_turn_id?: string | null
          author_kind?: string
          author_user_id?: string | null
          conversation_id?: string
          created_at?: string
          delivered_at?: string | null
          direction?: string
          edited_at?: string | null
          edited_text?: string | null
          error_code?: string | null
          external_id?: string | null
          id?: string
          idempotency_key?: string | null
          media_derived_status?: string | null
          media_derived_text?: string | null
          media_expired_at?: string | null
          media_filename?: string | null
          media_kind?: string
          media_meta?: Json | null
          media_mime?: string | null
          media_size_bytes?: number | null
          media_storage_path?: string | null
          message_text?: string | null
          organization_id?: string
          reply_to_message_id?: string | null
          resend_count?: number
          revoked_at?: string | null
          revoked_by?: string | null
          sent_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: 'messages_conversation_id_organization_id_fkey'
            columns: ['conversation_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'conversations'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'messages_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'messages_reply_to_message_id_organization_id_fkey'
            columns: ['reply_to_message_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'messages'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      org_guardrail_layers: {
        Row: {
          enabled: boolean
          layer: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          enabled: boolean
          layer: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          enabled?: boolean
          layer?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'org_guardrail_layers_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      org_modules: {
        Row: {
          ai_allowance_cents: number | null
          enabled: boolean
          module_key: string
          organization_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          ai_allowance_cents?: number | null
          enabled: boolean
          module_key: string
          organization_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          ai_allowance_cents?: number | null
          enabled?: boolean
          module_key?: string
          organization_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'org_modules_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      org_payment_methods: {
        Row: {
          accepted: boolean
          method_key: string
          name: string | null
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accepted?: boolean
          method_key: string
          name?: string | null
          organization_id: string
          updated_at?: string
        }
        Update: {
          accepted?: boolean
          method_key?: string
          name?: string | null
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'org_payment_methods_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      org_settings: {
        Row: {
          booking_deposit_percent: number | null
          booking_hold_minutes: number
          booking_payment_mode: string
          cancel_deadline_hours: number
          entry_reopen_days: number
          hours_confirmed_at: string | null
          import_skipped_at: string | null
          knowledge_embedding_family: string | null
          late_cancel_forfeit: string
          notice_channel_color: boolean
          notice_lock_screen: string
          notice_sound_path: string | null
          organization_id: string
          sign_team_messages: boolean
          team_send_wait_minutes: number
        }
        ComputedFields: never
        Insert: {
          booking_deposit_percent?: number | null
          booking_hold_minutes?: number
          booking_payment_mode?: string
          cancel_deadline_hours?: number
          entry_reopen_days?: number
          hours_confirmed_at?: string | null
          import_skipped_at?: string | null
          knowledge_embedding_family?: string | null
          late_cancel_forfeit?: string
          notice_channel_color?: boolean
          notice_lock_screen?: string
          notice_sound_path?: string | null
          organization_id: string
          sign_team_messages?: boolean
          team_send_wait_minutes?: number
        }
        Update: {
          booking_deposit_percent?: number | null
          booking_hold_minutes?: number
          booking_payment_mode?: string
          cancel_deadline_hours?: number
          entry_reopen_days?: number
          hours_confirmed_at?: string | null
          import_skipped_at?: string | null
          knowledge_embedding_family?: string | null
          late_cancel_forfeit?: string
          notice_channel_color?: boolean
          notice_lock_screen?: string
          notice_sound_path?: string | null
          organization_id?: string
          sign_team_messages?: boolean
          team_send_wait_minutes?: number
        }
        Relationships: [
          {
            foreignKeyName: 'org_settings_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: true
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      organizations: {
        Row: {
          ai_monthly_allowance_cents: number | null
          ai_own_keys_first: boolean
          country: string
          created_at: string
          currency: string
          currency_locked_at: string | null
          id: string
          locale: string
          max_channels: number
          max_users: number
          name: string
          slug: string
          status: string
          timezone: string
        }
        ComputedFields: never
        Insert: {
          ai_monthly_allowance_cents?: number | null
          ai_own_keys_first?: boolean
          country: string
          created_at?: string
          currency: string
          currency_locked_at?: string | null
          id?: string
          locale: string
          max_channels?: number
          max_users?: number
          name: string
          slug: string
          status?: string
          timezone: string
        }
        Update: {
          ai_monthly_allowance_cents?: number | null
          ai_own_keys_first?: boolean
          country?: string
          created_at?: string
          currency?: string
          currency_locked_at?: string | null
          id?: string
          locale?: string
          max_channels?: number
          max_users?: number
          name?: string
          slug?: string
          status?: string
          timezone?: string
        }
        Relationships: []
      }
      patient_consents: {
        Row: {
          accepted_at: string
          channel: string
          country: string
          id: string
          intake_link_id: string | null
          ip: string | null
          kind: string
          locale: string
          organization_id: string
          page_path: string
          patient_id: string
          revoke_reason: string | null
          revoked_at: string | null
          revoked_by: string | null
          text_shown: string
          text_version: string
          user_agent: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string
          channel: string
          country: string
          id?: string
          intake_link_id?: string | null
          ip?: string | null
          kind: string
          locale: string
          organization_id: string
          page_path: string
          patient_id: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          text_shown: string
          text_version: string
          user_agent?: string | null
        }
        Update: {
          accepted_at?: string
          channel?: string
          country?: string
          id?: string
          intake_link_id?: string | null
          ip?: string | null
          kind?: string
          locale?: string
          organization_id?: string
          page_path?: string
          patient_id?: string
          revoke_reason?: string | null
          revoked_at?: string | null
          revoked_by?: string | null
          text_shown?: string
          text_version?: string
          user_agent?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'patient_consents_intake_link_id_organization_id_fkey'
            columns: ['intake_link_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patient_intake_links'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'patient_consents_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'patient_consents_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      patient_contact_logs: {
        Row: {
          channel: string
          contacted_at: string
          created_by: string | null
          id: string
          organization_id: string
          outcome: string | null
          patient_id: string
        }
        ComputedFields: never
        Insert: {
          channel: string
          contacted_at?: string
          created_by?: string | null
          id?: string
          organization_id: string
          outcome?: string | null
          patient_id: string
        }
        Update: {
          channel?: string
          contacted_at?: string
          created_by?: string | null
          id?: string
          organization_id?: string
          outcome?: string | null
          patient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'patient_contact_logs_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'patient_contact_logs_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      patient_intake_links: {
        Row: {
          channel: string | null
          created_at: string
          created_by: string | null
          expires_at: string
          id: string
          organization_id: string
          patient_id: string
          revoked_at: string | null
          token_sha256: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          channel?: string | null
          created_at?: string
          created_by?: string | null
          expires_at: string
          id?: string
          organization_id: string
          patient_id: string
          revoked_at?: string | null
          token_sha256: string
          used_at?: string | null
        }
        Update: {
          channel?: string | null
          created_at?: string
          created_by?: string | null
          expires_at?: string
          id?: string
          organization_id?: string
          patient_id?: string
          revoked_at?: string | null
          token_sha256?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'patient_intake_links_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'patient_intake_links_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      patients: {
        Row: {
          archived_at: string | null
          auto_messages_blocked_reason: string | null
          billing_birth_date: string | null
          billing_email: string | null
          billing_kind: string
          billing_name: string | null
          billing_phone_e164: string | null
          billing_tax_id: string | null
          birth_date: string | null
          chief_complaint: string | null
          city: string | null
          complement: string | null
          created_at: string
          created_by: string | null
          district: string | null
          email: string | null
          emergency_name: string | null
          emergency_phone_e164: string | null
          full_name: string
          gender: string
          guardian_consent_at: string | null
          id: string
          insurance_id: string | null
          insurance_number: string | null
          next_contact_on: string | null
          occupation: string | null
          organization_id: string
          origin_channel_id: string | null
          phone_e164: string | null
          postal_code: string | null
          preferred_name: string | null
          referred_by_patient_id: string | null
          responsible_patient_id: string | null
          responsible_relationship: string | null
          state: string | null
          status: string
          street: string | null
          street_number: string | null
          tax_id: string | null
          updated_at: string
          uses_social_name: boolean
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          auto_messages_blocked_reason?: string | null
          billing_birth_date?: string | null
          billing_email?: string | null
          billing_kind?: string
          billing_name?: string | null
          billing_phone_e164?: string | null
          billing_tax_id?: string | null
          birth_date?: string | null
          chief_complaint?: string | null
          city?: string | null
          complement?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          email?: string | null
          emergency_name?: string | null
          emergency_phone_e164?: string | null
          full_name: string
          gender?: string
          guardian_consent_at?: string | null
          id?: string
          insurance_id?: string | null
          insurance_number?: string | null
          next_contact_on?: string | null
          occupation?: string | null
          organization_id: string
          origin_channel_id?: string | null
          phone_e164?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          referred_by_patient_id?: string | null
          responsible_patient_id?: string | null
          responsible_relationship?: string | null
          state?: string | null
          status?: string
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          updated_at?: string
          uses_social_name?: boolean
        }
        Update: {
          archived_at?: string | null
          auto_messages_blocked_reason?: string | null
          billing_birth_date?: string | null
          billing_email?: string | null
          billing_kind?: string
          billing_name?: string | null
          billing_phone_e164?: string | null
          billing_tax_id?: string | null
          birth_date?: string | null
          chief_complaint?: string | null
          city?: string | null
          complement?: string | null
          created_at?: string
          created_by?: string | null
          district?: string | null
          email?: string | null
          emergency_name?: string | null
          emergency_phone_e164?: string | null
          full_name?: string
          gender?: string
          guardian_consent_at?: string | null
          id?: string
          insurance_id?: string | null
          insurance_number?: string | null
          next_contact_on?: string | null
          occupation?: string | null
          organization_id?: string
          origin_channel_id?: string | null
          phone_e164?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          referred_by_patient_id?: string | null
          responsible_patient_id?: string | null
          responsible_relationship?: string | null
          state?: string | null
          status?: string
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          updated_at?: string
          uses_social_name?: boolean
        }
        Relationships: [
          {
            foreignKeyName: 'patients_insurance_id_organization_id_fkey'
            columns: ['insurance_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'insurances'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'patients_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'patients_origin_channel_id_organization_id_fkey'
            columns: ['origin_channel_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'lead_channels'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'patients_referred_by_patient_id_organization_id_fkey'
            columns: ['referred_by_patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'patients_responsible_patient_id_organization_id_fkey'
            columns: ['responsible_patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      permission_catalog: {
        Row: {
          area: string
          depends_on: string[]
          has_scope: boolean
          key: string
          label_key: string
          levels: string[] | null
          restricted: boolean
          sort: number
        }
        ComputedFields: never
        Insert: {
          area: string
          depends_on?: string[]
          has_scope?: boolean
          key: string
          label_key: string
          levels?: string[] | null
          restricted?: boolean
          sort: number
        }
        Update: {
          area?: string
          depends_on?: string[]
          has_scope?: boolean
          key?: string
          label_key?: string
          levels?: string[] | null
          restricted?: boolean
          sort?: number
        }
        Relationships: []
      }
      platform_admins: {
        Row: {
          granted_at: string
          granted_by: string | null
          reason: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          granted_at?: string
          granted_by?: string | null
          reason: string
          user_id: string
        }
        Update: {
          granted_at?: string
          granted_by?: string | null
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      professional_hours: {
        Row: {
          closes_at: string
          id: string
          opens_at: string
          organization_id: string
          user_id: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          closes_at: string
          id?: string
          opens_at: string
          organization_id: string
          user_id: string
          weekday: number
        }
        Update: {
          closes_at?: string
          id?: string
          opens_at?: string
          organization_id?: string
          user_id?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: 'professional_hours_organization_id_user_id_fkey'
            columns: ['organization_id', 'user_id']
            isOneToOne: false
            referencedRelation: 'professional_schedules'
            referencedColumns: ['organization_id', 'user_id']
          },
        ]
      }
      professional_schedules: {
        Row: {
          organization_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          organization_id: string
          user_id: string
        }
        Update: {
          organization_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'professional_schedules_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      role_permissions: {
        Row: {
          created_at: string
          level: string | null
          organization_id: string
          permission_key: string
          role_id: string
          scope: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          level?: string | null
          organization_id: string
          permission_key: string
          role_id: string
          scope?: string | null
        }
        Update: {
          created_at?: string
          level?: string | null
          organization_id?: string
          permission_key?: string
          role_id?: string
          scope?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'role_permissions_permission_key_fkey'
            columns: ['permission_key']
            isOneToOne: false
            referencedRelation: 'permission_catalog'
            referencedColumns: ['key']
          },
          {
            foreignKeyName: 'role_permissions_role_id_organization_id_fkey'
            columns: ['role_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'roles'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      roles: {
        Row: {
          audience: string
          created_at: string
          description: string | null
          id: string
          is_protected: boolean
          name: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          audience?: string
          created_at?: string
          description?: string | null
          id?: string
          is_protected?: boolean
          name: string
          organization_id: string
        }
        Update: {
          audience?: string
          created_at?: string
          description?: string | null
          id?: string
          is_protected?: boolean
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'roles_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      rooms: {
        Row: {
          archived_at: string | null
          capacity: number | null
          color: string
          created_at: string
          description: string | null
          icon: string
          id: string
          name: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          archived_at?: string | null
          capacity?: number | null
          color?: string
          created_at?: string
          description?: string | null
          icon?: string
          id?: string
          name: string
          organization_id: string
        }
        Update: {
          archived_at?: string | null
          capacity?: number | null
          color?: string
          created_at?: string
          description?: string | null
          icon?: string
          id?: string
          name?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'rooms_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      sale_adjustments: {
        Row: {
          actor_user_id: string | null
          after: NonNullable<Json>
          before: NonNullable<Json>
          created_at: string
          id: string
          kind: string
          organization_id: string
          origin: string
          reason: string
          sale_id: string
        }
        ComputedFields: never
        Insert: {
          actor_user_id?: string | null
          after: NonNullable<Json>
          before: NonNullable<Json>
          created_at?: string
          id?: string
          kind: string
          organization_id: string
          origin: string
          reason: string
          sale_id: string
        }
        Update: {
          actor_user_id?: string | null
          after?: NonNullable<Json>
          before?: NonNullable<Json>
          created_at?: string
          id?: string
          kind?: string
          organization_id?: string
          origin?: string
          reason?: string
          sale_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'sale_adjustments_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'sale_adjustments_sale_id_organization_id_fkey'
            columns: ['sale_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'sales'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      sales: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          client_request_id: string
          created_at: string
          created_by: string | null
          discount_cents: number
          full_price_cents: number
          id: string
          kind: string
          organization_id: string
          patient_id: string
          payment_method: string | null
          payment_mode: string
          period_end: string | null
          period_start: string | null
          plan_months: number | null
          professional_user_id: string | null
          quantity: number
          sales_owner_user_id: string | null
          service_id: string
          service_pack_id: string | null
          sold_on: string
          total_cents: number
          unit_price_cents: number
          updated_at: string
          valid_until: string | null
        }
        ComputedFields: never
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          client_request_id: string
          created_at?: string
          created_by?: string | null
          discount_cents: number
          full_price_cents: number
          id?: string
          kind: string
          organization_id: string
          patient_id: string
          payment_method?: string | null
          payment_mode: string
          period_end?: string | null
          period_start?: string | null
          plan_months?: number | null
          professional_user_id?: string | null
          quantity: number
          sales_owner_user_id?: string | null
          service_id: string
          service_pack_id?: string | null
          sold_on: string
          total_cents: number
          unit_price_cents: number
          updated_at?: string
          valid_until?: string | null
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          client_request_id?: string
          created_at?: string
          created_by?: string | null
          discount_cents?: number
          full_price_cents?: number
          id?: string
          kind?: string
          organization_id?: string
          patient_id?: string
          payment_method?: string | null
          payment_mode?: string
          period_end?: string | null
          period_start?: string | null
          plan_months?: number | null
          professional_user_id?: string | null
          quantity?: number
          sales_owner_user_id?: string | null
          service_id?: string
          service_pack_id?: string | null
          sold_on?: string
          total_cents?: number
          unit_price_cents?: number
          updated_at?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: 'sales_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
          {
            foreignKeyName: 'sales_patient_id_organization_id_fkey'
            columns: ['patient_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'patients'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'sales_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
          {
            foreignKeyName: 'sales_service_pack_fkey'
            columns: ['service_pack_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'service_packs'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      service_pack_prices: {
        Row: {
          created_at: string
          organization_id: string
          pack_id: string
          total_cents: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          organization_id: string
          pack_id: string
          total_cents: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          organization_id?: string
          pack_id?: string
          total_cents?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'service_pack_prices_pack_id_organization_id_fkey'
            columns: ['pack_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'service_packs'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      service_package_tiers: {
        Row: {
          id: string
          min_qty: number
          organization_id: string
          service_id: string
          unit_price_cents: number
        }
        ComputedFields: never
        Insert: {
          id?: string
          min_qty: number
          organization_id: string
          service_id: string
          unit_price_cents: number
        }
        Update: {
          id?: string
          min_qty?: number
          organization_id?: string
          service_id?: string
          unit_price_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: 'service_package_tiers_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      service_packs: {
        Row: {
          active: boolean
          created_at: string
          id: string
          organization_id: string
          service_id: string
          sessions: number
          sort: number
          total_cents: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          id?: string
          organization_id: string
          service_id: string
          sessions: number
          sort?: number
          total_cents: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          id?: string
          organization_id?: string
          service_id?: string
          sessions?: number
          sort?: number
          total_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: 'service_packs_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      service_plan_terms: {
        Row: {
          monthly_price_cents: number
          months: number
          organization_id: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          monthly_price_cents: number
          months: number
          organization_id: string
          service_id: string
        }
        Update: {
          monthly_price_cents?: number
          months?: number
          organization_id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'service_plan_terms_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      service_professionals: {
        Row: {
          created_at: string
          organization_id: string
          service_id: string
          single_price_cents: number | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          organization_id: string
          service_id: string
          single_price_cents?: number | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          organization_id?: string
          service_id?: string
          single_price_cents?: number | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: 'service_professionals_service_id_organization_id_fkey'
            columns: ['service_id', 'organization_id']
            isOneToOne: false
            referencedRelation: 'services'
            referencedColumns: ['id', 'organization_id']
          },
        ]
      }
      services: {
        Row: {
          created_at: string
          description: string | null
          duration_min: number
          id: string
          is_group_class: boolean
          name: string
          organization_id: string
          package_discount_enabled: boolean
          plan_sessions_per_week: number | null
          sells_package: boolean
          sells_plan: boolean
          sells_single: boolean
          single_price_cents: number | null
          status: string
          updated_at: string
          vat_exemption_reason: string | null
          vat_mode: string | null
          vat_rate_bp: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          duration_min: number
          id?: string
          is_group_class?: boolean
          name: string
          organization_id: string
          package_discount_enabled?: boolean
          plan_sessions_per_week?: number | null
          sells_package?: boolean
          sells_plan?: boolean
          sells_single?: boolean
          single_price_cents?: number | null
          status?: string
          updated_at?: string
          vat_exemption_reason?: string | null
          vat_mode?: string | null
          vat_rate_bp?: number | null
        }
        Update: {
          created_at?: string
          description?: string | null
          duration_min?: number
          id?: string
          is_group_class?: boolean
          name?: string
          organization_id?: string
          package_discount_enabled?: boolean
          plan_sessions_per_week?: number | null
          sells_package?: boolean
          sells_plan?: boolean
          sells_single?: boolean
          single_price_cents?: number | null
          status?: string
          updated_at?: string
          vat_exemption_reason?: string | null
          vat_mode?: string | null
          vat_rate_bp?: number | null
        }
        Relationships: [
          {
            foreignKeyName: 'services_organization_id_fkey'
            columns: ['organization_id']
            isOneToOne: false
            referencedRelation: 'organizations'
            referencedColumns: ['id']
          },
        ]
      }
      user_profiles: {
        Row: {
          birth_date: string | null
          city: string | null
          complement: string | null
          district: string | null
          emergency_name: string | null
          emergency_phone_e164: string | null
          full_name: string
          phone_e164: string | null
          postal_code: string | null
          preferred_name: string | null
          state: string | null
          street: string | null
          street_number: string | null
          tax_id: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          birth_date?: string | null
          city?: string | null
          complement?: string | null
          district?: string | null
          emergency_name?: string | null
          emergency_phone_e164?: string | null
          full_name: string
          phone_e164?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          state?: string | null
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          birth_date?: string | null
          city?: string | null
          complement?: string | null
          district?: string | null
          emergency_name?: string | null
          emergency_phone_e164?: string | null
          full_name?: string
          phone_e164?: string | null
          postal_code?: string | null
          preferred_name?: string | null
          state?: string | null
          street?: string | null
          street_number?: string | null
          tax_id?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      abort_waha_channel: { Args: { p_channel_id: string }; Returns: undefined }
      activate_my_invitation: { Args: { p_org: string }; Returns: number }
      adjust_sale: {
        Args: {
          p_expected_updated_at: string
          p_org: string
          p_quantity: number
          p_reason: string
          p_sale_id: string
          p_total_cents: number
        }
        Returns: string
      }
      agenda_day_counts: {
        Args: { p_from: string; p_org: string; p_to: string }
        Returns: {
          appointments: number
          day: string
        }[]
      }
      agent_clinic_info: { Args: { p_job_id: number }; Returns: Json }
      agent_group_sessions: {
        Args: { p_from: string; p_job_id: number; p_service_id: string; p_to: string }
        Returns: Json
      }
      agent_knowledge_evidence: {
        Args: { p_job_id: number; p_query: string; p_source_ids: string[] }
        Returns: {
          chunk_id: string
          content: string
          source_id: string
          source_name: string
        }[]
      }
      agent_open_balance: { Args: { p_job_id: number }; Returns: Json }
      agent_package_balance: { Args: { p_job_id: number }; Returns: Json }
      agent_patient_appointments: { Args: { p_job_id: number }; Returns: Json }
      agent_pause_for_reply_cap: { Args: { p_job_id: number; p_minutes: number }; Returns: boolean }
      agent_queue_reply: {
        Args: { p_bubble_index: number; p_job_id: number; p_key?: string; p_text: string }
        Returns: Json
      }
      agent_record_gate_trace: {
        Args: {
          p_attempt: number
          p_blocked_text?: string
          p_chain_version: number
          p_entries: Json
          p_job_id: number
        }
        Returns: undefined
      }
      agent_request_handoff: { Args: { p_job_id: number; p_reason: string }; Returns: undefined }
      agent_send_gate_context: { Args: { p_job_id: number }; Returns: Json }
      agent_services: { Args: { p_job_id: number }; Returns: Json }
      agent_set_subject_patient: {
        Args: {
          p_birth_date: string
          p_full_name: string
          p_job_id: number
          p_turn_failures?: number
        }
        Returns: string
      }
      agent_slot_context: {
        Args: {
          p_from: string
          p_job_id: number
          p_professional_ids: string[]
          p_service_id: string
          p_to: string
        }
        Returns: Json
      }
      agent_turn_begin: {
        Args: {
          p_agent_id?: string
          p_conversation_id: string
          p_job_id: number
          p_org: string
          p_version_id?: string
        }
        Returns: string
      }
      agent_turn_context: { Args: { p_job_id: number; p_limit?: number }; Returns: Json }
      agent_turn_finish: {
        Args: {
          p_citations?: Json
          p_cost_micros?: number
          p_job_id: number
          p_outcome_code?: string
          p_sends?: Json
          p_status: string
          p_steps?: number
          p_tool_calls?: Json
        }
        Returns: undefined
      }
      agent_turn_guardrails: { Args: { p_job_id: number }; Returns: Json }
      ai_agent_candidate: {
        Args: { p_agent: string; p_org: string }
        Returns: {
          allowance_usd_cents: number
          api_key_ciphertext: string
          base_url: string
          credential_id: string
          enabled: boolean
          model: string
          module_key: string
          origin: string
          own_keys_first: boolean
          provider: string
          source: string
          status: string
          validated: boolean
        }[]
      }
      ai_agent_candidates_for_channel: {
        Args: { p_channel: string; p_org: string }
        Returns: {
          agent_id: string
          paused: boolean
          priority: number
          trigger_config: Json
          version_id: string
        }[]
      }
      ai_agent_channels: {
        Args: { p_org: string }
        Returns: {
          id: string
          name: string
          status: string
        }[]
      }
      ai_alert_recipients: {
        Args: { p_org: string }
        Returns: {
          clinic_name: string
          email: string
          locale: string
        }[]
      }
      ai_budget_status: {
        Args: { p_org: string }
        Returns: {
          allowance_usd_cents: number
          avg_turn_input_tokens: number
          blocked_calls: number
          fallback_calls: number
          included_used_micros: number
          notice_label: string
          notice_reason: string
          notice_source: string
          own_used_micros: number
          unpriced_calls: number
        }[]
      }
      ai_catalog_apply: {
        Args: { p_deprecate: string[]; p_rows: Json; p_source: string }
        Returns: Json
      }
      ai_catalog_existing: { Args: { p_source: string }; Returns: Json }
      ai_catalog_list: { Args: Record<PropertyKey, never>; Returns: Json }
      ai_catalog_status: {
        Args: Record<PropertyKey, never>
        Returns: {
          models: number
          source: string
          synced_at: string
        }[]
      }
      ai_config_for_call: {
        Args: { p_org: string; p_point: string }
        Returns: {
          allowance_usd_cents: number
          api_key_ciphertext: string
          base_url: string
          credential_id: string
          enabled: boolean
          model: string
          module_key: string
          origin: string
          own_keys_first: boolean
          provider: string
          source: string
          status: string
          validated: boolean
        }[]
      }
      ai_credential_secret: {
        Args: { p_id: string; p_org: string }
        Returns: {
          api_key_ciphertext: string
          base_url: string
          provider: string
        }[]
      }
      ai_credential_uses: {
        Args: { p_org: string }
        Returns: {
          credential_id: string
          use: string
        }[]
      }
      ai_dry_recipients: {
        Args: Record<PropertyKey, never>
        Returns: {
          email: string
          locale: string
        }[]
      }
      ai_included_overview: {
        Args: { p_org: string }
        Returns: {
          allowance_usd_cents: number
          model: string
          own_keys_first: boolean
          priced: boolean
          provider: string
          ready: boolean
        }[]
      }
      ai_note_fallback: {
        Args: { p_credential: string; p_org: string; p_reason: string; p_source: string }
        Returns: Json
      }
      ai_point_overview: {
        Args: { p_org: string }
        Returns: {
          credential_id: string
          enabled: boolean
          model: string
          module_on: boolean
          origin: string
          own_keys_first: boolean
          point: string
          provider: string
          source: string
          validated: boolean
        }[]
      }
      ai_price_of: {
        Args: { p_model: string; p_provider: string }
        Returns: {
          cached_input_micros_per_mtok: number
          input_micros_per_mtok: number
          long_cached_input_micros_per_mtok: number
          long_input_micros_per_mtok: number
          long_output_micros_per_mtok: number
          long_threshold_tokens: number
          origin: string
          output_micros_per_mtok: number
        }[]
      }
      ai_reserve: {
        Args: { p_estimate_micros: number; p_org: string }
        Returns: {
          outcome: string
          reservation_id: string
        }[]
      }
      ai_selectable_credentials: {
        Args: { p_org: string }
        Returns: {
          enabled: boolean
          id: string
          label: string
          models_available: string[]
          provider: string
          validated: boolean
        }[]
      }
      ai_settle: { Args: { p_org: string; p_reservation: string; p_usage: Json }; Returns: Json }
      allow_ai_key_test: { Args: { p_org: string }; Returns: boolean }
      allow_email_request: { Args: { p_email_sha256: string; p_kind: string }; Returns: boolean }
      appointment_charge_status: {
        Args: { p_appointment_id: string; p_org: string }
        Returns: string
      }
      appointment_prices: {
        Args: { p_ids: string[]; p_org: string }
        Returns: {
          id: string
          price_cents: number
          price_changed_at: string
          price_changed_by: string
          price_note: string
        }[]
      }
      appointment_sale_options: {
        Args: { p_appointment_id: string; p_org: string }
        Returns: {
          kind: string
          payment_mode: string
          period_end: string
          quantity: number
          remaining: number
          sale_id: string
          sold_on: string
          unit_price_cents: number
          unscheduled: number
          valid_until: string
        }[]
      }
      archive_knowledge_source: { Args: { p_id: string; p_org: string }; Returns: boolean }
      archive_patient_cancelling: {
        Args: {
          p_expected: number
          p_org: string
          p_patient_id: string
          p_reason: string
          p_seen: string
        }
        Returns: number
      }
      archived_patient_ids: { Args: { p_ids: string[]; p_org: string }; Returns: string[] }
      assign_conversation: {
        Args: { p_conversation_id: string; p_expected: string; p_org: string; p_user_id: string }
        Returns: undefined
      }
      auth_failure_note: { Args: { p_email_sha256: string }; Returns: boolean }
      begin_job_effect: { Args: { p_id: number }; Returns: boolean }
      bulk_update_appointments: {
        Args: {
          p_action: string
          p_items: Json
          p_org: string
          p_professional?: string
          p_reason_id?: string
          p_reason_note?: string
          p_room?: string
          p_time?: string
        }
        Returns: number
      }
      cancel_channel_pause: { Args: { p_org: string; p_pause_id: string }; Returns: undefined }
      cancel_contact_crons: { Args: { p_contact_id: string; p_org: string }; Returns: number }
      cancel_sale: {
        Args: { p_org: string; p_reason: string; p_sale_id: string }
        Returns: undefined
      }
      change_appointment_status_reason: {
        Args: { p_appointment: string; p_note: string; p_org: string; p_reason: string }
        Returns: undefined
      }
      change_sale_professional: {
        Args: {
          p_expected_updated_at: string
          p_new_total_cents: number
          p_new_user: string
          p_org: string
          p_reason: string
          p_sale_id: string
        }
        Returns: string
      }
      channel_health_rates: {
        Args: { p_channel_id: string; p_window_ms: number }
        Returns: {
          blocked_sends: number
          responded_leads: number
          sent_leads: number
          total_sends: number
        }[]
      }
      channel_runtime_list: {
        Args: { p_channel_id?: string }
        Returns: {
          api_key_ciphertext: string
          base_url: string
          channel_id: string
          health_hold_reason: string
          health_hold_until: string
          health_restarts: number
          organization_id: string
          phone_e164: string
          protection: Json
          proxy: Json
          proxy_context: string
          restricted_at: string
          server_id: string
          session: string
          starting_since: string
          status: string
        }[]
      }
      charge_options: {
        Args: { p_day: string; p_org: string; p_patient_id: string; p_service_id: string }
        Returns: {
          kind: string
          period_end: string
          professional_user_id: string
          quantity: number
          remaining: number
          sale_id: string
          sales_owner_user_id: string
          sold_on: string
          unscheduled: number
          valid_until: string
        }[]
      }
      claim_channel_restart: {
        Args: { p_channel_id: string; p_min_seconds: number }
        Returns: boolean
      }
      claim_due_cron: {
        Args: { p_limit: number }
        Returns: {
          attempts: number
          contact_id: string
          cron_expr: string
          id: string
          interval_ms: number
          kind: string
          next_run_at: string
          tz: string
        }[]
      }
      claim_jobs: {
        Args: { p_kinds: string[]; p_limit: number; p_worker: string }
        Returns: {
          attempts: number
          claimed_at: string
          created_at: string
          id: number
          kind: string
          organization_id: string
          payload: Json
        }[]
      }
      clear_professional_hours: { Args: { p_org: string; p_user: string }; Returns: undefined }
      complete_job: {
        Args: { p_claimed_at?: string; p_id: number; p_worker?: string }
        Returns: undefined
      }
      confirm_business_hours: { Args: { p_org: string }; Returns: undefined }
      connect_whatsapp_waha: {
        Args: { p_name: string; p_org: string }
        Returns: {
          channel_id: string
          webhook_token: string
        }[]
      }
      conversation_assignees: {
        Args: { p_org: string }
        Returns: {
          name: string
          user_id: string
        }[]
      }
      conversation_candidates: { Args: { p_conversation_id: string; p_org: string }; Returns: Json }
      conversation_notice_facts: {
        Args: { p_conversation_id: string; p_org: string }
        Returns: Json
      }
      create_agenda_blocks: { Args: { p_blocks: Json; p_org: string }; Returns: number }
      create_ai_agent: {
        Args: {
          p_display_name: string
          p_name: string
          p_org: string
          p_purpose: string
          p_system_prompt: string
          p_tool_ids: string[]
        }
        Returns: string
      }
      create_appointment: { Args: { p_appointment: Json; p_org: string }; Returns: string }
      create_finance_entries: {
        Args: { p_entries: Json; p_org: string; p_request_id: string }
        Returns: string[]
      }
      create_intake_link: {
        Args: { p_channel: string; p_org: string; p_patient_id: string; p_token_sha256: string }
        Returns: string
      }
      create_knowledge_source: {
        Args: {
          p_blob_path: string
          p_file_ext: string
          p_file_name: string
          p_file_size: number
          p_kind: string
          p_name: string
          p_org: string
        }
        Returns: string
      }
      delete_agenda_series: { Args: { p_org: string; p_series: string }; Returns: number }
      delete_ai_credential: { Args: { p_id: string; p_org: string }; Returns: undefined }
      delete_appointment: {
        Args: {
          p_appointment_id: string
          p_org: string
          p_reason: string
          p_seen_updated_at: string
        }
        Returns: boolean
      }
      delete_role: { Args: { p_org: string; p_role_id: string }; Returns: undefined }
      disclosure_text: { Args: { p_org: string }; Returns: string }
      disconnect_channel: { Args: { p_channel_id: string; p_org: string }; Returns: undefined }
      duplicate_ai_agent: {
        Args: { p_agent: string; p_name: string; p_org: string }
        Returns: string
      }
      email_settings_for_send: {
        Args: Record<PropertyKey, never>
        Returns: {
          api_key_ciphertext: string
          from_email: string
          from_name: string
          provider: string
          reply_to: string
        }[]
      }
      end_my_session: { Args: { p_session_id: string }; Returns: undefined }
      ending_sales: {
        Args: { p_org: string; p_today: string }
        Returns: {
          kind: string
          patient_id: string
          patient_name: string
          period_end: string
          quantity: number
          remaining: number
          sale_id: string
          service_name: string
          valid_until: string
        }[]
      }
      expire_payment_holds_for: { Args: { p_org: string }; Returns: number }
      extend_job_lock: {
        Args: { p_claimed_at?: string; p_id: number; p_worker?: string }
        Returns: boolean
      }
      fail_cron: {
        Args: { p_error: string; p_id: string; p_permanent: boolean; p_retry_at: string }
        Returns: string
      }
      fail_job: {
        Args: {
          p_claimed_at?: string
          p_error: string
          p_id: number
          p_retry_in: number
          p_terminal?: boolean
          p_wait_reason?: string
          p_worker?: string
        }
        Returns: undefined
      }
      finance_earlier_overdue: {
        Args: { p_month: string; p_org: string }
        Returns: {
          kind: string
          oldest_due: string
          overdue_count: number
          total_cents: number
        }[]
      }
      finance_entry_contact: {
        Args: { p_entry_id: string; p_org: string }
        Returns: {
          first_name: string
          phone_e164: string
        }[]
      }
      finance_month_summary: {
        Args: { p_month: string; p_org: string }
        Returns: {
          overdue_count: number
          overdue_payable_cents: number
          overdue_receivable_cents: number
          payable_cents: number
          receivable_cents: number
          result_cents: number
        }[]
      }
      finance_patient_labels: {
        Args: { p_ids: string[]; p_org: string }
        Returns: {
          full_name: string
          id: string
        }[]
      }
      finance_receipt: { Args: { p_entry_id: string; p_org: string }; Returns: Json }
      find_patients_by_phone: {
        Args: { p_org: string; p_phone: string }
        Returns: {
          full_name: string
          id: string
          responsible_patient_id: string
        }[]
      }
      fire_cron: { Args: { p_id: string; p_next_run_at: string }; Returns: string }
      get_channel_secret: { Args: { p_channel_id: string }; Returns: string }
      has_module: { Args: { p_key: string; p_org: string }; Returns: boolean }
      has_permission: { Args: { p_key: string; p_org: string }; Returns: boolean }
      hide_setup_guide: { Args: { p_org: string }; Returns: undefined }
      home_overview: { Args: { p_org: string; p_scope: string }; Returns: Json }
      import_existing_patients: { Args: { p_org: string; p_rows: Json }; Returns: Json }
      import_patients: { Args: { p_job: Json; p_org: string; p_rows: Json }; Returns: string }
      inbox_badge_counts: { Args: { p_org: string }; Returns: Json }
      inbox_changes: {
        Args: { p_org: string; p_since: string }
        Returns: {
          conversation_id: string
          server_now: string
          updated_at: string
        }[]
      }
      inbox_conversation: {
        Args: { p_conversation_id: string; p_org: string }
        Returns: {
          address: string
          address_kind: string
          ai_paused: boolean
          ai_paused_indefinitely: boolean
          ai_paused_until: string
          assignee_id: string
          assignee_name: string
          channel_id: string
          channel_name: string
          channel_status: string
          contact_id: string
          display_name: string
          has_patient: boolean
          id: string
          is_internal: boolean
          last_message_at: string
          preview: string
          preview_kind: string
          shown_name: string
          status: string
          subject_patient_id: string
          unread_count: number
          waiting_human: boolean
        }[]
      }
      inbox_counts: { Args: { p_channel_id?: string; p_org: string }; Returns: Json }
      inbox_list: {
        Args: {
          p_before?: string
          p_channel_id?: string
          p_filter: string
          p_limit?: number
          p_org: string
          p_search?: string
        }
        Returns: {
          address: string
          address_kind: string
          ai_paused: boolean
          ai_paused_indefinitely: boolean
          ai_paused_until: string
          assignee_id: string
          assignee_name: string
          channel_id: string
          channel_name: string
          channel_status: string
          contact_id: string
          display_name: string
          has_patient: boolean
          id: string
          is_internal: boolean
          last_message_at: string
          preview: string
          preview_kind: string
          shown_name: string
          status: string
          subject_patient_id: string
          unread_count: number
          waiting_human: boolean
        }[]
      }
      inbox_thread: {
        Args: { p_before?: string; p_conversation_id: string; p_limit?: number; p_org: string }
        Returns: {
          author_kind: string
          author_name: string
          citations: Json
          created_at: string
          direction: string
          error_code: string
          event_detail: Json
          event_kind: string
          id: string
          media_expired_at: string
          media_filename: string
          media_kind: string
          media_mime: string
          media_storage_path: string
          message_text: string
          status: string
          target_name: string
          transcript: string
        }[]
      }
      ingest_inbound_message: {
        Args: {
          p_address: string
          p_address_kind: string
          p_channel_id: string
          p_display_name: string
          p_external_id: string
          p_media_filename?: string
          p_media_kind: string
          p_media_meta: Json
          p_media_mime?: string
          p_media_url?: string
          p_opt_out_marketing: boolean
          p_sent_at: string
          p_text: string
        }
        Returns: {
          contact_id: string
          conversation_id: string
          duplicate: boolean
          message_id: string
        }[]
      }
      intake_link_lookup: {
        Args: { p_token_sha256: string }
        Returns: {
          clinic_name: string
          country: string
          locale: string
          state: string
          timezone: string
        }[]
      }
      intake_link_submit: {
        Args: { p_consent: Json; p_data: Json; p_token_sha256: string }
        Returns: undefined
      }
      intake_rate_note: { Args: { p_ip_sha256: string }; Returns: boolean }
      is_clinic_admin: { Args: { p_org: string }; Returns: boolean }
      knowledge_begin_version: {
        Args: { p_model: string; p_org: string; p_source: string }
        Returns: string
      }
      knowledge_counts: {
        Args: { p_org: string }
        Returns: {
          failed: number
          pending: number
          ready: number
        }[]
      }
      knowledge_finish_version: {
        Args: {
          p_blob_path: string
          p_content_hash: string
          p_expected: number
          p_org: string
          p_version: string
        }
        Returns: boolean
      }
      knowledge_insert_chunks: {
        Args: { p_chunks: Json; p_org: string; p_version: string }
        Returns: number
      }
      knowledge_list: {
        Args: { p_archived?: boolean; p_org: string }
        Returns: {
          archived_at: string
          chunks_count: number
          created_at: string
          error_code: string
          file_ext: string
          file_name: string
          file_size: number
          id: string
          kind: string
          name: string
          status: string
          updated_at: string
        }[]
      }
      knowledge_mark_source: {
        Args: {
          p_error_code?: string
          p_org: string
          p_retry_in?: string
          p_source: string
          p_status: string
        }
        Returns: undefined
      }
      knowledge_match: {
        Args: {
          p_embedding: string
          p_floor?: number
          p_k?: number
          p_model?: string
          p_org: string
          p_source_ids: string[]
        }
        Returns: {
          chunk_id: string
          content: string
          similarity: number
          source_id: string
          source_name: string
        }[]
      }
      knowledge_pin_embedding_family: { Args: { p_family: string; p_org: string }; Returns: string }
      knowledge_record_search: {
        Args: {
          p_agent: string
          p_hits: number
          p_job: number
          p_org: string
          p_source_ids: string[]
          p_threshold: number
          p_top_score: number
        }
        Returns: undefined
      }
      knowledge_source_chunks: {
        Args: { p_id: string; p_org: string }
        Returns: {
          content: string
          position: number
          token_count: number
        }[]
      }
      knowledge_test_match: {
        Args: { p_embedding: string; p_k?: number; p_model?: string; p_org: string }
        Returns: {
          content: string
          score: number
          source_id: string
          source_name: string
        }[]
      }
      link_contact_patient: {
        Args: { p_contact_id: string; p_org: string; p_patient_id: string }
        Returns: undefined
      }
      log_auth_event: {
        Args: { p_action: string; p_email: string; p_metadata: Json; p_user_id?: string }
        Returns: undefined
      }
      log_event: {
        Args: {
          p_action: string
          p_entity: string
          p_entity_id: string
          p_metadata: Json
          p_org: string
          p_patient_id: string
        }
        Returns: undefined
      }
      log_patient_contact: {
        Args: { p_channel: string; p_org: string; p_outcome: string; p_patient_id: string }
        Returns: string
      }
      mark_conversation_read: {
        Args: { p_conversation_id: string; p_org: string; p_seen?: string }
        Returns: undefined
      }
      mark_entry_paid: {
        Args: { p_entry_id: string; p_method: string; p_org: string; p_paid_at: string }
        Returns: undefined
      }
      mark_outbound_result: {
        Args: {
          p_error_code: string
          p_external_id: string
          p_message_id: string
          p_status: string
        }
        Returns: undefined
      }
      mark_outbound_result_by_external: {
        Args: {
          p_channel_id: string
          p_error_code: string
          p_external_id: string
          p_status: string
        }
        Returns: undefined
      }
      member_names: {
        Args: { p_org: string; p_user_ids: string[] }
        Returns: {
          active: boolean
          name: string
          user_id: string
        }[]
      }
      message_media_stored: {
        Args: {
          p_filename: string
          p_message: string
          p_mime: string
          p_org: string
          p_path: string
          p_size: number
        }
        Returns: boolean
      }
      move_appointment_to_sale: {
        Args: {
          p_appointment_id: string
          p_org: string
          p_sale_id: string
          p_seen_updated_at?: string
        }
        Returns: undefined
      }
      my_permissions: {
        Args: { p_org: string }
        Returns: {
          level: string
          permission_key: string
          scope: string
        }[]
      }
      my_sessions: {
        Args: Record<PropertyKey, never>
        Returns: {
          created_at: string
          id: string
          ip: string
          is_current: boolean
          updated_at: string
          user_agent: string
        }[]
      }
      next_job_delay: { Args: { p_kinds: string[] }; Returns: number }
      note_message_throttled: { Args: { p_message_id: string; p_org: string }; Returns: number }
      note_waha_webhook: { Args: { p_channel_id: string; p_signed: boolean }; Returns: undefined }
      org_directory: {
        Args: { p_org: string }
        Returns: {
          agenda_color: string
          collaborator_type: string
          display_name: string
          job_title: string
          status: string
          user_id: string
        }[]
      }
      patient_consent_detail: {
        Args: { p_consent_id: string; p_org: string }
        Returns: {
          accepted_at: string
          id: string
          ip: string
          locale: string
          page_path: string
          revoke_reason: string
          revoked_at: string
          text_shown: string
          text_version: string
          user_agent: string
        }[]
      }
      patient_indicators: {
        Args: { p_org: string }
        Returns: {
          active: number
          need_return: number
          new_this_month: number
          registered: number
          with_appointments: number
          with_upcoming: number
        }[]
      }
      patient_intake_history: {
        Args: { p_org: string; p_patient_id: string }
        Returns: {
          channel: string
          consent_accepted_at: string
          consent_id: string
          consent_revoke_reason: string
          consent_revoked_at: string
          consent_revoked_by_name: string
          consent_text_version: string
          created_at: string
          created_by_name: string
          expires_at: string
          id: string
          status: string
          used_at: string
        }[]
      }
      patient_labels: {
        Args: { p_ids: string[]; p_org: string }
        Returns: {
          full_name: string
          id: string
          phone_e164: string
          preferred_name: string
        }[]
      }
      patient_list: {
        Args: {
          p_filter: string
          p_limit: number
          p_offset: number
          p_org: string
          p_query: string
        }
        Returns: {
          email: string
          full_name: string
          has_appointments: boolean
          has_overdue: boolean
          id: string
          last_visit_at: string
          needs_return: boolean
          phone_e164: string
          plan_kind: string
          plan_name: string
          plan_others: number
          plan_quantity: number
          plan_sold_on: string
          preferred_name: string
          sessions_remaining: number
          sessions_total: number
          status: string
          total_count: number
        }[]
      }
      patient_sales: {
        Args: { p_org: string; p_patient_id: string }
        Returns: {
          kind: string
          open_cents: number
          owner_name: string
          quantity: number
          remaining: number
          sale_id: string
          service_name: string
          sold_on: string
          status: string
          total_cents: number
        }[]
      }
      patient_summary: { Args: { p_id: string; p_org: string }; Returns: Json }
      permission_level: { Args: { p_key: string; p_org: string }; Returns: string }
      permission_scope: { Args: { p_key: string; p_org: string }; Returns: string }
      platform_admin_status: { Args: Record<PropertyKey, never>; Returns: string }
      platform_ai_choices_of: {
        Args: { p_org: string }
        Returns: {
          credential_id: string
          model: string
          point: string
          priced: boolean
        }[]
      }
      platform_ai_clinics: {
        Args: Record<PropertyKey, never>
        Returns: {
          allowance_usd_cents: number
          model: string
          name: string
          organization_id: string
          provider: string
          validated: boolean
        }[]
      }
      platform_ai_credential_secret: {
        Args: { p_id: string; p_org: string }
        Returns: {
          api_key_ciphertext: string
          base_url: string
          provider: string
        }[]
      }
      platform_ai_credentials_of: {
        Args: { p_org: string }
        Returns: {
          base_url: string
          enabled: boolean
          id: string
          key_last4: string
          label: string
          models_available: string[]
          provider: string
          validated_at: string
          validation_error: string
        }[]
      }
      platform_ai_model_priced: { Args: { p_model: string; p_provider: string }; Returns: boolean }
      platform_ai_usage: {
        Args: { p_org: string }
        Returns: {
          allowance_usd_cents: number
          avg_turn_input_tokens: number
          blocked_calls: number
          fallback_calls: number
          included_used_micros: number
          notice_label: string
          notice_reason: string
          notice_source: string
          own_used_micros: number
          unpriced_calls: number
        }[]
      }
      platform_channel_proxies: {
        Args: Record<PropertyKey, never>
        Returns: {
          channel_id: string
          channel_name: string
          has_password: boolean
          organization_id: string
          organization_name: string
          scheme: string
          server: string
          updated_at: string
          username: string
        }[]
      }
      platform_channel_usage: {
        Args: { p_org: string }
        Returns: {
          max: number
          used: number
        }[]
      }
      platform_check_invite: { Args: { p_org: string }; Returns: undefined }
      platform_clinic_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          status: string
          total: number
        }[]
      }
      platform_clinic_usage: {
        Args: { p_org: string }
        Returns: {
          max: number
          used: number
        }[]
      }
      platform_create_clinic: {
        Args: {
          p_country: string
          p_currency: string
          p_locale: string
          p_name: string
          p_slug: string
          p_timezone: string
        }
        Returns: string
      }
      platform_delete_ai_credential: { Args: { p_id: string; p_org: string }; Returns: undefined }
      platform_delete_ai_price: {
        Args: { p_model: string; p_provider: string }
        Returns: undefined
      }
      platform_delete_waha_server: { Args: { p_id: string }; Returns: undefined }
      platform_email_has_account: { Args: { p_email: string }; Returns: boolean }
      platform_get_ai_allowance: { Args: { p_org: string }; Returns: number }
      platform_get_clinic: {
        Args: { p_org: string }
        Returns: {
          country: string
          created_at: string
          currency: string
          id: string
          locale: string
          members: number
          name: string
          slug: string
          status: string
          timezone: string
        }[]
      }
      platform_get_email_settings: {
        Args: Record<PropertyKey, never>
        Returns: {
          api_key_last4: string
          from_email: string
          from_name: string
          provider: string
          reply_to: string
          updated_at: string
        }[]
      }
      platform_invite_first_admin: { Args: { p_email: string; p_org: string }; Returns: string }
      platform_list_ai_prices: {
        Args: Record<PropertyKey, never>
        Returns: {
          cached_input_micros_per_mtok: number
          catalog_input_micros_per_mtok: number
          catalog_output_micros_per_mtok: number
          input_micros_per_mtok: number
          long_cached_input_micros_per_mtok: number
          long_input_micros_per_mtok: number
          long_output_micros_per_mtok: number
          long_threshold_tokens: number
          model: string
          output_micros_per_mtok: number
          provider: string
          updated_at: string
        }[]
      }
      platform_list_clinics: {
        Args: { p_country?: string; p_search?: string; p_status?: string }
        Returns: {
          country: string
          created_at: string
          currency: string
          id: string
          members: number
          name: string
          slug: string
          status: string
        }[]
      }
      platform_list_members: {
        Args: { p_org: string }
        Returns: {
          collaborator_type: string
          email: string
          role_name: string
          status: string
          user_id: string
        }[]
      }
      platform_list_modules: {
        Args: { p_org: string }
        Returns: {
          ai_allowance_cents: number
          enabled: boolean
          module_key: string
        }[]
      }
      platform_list_waha_servers: {
        Args: Record<PropertyKey, never>
        Returns: {
          api_key_last4: string
          base_url: string
          enabled: boolean
          engine: string
          id: string
          max_sessions: number
          name: string
          signed_count: number
          signs_webhooks: boolean
          unsigned_count: number
          used_sessions: number
        }[]
      }
      platform_record_ai_test: {
        Args: { p_id: string; p_models: string[]; p_org: string; p_status: string }
        Returns: undefined
      }
      platform_save_ai_credential: {
        Args: {
          p_base_url: string
          p_ciphertext: string
          p_id: string
          p_label: string
          p_last4: string
          p_org: string
          p_provider: string
        }
        Returns: string
      }
      platform_save_waha_server: {
        Args: {
          p_base_url: string
          p_ciphertext: string
          p_enabled: boolean
          p_engine: string
          p_id: string
          p_last4: string
          p_max_sessions: number
          p_name: string
          p_signs: boolean
        }
        Returns: string
      }
      platform_set_ai_allowance: { Args: { p_cents: number; p_org: string }; Returns: undefined }
      platform_set_ai_choice: {
        Args: {
          p_credential: string
          p_model: string
          p_org: string
          p_point: string
          p_verified?: boolean
        }
        Returns: undefined
      }
      platform_set_ai_credential_enabled: {
        Args: { p_enabled: boolean; p_id: string; p_org: string }
        Returns: undefined
      }
      platform_set_ai_price: {
        Args: {
          p_cached: number
          p_input: number
          p_long_cached: number
          p_long_input: number
          p_long_output: number
          p_long_threshold: number
          p_model: string
          p_output: number
          p_provider: string
        }
        Returns: undefined
      }
      platform_set_channel_proxy: {
        Args: {
          p_channel_id: string
          p_expected: string
          p_keep_password: boolean
          p_password_ciphertext: string
          p_scheme: string
          p_server: string
          p_username: string
        }
        Returns: undefined
      }
      platform_set_email_settings: {
        Args: {
          p_api_key_ciphertext: string
          p_api_key_last4: string
          p_from_email: string
          p_from_name: string
          p_reply_to: string
        }
        Returns: undefined
      }
      platform_set_max_channels: { Args: { p_max: number; p_org: string }; Returns: undefined }
      platform_set_max_users: { Args: { p_max: number; p_org: string }; Returns: undefined }
      platform_set_module: {
        Args: { p_allowance_cents: number; p_enabled: boolean; p_key: string; p_org: string }
        Returns: undefined
      }
      platform_set_waha_default_proxy: {
        Args: {
          p_expected: string
          p_keep_password: boolean
          p_password_ciphertext: string
          p_scheme: string
          p_server: string
          p_server_id: string
          p_username: string
        }
        Returns: undefined
      }
      platform_waha_default_proxies: {
        Args: Record<PropertyKey, never>
        Returns: {
          has_password: boolean
          scheme: string
          server: string
          server_id: string
          updated_at: string
          username: string
        }[]
      }
      promise_limits: { Args: { p_org: string }; Returns: Json }
      publish_ai_agent_version: {
        Args: { p_agent: string; p_note: string; p_org: string; p_seen?: string; p_version: string }
        Returns: string
      }
      purge_agent_turn_traces: {
        Args: { p_limit?: number; p_retention_days?: number }
        Returns: number
      }
      record_ai_credential_test: {
        Args: { p_id: string; p_models: string[]; p_org: string; p_status: string }
        Returns: undefined
      }
      record_channel_event: {
        Args: {
          p_channel_id: string
          p_error_code: string
          p_event_type: string
          p_external_id: string
          p_outcome: string
        }
        Returns: undefined
      }
      record_print: { Args: { p_id: string; p_org: string; p_what: string }; Returns: undefined }
      record_turn_check: {
        Args: { p_eligible: boolean; p_job_id: number; p_reason: string }
        Returns: undefined
      }
      reenable_whatsapp_waha: {
        Args: { p_channel_id: string; p_org: string }
        Returns: {
          channel_id: string
          webhook_token: string
        }[]
      }
      register_sale: {
        Args: {
          p_appointments: Json
          p_installments: Json
          p_link_appointment_id?: string
          p_link_seen_updated_at?: string
          p_org: string
          p_sale: Json
        }
        Returns: string
      }
      reindex_knowledge_source: { Args: { p_id: string; p_org: string }; Returns: undefined }
      rename_channel: {
        Args: { p_channel_id: string; p_name: string; p_org: string }
        Returns: undefined
      }
      rename_knowledge_source: {
        Args: { p_id: string; p_name: string; p_org: string }
        Returns: undefined
      }
      reopen_entry: {
        Args: { p_entry_id: string; p_org: string; p_reason: string; p_seen_updated_at: string }
        Returns: undefined
      }
      reply_in_conversation: {
        Args: {
          p_conversation_id: string
          p_idempotency_key: string
          p_org: string
          p_text: string
        }
        Returns: string
      }
      reschedule_appointment: {
        Args: {
          p_expected_updated_at: string
          p_id: string
          p_new_professional: string
          p_new_room: string
          p_new_starts_at: string
          p_org: string
          p_reason_id?: string
          p_requested_by: string
          p_waiver_note: string
        }
        Returns: string
      }
      reserve_send_slot: {
        Args: { p_channel_id: string; p_initiated: boolean }
        Returns: {
          allowed: boolean
          reason: string
          wait_seconds: number
        }[]
      }
      reset_ai_point_model: { Args: { p_org: string; p_point: string }; Returns: undefined }
      restore_knowledge_source: { Args: { p_id: string; p_org: string }; Returns: boolean }
      resume_ai: { Args: { p_conversation_id: string; p_org: string }; Returns: undefined }
      retry_message: { Args: { p_message_id: string; p_org: string }; Returns: undefined }
      return_queue: {
        Args: {
          p_chip?: string
          p_limit?: number
          p_offset?: number
          p_org: string
          p_professional?: string
          p_query?: string
        }
        Returns: {
          bucket: string
          days_since: number
          ended_package_last_on: string
          ended_package_service: string
          full_name: string
          has_future_appointment: boolean
          last_contact_at: string
          last_professional_id: string
          last_visit_at: string
          next_contact_on: string
          patient_id: string
          phone_e164: string
          total_count: number
        }[]
      }
      return_queue_counts: {
        Args: { p_org: string; p_professional?: string }
        Returns: {
          '0_30': number
          '30_60': number
          '60_90': number
          '90_plus': number
          ended_package: number
          inactive: number
          queue: number
        }[]
      }
      reveal_patient_tax_id: { Args: { p_org: string; p_patient_id: string }; Returns: string }
      revert_ai_agent_version: {
        Args: { p_agent: string; p_note: string; p_org: string; p_version: string }
        Returns: {
          version_id: string
          version_number: number
        }[]
      }
      revoke_patient_consent: {
        Args: { p_consent_id: string; p_org: string; p_reason: string }
        Returns: undefined
      }
      role_summaries: {
        Args: { p_org: string }
        Returns: {
          areas_granted: number
          audience: string
          description: string
          is_protected: boolean
          members: number
          name: string
          role_id: string
        }[]
      }
      room_occupancy: {
        Args: { p_ends: string; p_org: string; p_starts: string }
        Returns: {
          capacity: number
          room_id: string
          used: number
        }[]
      }
      sale_adjustment_list: {
        Args: { p_org: string; p_sale_id: string }
        Returns: {
          actor_user_id: string
          after: Json
          before: Json
          created_at: string
          id: string
          kind: string
          reason: string
        }[]
      }
      sale_amounts: {
        Args: { p_org: string; p_sale_id: string }
        Returns: {
          discount_cents: number
          full_price_cents: number
          total_cents: number
          unit_price_cents: number
        }[]
      }
      sale_balances: {
        Args: { p_org: string; p_sale_ids: string[] }
        Returns: {
          consumed: number
          quantity: number
          remaining: number
          sale_id: string
          scheduled: number
          unscheduled: number
        }[]
      }
      sale_future_appointments_count: {
        Args: { p_org: string; p_sale_id: string }
        Returns: number
      }
      sale_installments: {
        Args: { p_org: string; p_sale_id: string }
        Returns: {
          amount_cents: number
          count: number
          due_date: string
          entry_id: string
          n: number
          state: string
        }[]
      }
      sale_summary: { Args: { p_org: string; p_sale_id: string }; Returns: Json }
      sales_month: {
        Args: { p_kind?: string; p_month: string; p_org: string; p_query?: string }
        Returns: {
          kind: string
          open_cents: number
          owner_name: string
          patient_id: string
          patient_name: string
          quantity: number
          remaining: number
          sale_id: string
          service_name: string
          sold_on: string
          status: string
          total_cents: number
          unscheduled: number
        }[]
      }
      sales_month_summary: {
        Args: { p_month: string; p_org: string }
        Returns: {
          open_cents: number
          paid_cents: number
          paid_count: number
          sold_cents: number
          sold_count: number
          unscheduled_sessions: number
        }[]
      }
      save_ai_agent_draft: {
        Args: {
          p_agent: string
          p_channels?: string[]
          p_config?: Json
          p_org: string
          p_seen?: string
          p_version?: string
        }
        Returns: {
          version_id: string
          version_number: number
        }[]
      }
      save_ai_credential: {
        Args: {
          p_base_url: string
          p_ciphertext: string
          p_id: string
          p_label: string
          p_last4: string
          p_org: string
          p_provider: string
          p_terms_ack: boolean
        }
        Returns: string
      }
      save_business_hours: { Args: { p_days: Json; p_org: string }; Returns: undefined }
      save_notice_settings: {
        Args: { p_channel_color: boolean; p_lock_screen: string; p_org: string }
        Returns: undefined
      }
      save_professional_hours: {
        Args: { p_org: string; p_periods: Json; p_user: string }
        Returns: undefined
      }
      save_role: {
        Args: {
          p_audience: string
          p_description: string
          p_grants: Json
          p_name: string
          p_org: string
          p_role_id: string
        }
        Returns: string
      }
      save_service: {
        Args: {
          p_expected_updated_at?: string
          p_org: string
          p_packs?: Json
          p_professionals?: Json
          p_service: Json
          p_terms?: Json
          p_tiers?: Json
        }
        Returns: string
      }
      schedule_channel_pause: {
        Args: { p_ends_at: string; p_org: string; p_starts_at: string }
        Returns: string
      }
      schedule_cron: {
        Args: {
          p_contact_id?: string
          p_cron_expr?: string
          p_interval_ms?: number
          p_job_kind: string
          p_kind: string
          p_max_attempts?: number
          p_next_run_at: string
          p_org: string
          p_payload?: Json
          p_tz?: string
        }
        Returns: string
      }
      search_patient_labels: {
        Args: { p_limit?: number; p_only_holders?: boolean; p_org: string; p_query: string }
        Returns: {
          full_name: string
          id: string
          phone_last4: string
          preferred_name: string
        }[]
      }
      send_context: { Args: { p_message_id: string; p_org: string }; Returns: Json }
      service_price_list: {
        Args: { p_org: string }
        Returns: {
          cents: number
          kind: string
          min_qty: number
          months: number
          pack_id: string
          service_id: string
          user_id: string
        }[]
      }
      session_numbers: {
        Args: { p_appointment_ids: string[]; p_org: string }
        Returns: {
          appointment_id: string
          session_number: number
          session_total: number
        }[]
      }
      set_agent_clinic_key: {
        Args: { p_agent: string; p_key: string; p_on: boolean; p_org: string }
        Returns: undefined
      }
      set_ai_agent_priority: {
        Args: { p_agent: string; p_org: string; p_priority: number }
        Returns: undefined
      }
      set_ai_credential_enabled: {
        Args: { p_enabled: boolean; p_id: string; p_org: string }
        Returns: undefined
      }
      set_ai_default_model: {
        Args: { p_credential: string; p_model: string; p_org: string }
        Returns: undefined
      }
      set_ai_own_keys_first: { Args: { p_org: string; p_value: boolean }; Returns: undefined }
      set_ai_pause: {
        Args: { p_conversation_id: string; p_minutes: number; p_org: string }
        Returns: undefined
      }
      set_ai_point_model: {
        Args: { p_credential: string; p_model: string; p_org: string; p_point: string }
        Returns: undefined
      }
      set_appointment_status: {
        Args: {
          p_id: string
          p_note: string
          p_org: string
          p_reason_id: string
          p_requested_by?: string
          p_status: string
          p_waiver_note?: string
        }
        Returns: undefined
      }
      set_booking_payment: {
        Args: {
          p_forfeit: string
          p_hold_minutes: number
          p_mode: string
          p_org: string
          p_percent: number
        }
        Returns: undefined
      }
      set_cancel_deadline: { Args: { p_hours: number; p_org: string }; Returns: undefined }
      set_channel_health: {
        Args: { p_channel_id: string; p_cooldown_ms: number; p_reason: string }
        Returns: undefined
      }
      set_channel_paused: {
        Args: { p_channel_id: string; p_org: string; p_paused: boolean }
        Returns: undefined
      }
      set_channel_protection: {
        Args: { p_channel_id: string; p_org: string; p_protection: Json }
        Returns: undefined
      }
      set_channel_responsibles: {
        Args: { p_channel_id: string; p_org: string; p_user_ids: string[] }
        Returns: undefined
      }
      set_channel_restriction: {
        Args: { p_channel_id: string; p_code: string }
        Returns: undefined
      }
      set_channel_secret: {
        Args: { p_channel_id: string; p_ciphertext: string }
        Returns: undefined
      }
      set_contact_internal: {
        Args: { p_conversation: string; p_on: boolean; p_org: string }
        Returns: undefined
      }
      set_conversation_status: {
        Args: { p_conversation_id: string; p_org: string; p_resume_ai?: boolean; p_status: string }
        Returns: undefined
      }
      set_conversation_subject: {
        Args: { p_conversation_id: string; p_org: string; p_patient_id: string }
        Returns: undefined
      }
      set_disclosure_text: { Args: { p_org: string; p_text: string }; Returns: undefined }
      set_entry_reopen_days: { Args: { p_days: number; p_org: string }; Returns: undefined }
      set_guardrail_layer: {
        Args: { p_enabled: boolean; p_layer: string; p_org: string }
        Returns: undefined
      }
      set_my_membership_prefs: {
        Args: { p_agenda_color: string; p_agenda_default_view: string; p_org: string }
        Returns: undefined
      }
      set_notice_sound: { Args: { p_org: string; p_path?: string }; Returns: string }
      set_patient_next_contact: {
        Args: { p_day: string; p_org: string; p_patient_id: string }
        Returns: undefined
      }
      set_promise_limits: {
        Args: { p_max_discount_percent: number; p_min_price_cents?: number; p_org: string }
        Returns: undefined
      }
      set_service_settings: {
        Args: { p_org: string; p_sign_team_messages: boolean; p_team_send_wait_minutes: number }
        Returns: undefined
      }
      skip_import_step: { Args: { p_org: string }; Returns: undefined }
      team_add_invited: {
        Args: {
          p_collaborator_type: string
          p_email: string
          p_job_title: string
          p_message: string
          p_org: string
          p_role_id: string
        }
        Returns: string
      }
      team_cancel_invite: { Args: { p_membership_id: string; p_org: string }; Returns: undefined }
      team_check_invite: { Args: { p_email: string; p_org: string }; Returns: string }
      team_invite_kind: { Args: { p_email: string; p_org: string }; Returns: string }
      team_invite_target: {
        Args: { p_membership_id: string; p_org: string }
        Returns: {
          email: string
          message: string
          user_id: string
        }[]
      }
      team_list: {
        Args: { p_org: string }
        Returns: {
          collaborator_type: string
          email: string
          full_name: string
          invited_at: string
          job_title: string
          membership_id: string
          role_id: string
          role_name: string
          status: string
          user_id: string
        }[]
      }
      team_set_professional_info: {
        Args: {
          p_agenda_color: string
          p_council: string
          p_council_number: string
          p_membership_id: string
          p_org: string
          p_specialty: string
        }
        Returns: undefined
      }
      team_set_status: {
        Args: { p_membership_id: string; p_org: string; p_status: string }
        Returns: undefined
      }
      team_touch_invite: { Args: { p_membership_id: string; p_org: string }; Returns: undefined }
      team_update_member: {
        Args: {
          p_collaborator_type: string
          p_job_title: string
          p_membership_id: string
          p_org: string
          p_role_id: string
        }
        Returns: undefined
      }
      team_usage: {
        Args: { p_org: string }
        Returns: {
          max: number
          used: number
        }[]
      }
      turn_snapshot: { Args: { p_conversation_id: string; p_org: string }; Returns: Json }
      unlink_contact_patient: {
        Args: { p_contact_id: string; p_org: string; p_patient_id: string }
        Returns: undefined
      }
      update_agenda_blocks: {
        Args: { p_blocks: Json; p_org: string; p_series?: string }
        Returns: number
      }
      update_ai_agent: {
        Args: {
          p_agent: string
          p_archived?: boolean
          p_mode?: string
          p_name?: string
          p_org: string
          p_paused?: boolean
        }
        Returns: undefined
      }
      update_knowledge_text: {
        Args: {
          p_blob_path: string
          p_file_size: number
          p_id: string
          p_org: string
          p_seen: string
        }
        Returns: string
      }
      waha_available: { Args: Record<PropertyKey, never>; Returns: boolean }
      waha_channel_runtime: {
        Args: { p_channel_id: string }
        Returns: {
          api_key_ciphertext: string
          base_url: string
          organization_id: string
          server_id: string
          session: string
        }[]
      }
      waha_server_runtime: {
        Args: { p_server_id: string }
        Returns: {
          api_key_ciphertext: string
          base_url: string
        }[]
      }
      waha_webhook_context: {
        Args: { p_token_hash: string }
        Returns: {
          channel_id: string
          signs_webhooks: boolean
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
