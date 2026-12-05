export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          operationName?: string
          query?: string
          variables?: Json
          extensions?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      account_devices: {
        Row: {
          created_at: string
          id: string
          label: string
          last_seen_at: string | null
          revoked_at: string | null
          session_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          label: string
          last_seen_at?: string | null
          revoked_at?: string | null
          session_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_seen_at?: string | null
          revoked_at?: string | null
          session_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_devices_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      account_key_backups: {
        Row: {
          created_at: string
          credential_id_digest: string
          generation: number
          id: string
          sealed_bundle: string
          user_id: string
        }
        Insert: {
          created_at?: string
          credential_id_digest: string
          generation: number
          id?: string
          sealed_bundle: string
          user_id: string
        }
        Update: {
          created_at?: string
          credential_id_digest?: string
          generation?: number
          id?: string
          sealed_bundle?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_key_backups_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_key_backups_user_id_generation_fkey"
            columns: ["user_id", "generation"]
            isOneToOne: false
            referencedRelation: "account_keys"
            referencedColumns: ["user_id", "generation"]
          },
        ]
      }
      account_keys: {
        Row: {
          created_at: string
          encryption_public_key: string
          endorsement: string | null
          generation: number
          identity_public_key: string
          superseded_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          encryption_public_key: string
          endorsement?: string | null
          generation: number
          identity_public_key: string
          superseded_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          encryption_public_key?: string
          endorsement?: string | null
          generation?: number
          identity_public_key?: string
          superseded_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_keys_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      apple_sign_in_credentials: {
        Row: {
          apple_subject: string
          created_at: string
          refresh_token_encrypted: string
          updated_at: string
          user_id: string
        }
        Insert: {
          apple_subject: string
          created_at?: string
          refresh_token_encrypted: string
          updated_at?: string
          user_id: string
        }
        Update: {
          apple_subject?: string
          created_at?: string
          refresh_token_encrypted?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "apple_sign_in_credentials_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_room_claims: {
        Row: {
          item_id: string
          participant_id: string
          room_id: string
          ticks: number
        }
        Insert: {
          item_id: string
          participant_id: string
          room_id: string
          ticks: number
        }
        Update: {
          item_id?: string
          participant_id?: string
          room_id?: string
          ticks?: number
        }
        Relationships: [
          {
            foreignKeyName: "assignment_room_claims_room_id_item_id_fkey"
            columns: ["room_id", "item_id"]
            isOneToOne: false
            referencedRelation: "assignment_room_items"
            referencedColumns: ["room_id", "id"]
          },
          {
            foreignKeyName: "assignment_room_claims_room_id_participant_id_fkey"
            columns: ["room_id", "participant_id"]
            isOneToOne: false
            referencedRelation: "assignment_room_participants"
            referencedColumns: ["room_id", "id"]
          },
        ]
      }
      assignment_room_items: {
        Row: {
          description: string
          draft_ct: string | null
          icon: string | null
          id: string
          ordinal: number
          quantity_milliunits: number
          revision: number
          room_id: string
          total_price_cents: number
          unit_price_cents: number
        }
        Insert: {
          description: string
          draft_ct?: string | null
          icon?: string | null
          id: string
          ordinal: number
          quantity_milliunits: number
          revision?: number
          room_id: string
          total_price_cents: number
          unit_price_cents: number
        }
        Update: {
          description?: string
          draft_ct?: string | null
          icon?: string | null
          id?: string
          ordinal?: number
          quantity_milliunits?: number
          revision?: number
          room_id?: string
          total_price_cents?: number
          unit_price_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "assignment_room_items_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "assignment_rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_room_participants: {
        Row: {
          display_name: string
          expense_participant_index: number | null
          id: string
          identity_erased_at: string | null
          ledger_guest_id: string | null
          ordinal: number
          person_ct: string | null
          removed_at: string | null
          room_id: string
          user_id: string | null
        }
        Insert: {
          display_name: string
          expense_participant_index?: number | null
          id: string
          identity_erased_at?: string | null
          ledger_guest_id?: string | null
          ordinal: number
          person_ct?: string | null
          removed_at?: string | null
          room_id: string
          user_id?: string | null
        }
        Update: {
          display_name?: string
          expense_participant_index?: number | null
          id?: string
          identity_erased_at?: string | null
          ledger_guest_id?: string | null
          ordinal?: number
          person_ct?: string | null
          removed_at?: string | null
          room_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_room_participants_ledger_guest_fk"
            columns: ["ledger_guest_id"]
            isOneToOne: false
            referencedRelation: "ledger_guests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_room_participants_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "assignment_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_room_participants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      assignment_rooms: {
        Row: {
          closed_at: string | null
          created_at: string
          expense_id: string | null
          group_target: Json
          guest_keyring_ct: string | null
          guest_keyring_epoch: number | null
          header: Json
          header_ct: string | null
          host_user_id: string
          id: string
          ledger_expense_id: string | null
          revision: number
          room_key_ct: string | null
          room_key_epoch: number | null
          room_owner_key_ct: string | null
          status: string
          summary_ct: string | null
        }
        Insert: {
          closed_at?: string | null
          created_at?: string
          expense_id?: string | null
          group_target: Json
          guest_keyring_ct?: string | null
          guest_keyring_epoch?: number | null
          header: Json
          header_ct?: string | null
          host_user_id: string
          id: string
          ledger_expense_id?: string | null
          revision?: number
          room_key_ct?: string | null
          room_key_epoch?: number | null
          room_owner_key_ct?: string | null
          status?: string
          summary_ct?: string | null
        }
        Update: {
          closed_at?: string | null
          created_at?: string
          expense_id?: string | null
          group_target?: Json
          guest_keyring_ct?: string | null
          guest_keyring_epoch?: number | null
          header?: Json
          header_ct?: string | null
          host_user_id?: string
          id?: string
          ledger_expense_id?: string | null
          revision?: number
          room_key_ct?: string | null
          room_key_epoch?: number | null
          room_owner_key_ct?: string | null
          status?: string
          summary_ct?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "assignment_rooms_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "current_expense_participants"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "assignment_rooms_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "expense_participants_any_status"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "assignment_rooms_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: true
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_rooms_host_user_id_fkey"
            columns: ["host_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assignment_rooms_ledger_expense_fk"
            columns: ["ledger_expense_id"]
            isOneToOne: true
            referencedRelation: "ledger_expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_messages: {
        Row: {
          client_id: string
          commitment: string | null
          content: string | null
          created_at: string
          ct: string | null
          epoch: number | null
          erased_at: string | null
          group_id: string
          id: string
          sender_generation: number | null
          sender_id: string
          signature: string | null
        }
        Insert: {
          client_id: string
          commitment?: string | null
          content?: string | null
          created_at?: string
          ct?: string | null
          epoch?: number | null
          erased_at?: string | null
          group_id: string
          id?: string
          sender_generation?: number | null
          sender_id: string
          signature?: string | null
        }
        Update: {
          client_id?: string
          commitment?: string | null
          content?: string | null
          created_at?: string
          ct?: string | null
          epoch?: number | null
          erased_at?: string | null
          group_id?: string
          id?: string
          sender_generation?: number | null
          sender_id?: string
          signature?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chat_messages_group_epoch_fk"
            columns: ["group_id", "epoch"]
            isOneToOne: false
            referencedRelation: "group_epochs"
            referencedColumns: ["group_id", "epoch"]
          },
          {
            foreignKeyName: "chat_messages_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_messages_sender_generation_fk"
            columns: ["sender_id", "sender_generation"]
            isOneToOne: false
            referencedRelation: "account_keys"
            referencedColumns: ["user_id", "generation"]
          },
          {
            foreignKeyName: "chat_messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_reads: {
        Row: {
          group_id: string
          last_read_at: string
          last_read_message_id: string | null
          user_id: string
        }
        Insert: {
          group_id: string
          last_read_at?: string
          last_read_message_id?: string | null
          user_id: string
        }
        Update: {
          group_id?: string
          last_read_at?: string
          last_read_message_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_reads_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_reads_last_read_message_id_fkey"
            columns: ["last_read_message_id"]
            isOneToOne: false
            referencedRelation: "chat_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_reads_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      device_approval_requests: {
        Row: {
          approved_at: string | null
          approver_nonce: string | null
          cancelled_at: string | null
          commitment: string
          consumed_at: string | null
          created_at: string
          declined_at: string | null
          device_label: string
          ephemeral_public_key: string | null
          expires_at: string
          id: string
          requester_nonce: string | null
          sealed_bundle: string | null
          user_id: string
        }
        Insert: {
          approved_at?: string | null
          approver_nonce?: string | null
          cancelled_at?: string | null
          commitment: string
          consumed_at?: string | null
          created_at?: string
          declined_at?: string | null
          device_label: string
          ephemeral_public_key?: string | null
          expires_at: string
          id?: string
          requester_nonce?: string | null
          sealed_bundle?: string | null
          user_id: string
        }
        Update: {
          approved_at?: string | null
          approver_nonce?: string | null
          cancelled_at?: string | null
          commitment?: string
          consumed_at?: string | null
          created_at?: string
          declined_at?: string | null
          device_label?: string
          ephemeral_public_key?: string | null
          expires_at?: string
          id?: string
          requester_nonce?: string | null
          sealed_bundle?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "device_approval_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      dm_opt_outs: {
        Row: {
          created_at: string
          other_user_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          other_user_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          other_user_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "dm_opt_outs_other_user_id_fkey"
            columns: ["other_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "dm_opt_outs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      expense_versions: {
        Row: {
          author_id: string
          change_summary: Json | null
          created_at: string
          expense_id: string
          expense_type: Database["public"]["Enums"]["expense_type"]
          fixed_fee_cents: number
          merchant_name: string | null
          occurred_on: string
          payload: Json
          service_fee_bps: number
          title: string
          total_cents: number
          version_no: number
        }
        Insert: {
          author_id: string
          change_summary?: Json | null
          created_at?: string
          expense_id: string
          expense_type: Database["public"]["Enums"]["expense_type"]
          fixed_fee_cents?: number
          merchant_name?: string | null
          occurred_on: string
          payload: Json
          service_fee_bps?: number
          title: string
          total_cents: number
          version_no: number
        }
        Update: {
          author_id?: string
          change_summary?: Json | null
          created_at?: string
          expense_id?: string
          expense_type?: Database["public"]["Enums"]["expense_type"]
          fixed_fee_cents?: number
          merchant_name?: string | null
          occurred_on?: string
          payload?: Json
          service_fee_bps?: number
          title?: string
          total_cents?: number
          version_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "expense_versions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expense_versions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "current_expense_participants"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "expense_versions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expense_participants_any_status"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "expense_versions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          chave_acesso: string | null
          client_id: string
          created_at: string
          creator_id: string
          current_version_no: number
          declined_user_ids: string[]
          deleted_at: string | null
          deleted_by: string | null
          group_id: string
          id: string
          status: Database["public"]["Enums"]["expense_status"]
        }
        Insert: {
          chave_acesso?: string | null
          client_id: string
          created_at?: string
          creator_id: string
          current_version_no?: number
          declined_user_ids?: string[]
          deleted_at?: string | null
          deleted_by?: string | null
          group_id: string
          id?: string
          status?: Database["public"]["Enums"]["expense_status"]
        }
        Update: {
          chave_acesso?: string | null
          client_id?: string
          created_at?: string
          creator_id?: string
          current_version_no?: number
          declined_user_ids?: string[]
          deleted_at?: string | null
          deleted_by?: string | null
          group_id?: string
          id?: string
          status?: Database["public"]["Enums"]["expense_status"]
        }
        Relationships: [
          {
            foreignKeyName: "expenses_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_current_version_fk"
            columns: ["id", "current_version_no"]
            isOneToOne: false
            referencedRelation: "expense_versions"
            referencedColumns: ["expense_id", "version_no"]
          },
          {
            foreignKeyName: "expenses_deleted_by_fkey"
            columns: ["deleted_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "expenses_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_balances: {
        Row: {
          group_id: string
          kind: Database["public"]["Enums"]["participant_kind"]
          net_cents: number
          participant_id: string
        }
        Insert: {
          group_id: string
          kind: Database["public"]["Enums"]["participant_kind"]
          net_cents: number
          participant_id: string
        }
        Update: {
          group_id?: string
          kind?: Database["public"]["Enums"]["participant_kind"]
          net_cents?: number
          participant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_balances_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_epochs: {
        Row: {
          commitment: string
          created_at: string
          created_by: string
          creator_generation: number
          epoch: number
          group_id: string
          signature: string
        }
        Insert: {
          commitment: string
          created_at?: string
          created_by: string
          creator_generation: number
          epoch: number
          group_id: string
          signature: string
        }
        Update: {
          commitment?: string
          created_at?: string
          created_by?: string
          creator_generation?: number
          epoch?: number
          group_id?: string
          signature?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_epochs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_epochs_creator_key_fk"
            columns: ["created_by", "creator_generation"]
            isOneToOne: false
            referencedRelation: "account_keys"
            referencedColumns: ["user_id", "generation"]
          },
          {
            foreignKeyName: "group_epochs_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_events: {
        Row: {
          actor_id: string | null
          created_at: string
          expense_id: string | null
          group_id: string
          id: number
          kind: Database["public"]["Enums"]["event_kind"]
          ledger_expense_id: string | null
          ledger_seq: number | null
          ledger_settlement_id: string | null
          notified_at: string | null
          payload: Json
          settlement_id: string | null
          subject_user_id: string | null
        }
        Insert: {
          actor_id?: string | null
          created_at?: string
          expense_id?: string | null
          group_id: string
          id?: never
          kind: Database["public"]["Enums"]["event_kind"]
          ledger_expense_id?: string | null
          ledger_seq?: number | null
          ledger_settlement_id?: string | null
          notified_at?: string | null
          payload?: Json
          settlement_id?: string | null
          subject_user_id?: string | null
        }
        Update: {
          actor_id?: string | null
          created_at?: string
          expense_id?: string | null
          group_id?: string
          id?: never
          kind?: Database["public"]["Enums"]["event_kind"]
          ledger_expense_id?: string | null
          ledger_seq?: number | null
          ledger_settlement_id?: string | null
          notified_at?: string | null
          payload?: Json
          settlement_id?: string | null
          subject_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_events_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "current_expense_participants"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "group_events_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expense_participants_any_status"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "group_events_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_ledger_expense_fk"
            columns: ["ledger_expense_id"]
            isOneToOne: false
            referencedRelation: "ledger_expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_ledger_settlement_fk"
            columns: ["ledger_settlement_id"]
            isOneToOne: false
            referencedRelation: "ledger_settlements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_settlement_id_fkey"
            columns: ["settlement_id"]
            isOneToOne: false
            referencedRelation: "settlements"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_events_subject_user_id_fkey"
            columns: ["subject_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      group_id_reservations: {
        Row: {
          group_id: string
          reserved_at: string
        }
        Insert: {
          group_id: string
          reserved_at?: string
        }
        Update: {
          group_id?: string
          reserved_at?: string
        }
        Relationships: []
      }
      group_invite_links: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string | null
          group_id: string
          id: string
          is_active: boolean
          max_uses: number | null
          profile_preview_ct: string | null
          profile_preview_epoch: number | null
          profile_preview_revision: number | null
          sealed_keyring: string | null
          token: string
          use_count: number
        }
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string | null
          group_id: string
          id?: string
          is_active?: boolean
          max_uses?: number | null
          profile_preview_ct?: string | null
          profile_preview_epoch?: number | null
          profile_preview_revision?: number | null
          sealed_keyring?: string | null
          token: string
          use_count?: number
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string | null
          group_id?: string
          id?: string
          is_active?: boolean
          max_uses?: number | null
          profile_preview_ct?: string | null
          profile_preview_epoch?: number | null
          profile_preview_revision?: number | null
          sealed_keyring?: string | null
          token?: string
          use_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "group_invite_links_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_invite_links_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_member_departures: {
        Row: {
          departed_at: string
          group_id: string
          user_id: string
        }
        Insert: {
          departed_at?: string
          group_id: string
          user_id: string
        }
        Update: {
          departed_at?: string
          group_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_member_departures_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_member_departures_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      group_member_exclusions: {
        Row: {
          excluded_at: string
          excluded_by: string
          group_id: string
          user_id: string
        }
        Insert: {
          excluded_at?: string
          excluded_by: string
          group_id: string
          user_id: string
        }
        Update: {
          excluded_at?: string
          excluded_by?: string
          group_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_member_exclusions_excluded_by_fkey"
            columns: ["excluded_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_member_exclusions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_member_exclusions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      group_member_pix: {
        Row: {
          ct: string
          epoch: number
          group_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          ct: string
          epoch: number
          group_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          ct?: string
          epoch?: number
          group_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_member_pix_group_id_epoch_fkey"
            columns: ["group_id", "epoch"]
            isOneToOne: false
            referencedRelation: "group_epochs"
            referencedColumns: ["group_id", "epoch"]
          },
          {
            foreignKeyName: "group_member_pix_group_id_user_id_fkey"
            columns: ["group_id", "user_id"]
            isOneToOne: true
            referencedRelation: "group_members"
            referencedColumns: ["group_id", "user_id"]
          },
        ]
      }
      group_members: {
        Row: {
          accepted_at: string | null
          archived_at: string | null
          created_at: string
          group_id: string
          invited_by: string | null
          status: Database["public"]["Enums"]["member_status"]
          user_id: string
        }
        Insert: {
          accepted_at?: string | null
          archived_at?: string | null
          created_at?: string
          group_id: string
          invited_by?: string | null
          status?: Database["public"]["Enums"]["member_status"]
          user_id: string
        }
        Update: {
          accepted_at?: string | null
          archived_at?: string | null
          created_at?: string
          group_id?: string
          invited_by?: string | null
          status?: Database["public"]["Enums"]["member_status"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      groups: {
        Row: {
          avatar_emoji: string | null
          avatar_photo_id: string | null
          created_at: string
          creator_id: string
          current_epoch: number | null
          dm_closed_at: string | null
          dm_user_a: string | null
          dm_user_b: string | null
          financial_history_shared_at: string | null
          id: string
          kind: Database["public"]["Enums"]["group_kind"]
          ledger_version: number
          name: string
          profile_create_digest: string | null
          profile_ct: string | null
          profile_epoch: number | null
          profile_photo_ct: string | null
          profile_photo_id: string | null
          profile_revision: number | null
          rotation_required_at: string | null
        }
        Insert: {
          avatar_emoji?: string | null
          avatar_photo_id?: string | null
          created_at?: string
          creator_id: string
          current_epoch?: number | null
          dm_closed_at?: string | null
          dm_user_a?: string | null
          dm_user_b?: string | null
          financial_history_shared_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["group_kind"]
          ledger_version?: number
          name: string
          profile_create_digest?: string | null
          profile_ct?: string | null
          profile_epoch?: number | null
          profile_photo_ct?: string | null
          profile_photo_id?: string | null
          profile_revision?: number | null
          rotation_required_at?: string | null
        }
        Update: {
          avatar_emoji?: string | null
          avatar_photo_id?: string | null
          created_at?: string
          creator_id?: string
          current_epoch?: number | null
          dm_closed_at?: string | null
          dm_user_a?: string | null
          dm_user_b?: string | null
          financial_history_shared_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["group_kind"]
          ledger_version?: number
          name?: string
          profile_create_digest?: string | null
          profile_ct?: string | null
          profile_epoch?: number | null
          profile_photo_ct?: string | null
          profile_photo_id?: string | null
          profile_revision?: number | null
          rotation_required_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_dm_user_a_fkey"
            columns: ["dm_user_a"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_dm_user_b_fkey"
            columns: ["dm_user_b"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_profile_epoch_fkey"
            columns: ["id", "profile_epoch"]
            isOneToOne: false
            referencedRelation: "group_epochs"
            referencedColumns: ["group_id", "epoch"]
          },
        ]
      }
      guests: {
        Row: {
          claimed_at: string | null
          claimed_by: string | null
          claimed_version_no: number | null
          created_at: string
          display_name: string
          expense_id: string
          id: string
        }
        Insert: {
          claimed_at?: string | null
          claimed_by?: string | null
          claimed_version_no?: number | null
          created_at?: string
          display_name: string
          expense_id: string
          id?: string
        }
        Update: {
          claimed_at?: string | null
          claimed_by?: string | null
          claimed_version_no?: number | null
          created_at?: string
          display_name?: string
          expense_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guests_claimed_by_fkey"
            columns: ["claimed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "guests_claimed_version_fk"
            columns: ["expense_id", "claimed_version_no"]
            isOneToOne: false
            referencedRelation: "expense_versions"
            referencedColumns: ["expense_id", "version_no"]
          },
          {
            foreignKeyName: "guests_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "current_expense_participants"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "guests_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expense_participants_any_status"
            referencedColumns: ["expense_id"]
          },
          {
            foreignKeyName: "guests_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "expenses"
            referencedColumns: ["id"]
          },
        ]
      }
      keyring_discards: {
        Row: {
          created_at: string
          fulfilled_by: string
          generation: number
          group_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          fulfilled_by: string
          generation: number
          group_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          fulfilled_by?: string
          generation?: number
          group_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "keyring_discards_fulfilled_by_fkey"
            columns: ["fulfilled_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "keyring_discards_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "keyring_discards_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      keyring_wraps: {
        Row: {
          created_at: string
          created_by: string
          epoch: number
          group_id: string
          recipient_generation: number
          recipient_id: string
          sealed: string
        }
        Insert: {
          created_at?: string
          created_by: string
          epoch: number
          group_id: string
          recipient_generation: number
          recipient_id: string
          sealed: string
        }
        Update: {
          created_at?: string
          created_by?: string
          epoch?: number
          group_id?: string
          recipient_generation?: number
          recipient_id?: string
          sealed?: string
        }
        Relationships: [
          {
            foreignKeyName: "keyring_wraps_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "keyring_wraps_group_id_epoch_fkey"
            columns: ["group_id", "epoch"]
            isOneToOne: false
            referencedRelation: "group_epochs"
            referencedColumns: ["group_id", "epoch"]
          },
          {
            foreignKeyName: "keyring_wraps_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "keyring_wraps_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "keyring_wraps_recipient_id_recipient_generation_fkey"
            columns: ["recipient_id", "recipient_generation"]
            isOneToOne: false
            referencedRelation: "account_keys"
            referencedColumns: ["user_id", "generation"]
          },
        ]
      }
      ledger_expense_versions: {
        Row: {
          author_generation: number
          author_id: string
          content_ct: string
          content_hash: string | null
          created_at: string
          epoch: number
          expense_id: string
          group_id: string
          guest_ids: string[]
          lifecycle: Database["public"]["Enums"]["expense_status"]
          money_ct: string
          participant_user_ids: string[]
          prev_hash: string
          room_bill_ct: string | null
          schema_version: number
          seq: number
          signature: string
          version_hash: string
          version_no: number
        }
        Insert: {
          author_generation: number
          author_id: string
          content_ct: string
          content_hash?: string | null
          created_at?: string
          epoch: number
          expense_id: string
          group_id: string
          guest_ids?: string[]
          lifecycle: Database["public"]["Enums"]["expense_status"]
          money_ct: string
          participant_user_ids: string[]
          prev_hash: string
          room_bill_ct?: string | null
          schema_version: number
          seq: number
          signature: string
          version_hash: string
          version_no: number
        }
        Update: {
          author_generation?: number
          author_id?: string
          content_ct?: string
          content_hash?: string | null
          created_at?: string
          epoch?: number
          expense_id?: string
          group_id?: string
          guest_ids?: string[]
          lifecycle?: Database["public"]["Enums"]["expense_status"]
          money_ct?: string
          participant_user_ids?: string[]
          prev_hash?: string
          room_bill_ct?: string | null
          schema_version?: number
          seq?: number
          signature?: string
          version_hash?: string
          version_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "ledger_expense_versions_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_expense_versions_expense_id_fkey"
            columns: ["expense_id"]
            isOneToOne: false
            referencedRelation: "ledger_expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_expense_versions_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_expenses: {
        Row: {
          client_id: string
          created_at: string
          creator_id: string
          current_version_no: number
          deleted_at: string | null
          group_id: string
          id: string
          receipt_digest: string | null
          status: Database["public"]["Enums"]["expense_status"]
        }
        Insert: {
          client_id: string
          created_at?: string
          creator_id: string
          current_version_no: number
          deleted_at?: string | null
          group_id: string
          id: string
          receipt_digest?: string | null
          status: Database["public"]["Enums"]["expense_status"]
        }
        Update: {
          client_id?: string
          created_at?: string
          creator_id?: string
          current_version_no?: number
          deleted_at?: string | null
          group_id?: string
          id?: string
          receipt_digest?: string | null
          status?: Database["public"]["Enums"]["expense_status"]
        }
        Relationships: [
          {
            foreignKeyName: "ledger_expenses_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_expenses_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_guests: {
        Row: {
          claimed_at: string | null
          claimed_by: string | null
          claimed_seq: number | null
          created_at: string
          created_in_expense_id: string
          group_id: string
          id: string
        }
        Insert: {
          claimed_at?: string | null
          claimed_by?: string | null
          claimed_seq?: number | null
          created_at?: string
          created_in_expense_id: string
          group_id: string
          id: string
        }
        Update: {
          claimed_at?: string | null
          claimed_by?: string | null
          claimed_seq?: number | null
          created_at?: string
          created_in_expense_id?: string
          group_id?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ledger_guests_claimed_by_fkey"
            columns: ["claimed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_guests_created_in_expense_id_fkey"
            columns: ["created_in_expense_id"]
            isOneToOne: false
            referencedRelation: "ledger_expenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_guests_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_membership_facts: {
        Row: {
          change: string
          created_at: string
          group_id: string
          seq: number
          user_id: string
        }
        Insert: {
          change: string
          created_at?: string
          group_id: string
          seq: number
          user_id: string
        }
        Update: {
          change?: string
          created_at?: string
          group_id?: string
          seq?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ledger_membership_facts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      ledger_settlements: {
        Row: {
          allow_overpay: boolean
          author_generation: number
          author_id: string
          created_at: string
          epoch: number
          from_id: string
          from_kind: Database["public"]["Enums"]["participant_kind"]
          group_id: string
          id: string
          money_ct: string
          operation_id: string
          schema_version: number
          seq: number
          signature: string
          to_user_id: string
          void_author_generation: number | null
          void_author_id: string | null
          void_seq: number | null
          void_signature: string | null
          voided_at: string | null
        }
        Insert: {
          allow_overpay: boolean
          author_generation: number
          author_id: string
          created_at?: string
          epoch: number
          from_id: string
          from_kind: Database["public"]["Enums"]["participant_kind"]
          group_id: string
          id: string
          money_ct: string
          operation_id: string
          schema_version: number
          seq: number
          signature: string
          to_user_id: string
          void_author_generation?: number | null
          void_author_id?: string | null
          void_seq?: number | null
          void_signature?: string | null
          voided_at?: string | null
        }
        Update: {
          allow_overpay?: boolean
          author_generation?: number
          author_id?: string
          created_at?: string
          epoch?: number
          from_id?: string
          from_kind?: Database["public"]["Enums"]["participant_kind"]
          group_id?: string
          id?: string
          money_ct?: string
          operation_id?: string
          schema_version?: number
          seq?: number
          signature?: string
          to_user_id?: string
          void_author_generation?: number | null
          void_author_id?: string | null
          void_seq?: number | null
          void_signature?: string | null
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ledger_settlements_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_settlements_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_settlements_to_user_id_fkey"
            columns: ["to_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ledger_settlements_void_author_id_fkey"
            columns: ["void_author_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          channel: string
          created_at: string
          endpoint_digest: string
          id: string
          subscription_encrypted: string
          updated_at: string
          user_id: string
        }
        Insert: {
          channel: string
          created_at?: string
          endpoint_digest: string
          id?: string
          subscription_encrypted: string
          updated_at?: string
          user_id: string
        }
        Update: {
          channel?: string
          created_at?: string
          endpoint_digest?: string
          id?: string
          subscription_encrypted?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_counters: {
        Row: {
          bucket: string
          count: number
          subject: string
          window_start: string
        }
        Insert: {
          bucket: string
          count: number
          subject: string
          window_start: string
        }
        Update: {
          bucket?: string
          count?: number
          subject?: string
          window_start?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          created_at: string
          details: string | null
          group_id: string | null
          id: string
          message_id: string | null
          message_snapshot: string | null
          notified_at: string | null
          reason: Database["public"]["Enums"]["report_reason"]
          reporter_id: string
          resolution_note: string | null
          resolved_at: string | null
          status: Database["public"]["Enums"]["report_status"]
          target_user_id: string
        }
        Insert: {
          created_at?: string
          details?: string | null
          group_id?: string | null
          id?: string
          message_id?: string | null
          message_snapshot?: string | null
          notified_at?: string | null
          reason: Database["public"]["Enums"]["report_reason"]
          reporter_id: string
          resolution_note?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["report_status"]
          target_user_id: string
        }
        Update: {
          created_at?: string
          details?: string | null
          group_id?: string | null
          id?: string
          message_id?: string | null
          message_snapshot?: string | null
          notified_at?: string | null
          reason?: Database["public"]["Enums"]["report_reason"]
          reporter_id?: string
          resolution_note?: string | null
          resolved_at?: string | null
          status?: Database["public"]["Enums"]["report_status"]
          target_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_group_fk"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reporter_fk"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_target_fk"
            columns: ["target_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      settlements: {
        Row: {
          amount_cents: number
          confirmed_at: string | null
          created_at: string
          created_by: string
          from_user_id: string
          group_id: string
          id: string
          operation_id: string
          status: Database["public"]["Enums"]["settlement_status"]
          to_user_id: string
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          amount_cents: number
          confirmed_at?: string | null
          created_at?: string
          created_by: string
          from_user_id: string
          group_id: string
          id?: string
          operation_id: string
          status?: Database["public"]["Enums"]["settlement_status"]
          to_user_id: string
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          amount_cents?: number
          confirmed_at?: string | null
          created_at?: string
          created_by?: string
          from_user_id?: string
          group_id?: string
          id?: string
          operation_id?: string
          status?: Database["public"]["Enums"]["settlement_status"]
          to_user_id?: string
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "settlements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_from_user_id_fkey"
            columns: ["from_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_to_user_id_fkey"
            columns: ["to_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "settlements_voided_by_fkey"
            columns: ["voided_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      user_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          avatar_url: string | null
          created_at: string
          deleted_at: string | null
          email: string
          handle: string
          id: string
          is_bot: boolean
          name: string
          notification_preferences: Json
          onboarded: boolean
          pix_ct: string | null
          pix_key_encrypted: string | null
          pix_key_hint: string | null
          pix_key_type: Database["public"]["Enums"]["pix_key_type"] | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          email: string
          handle: string
          id: string
          is_bot?: boolean
          name: string
          notification_preferences?: Json
          onboarded?: boolean
          pix_ct?: string | null
          pix_key_encrypted?: string | null
          pix_key_hint?: string | null
          pix_key_type?: Database["public"]["Enums"]["pix_key_type"] | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string
          handle?: string
          id?: string
          is_bot?: boolean
          name?: string
          notification_preferences?: Json
          onboarded?: boolean
          pix_ct?: string | null
          pix_key_encrypted?: string | null
          pix_key_hint?: string | null
          pix_key_type?: Database["public"]["Enums"]["pix_key_type"] | null
          updated_at?: string
        }
        Relationships: []
      }
      vendor_charges: {
        Row: {
          account_generation: number | null
          amount_cents: number
          confirmed_at: string | null
          created_at: string
          ct: string | null
          description: string | null
          id: string
          status: string
          user_id: string
        }
        Insert: {
          account_generation?: number | null
          amount_cents: number
          confirmed_at?: string | null
          created_at?: string
          ct?: string | null
          description?: string | null
          id?: string
          status?: string
          user_id: string
        }
        Update: {
          account_generation?: number | null
          amount_cents?: number
          confirmed_at?: string | null
          created_at?: string
          ct?: string | null
          description?: string | null
          id?: string
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "vendor_charges_account_generation_fk"
            columns: ["user_id", "account_generation"]
            isOneToOne: false
            referencedRelation: "account_keys"
            referencedColumns: ["user_id", "generation"]
          },
          {
            foreignKeyName: "vendor_charges_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      current_expense_participants: {
        Row: {
          expense_id: string | null
          guest_id: string | null
          kind: Database["public"]["Enums"]["participant_kind"] | null
          paid_cents: number | null
          participant_index: number | null
          share_cents: number | null
          user_id: string | null
        }
        Relationships: []
      }
      expense_participants_any_status: {
        Row: {
          expense_id: string | null
          guest_id: string | null
          kind: Database["public"]["Enums"]["participant_kind"] | null
          paid_cents: number | null
          participant_index: number | null
          share_cents: number | null
          user_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      accept_invitation: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      announce_assignment_room: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      append_expense_version: {
        Args: {
          p_group_id: string
          p_expense_id: string
          p_version_no: number
          p_epoch: number
          p_author_generation: number
          p_schema_version: number
          p_lifecycle: Database["public"]["Enums"]["expense_status"]
          p_participant_user_ids: string[]
          p_money_ct: string
          p_content_ct: string
          p_prev_hash: string
          p_signature: string
          p_version_hash: string
          p_guest_ids: string[]
          p_client_id?: string
          p_expected_version_no?: number
          p_receipt_digest?: string
        }
        Returns: Json
      }
      append_ledger_expense_version: {
        Args: {
          p_group_id: string
          p_expense_id: string
          p_version_no: number
          p_epoch: number
          p_author_generation: number
          p_schema_version: number
          p_lifecycle: Database["public"]["Enums"]["expense_status"]
          p_participant_user_ids: string[]
          p_money_ct: string
          p_content_ct: string
          p_prev_hash: string
          p_signature: string
          p_version_hash: string
          p_guest_ids: string[]
          p_client_id?: string
          p_expected_version_no?: number
          p_receipt_digest?: string
          p_assignment_room_id?: string
          p_room_bill_ct?: string
        }
        Returns: Json
      }
      append_room_expense_version: {
        Args: {
          p_room_id: string
          p_version: Json
          p_room_bill_ct: string
        }
        Returns: Json
      }
      append_settlement: {
        Args: {
          p_group_id: string
          p_settlement_id: string
          p_operation_id: string
          p_from_kind: Database["public"]["Enums"]["participant_kind"]
          p_from_id: string
          p_to_user_id: string
          p_epoch: number
          p_author_generation: number
          p_schema_version: number
          p_money_ct: string
          p_signature: string
          p_allow_overpay: boolean
        }
        Returns: Json
      }
      append_settlement_void: {
        Args: {
          p_settlement_id: string
          p_author_generation: number
          p_signature: string
        }
        Returns: Json
      }
      archive_group: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      assert_dm_open: {
        Args: {
          p_group_id: string
        }
        Returns: undefined
      }
      assert_dm_pair_allowed: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      assert_epoch_proof_creator: {
        Args: {
          p_actor: string
          p_commitment: string
          p_signature: string
          p_creator_generation: number
        }
        Returns: undefined
      }
      assert_keyring_wraps_complete: {
        Args: {
          p_group_id: string
          p_epoch: number
          p_wraps: Json
        }
        Returns: number
      }
      assert_live_device_session: {
        Args: {
          p_user_id: string
        }
        Returns: undefined
      }
      assert_member: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      assert_member_or_invited: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      assert_user_contact_allowed: {
        Args: {
          p_actor: string
          p_other: string
        }
        Returns: undefined
      }
      assignment_room_bill_breakdown: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      assignment_room_expense_payload: {
        Args: {
          p_room_id: string
          p_group_id: string
          p_payers: Json
        }
        Returns: Json
      }
      assignment_room_summary_json: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      assignment_room_topic_allowed: {
        Args: {
          p_topic: string
        }
        Returns: boolean
      }
      assignment_room_view: {
        Args: {
          p_room_id: string
          p_self_participant_id: string
          p_host: boolean
        }
        Returns: Json
      }
      block_user: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      bootstrap: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      bootstrap_ledger: {
        Args: {
          p_chat_version: number
        }
        Returns: Json
      }
      bootstrap_overview: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      bootstrap_overview_v2: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      broadcast_assignment_room: {
        Args: {
          p_room_id: string
          p_event?: string
          p_topic?: string
        }
        Returns: undefined
      }
      broadcast_group: {
        Args: {
          p_group_id: string
          p_ledger_version: number
          p_event_id: number
        }
        Returns: undefined
      }
      broadcast_user: {
        Args: {
          p_user_id: string
          p_group_id: string
        }
        Returns: undefined
      }
      broadcast_user_event: {
        Args: {
          p_user_id: string
          p_event: string
          p_payload: Json
        }
        Returns: undefined
      }
      cancel_assignment_room: {
        Args: {
          p_room_id: string
          p_expected_revision: number
        }
        Returns: Json
      }
      cancel_device_approval: {
        Args: {
          p_request_id: string
        }
        Returns: undefined
      }
      cancel_vendor_charge:
        | {
            Args: {
              p_charge_id: string
            }
            Returns: undefined
          }
        | {
            Args: {
              p_charge_id: string
              p_wire_version: number
            }
            Returns: undefined
          }
      claim_assignment_room_guest: {
        Args: {
          p_room_id: string
          p_member_token: string
        }
        Returns: Json
      }
      claim_guest: {
        Args: {
          p_token: string
        }
        Returns: Json
      }
      claim_guest_participant: {
        Args: {
          p_guest_id: string
        }
        Returns: Json
      }
      claim_ledger_guest_participant: {
        Args: {
          p_guest_id: string
        }
        Returns: Json
      }
      claim_push_subscription: {
        Args: {
          p_user_id: string
          p_channel: string
          p_endpoint_digest: string
          p_subscription_encrypted: string
        }
        Returns: Json
      }
      cleanup_expired_rate_limit_counters: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      close_assignment_room: {
        Args: {
          p_room_id: string
          p_expected_revision: number
        }
        Returns: Json
      }
      complete_keyed_onboarding: {
        Args: {
          p_handle: string
          p_name: string
          p_pix_ct: string
        }
        Returns: Json
      }
      complete_onboarding: {
        Args: {
          p_handle: string
          p_name: string
          p_pix_key_encrypted: string
          p_pix_key_hint: string
          p_pix_key_type: Database["public"]["Enums"]["pix_key_type"]
        }
        Returns: Json
      }
      confirm_vendor_charge:
        | {
            Args: {
              p_charge_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_charge_id: string
              p_wire_version: number
            }
            Returns: Json
          }
      consume_ai_request: {
        Args: {
          p_user_id: string
        }
        Returns: boolean
      }
      consume_device_approval: {
        Args: {
          p_request_id: string
        }
        Returns: Json
      }
      create_assignment_room: {
        Args: {
          p_room_id: string
          p_group_target: Json
          p_header: Json
          p_items: Json
          p_participants: Json
          p_join_token: string
        }
        Returns: Json
      }
      create_device_approval_request: {
        Args: {
          p_device_label: string
          p_commitment: string
        }
        Returns: Json
      }
      create_expense: {
        Args: {
          p_client_id: string
          p_group_id: string
          p_occurred_on: string
          p_title: string
          p_merchant_name: string
          p_expense_type: Database["public"]["Enums"]["expense_type"]
          p_total_cents: number
          p_service_fee_bps: number
          p_fixed_fee_cents: number
          p_payload: Json
          p_chave_acesso?: string
        }
        Returns: Json
      }
      create_expense_with_group: {
        Args: {
          p_client_id: string
          p_group_name: string
          p_member_ids: string[]
          p_occurred_on: string
          p_title: string
          p_merchant_name: string
          p_expense_type: Database["public"]["Enums"]["expense_type"]
          p_total_cents: number
          p_service_fee_bps: number
          p_fixed_fee_cents: number
          p_payload: Json
          p_chave_acesso?: string
        }
        Returns: Json
      }
      create_group:
        | {
            Args: {
              p_group_id: string
              p_profile_ct: string
              p_member_ids: string[]
              p_wraps: Json
              p_commitment: string
              p_signature: string
              p_creator_generation: number
            }
            Returns: Json
          }
        | {
            Args: {
              p_name: string
              p_member_ids: string[]
            }
            Returns: Json
          }
      create_guest_claim_token: {
        Args: {
          p_guest_id: string
        }
        Returns: Json
      }
      create_invite_link:
        | {
            Args: {
              p_group_id: string
              p_expires_at?: string
              p_max_uses?: number
            }
            Returns: Json
          }
        | {
            Args: {
              p_group_id: string
              p_sealed_keyring: string
              p_profile_preview_ct: string
              p_profile_epoch: number
              p_profile_revision: number
              p_expires_at?: string
              p_max_uses?: number
            }
            Returns: Json
          }
      create_keyed_assignment_room: {
        Args: {
          p_room_id: string
          p_group_target: Json
          p_header_ct: string
          p_summary_ct: string
          p_items: Json
          p_participants: Json
          p_join_token: string
          p_room_owner_key_ct: string
          p_group_room_key: Json
        }
        Returns: Json
      }
      current_user_id: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      current_user_is_active: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      current_user_is_member: {
        Args: {
          p_group_id: string
        }
        Returns: boolean
      }
      deactivate_invite_link: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      decline_device_approval: {
        Args: {
          p_request_id: string
        }
        Returns: undefined
      }
      decline_invitation: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      delete_account: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      delete_account_key_backup: {
        Args: {
          p_id: string
        }
        Returns: undefined
      }
      delete_apple_credential: {
        Args: {
          p_user_id: string
        }
        Returns: undefined
      }
      delete_expense: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      delete_group: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      discard_my_wraps: {
        Args: {
          p_group_id: string
        }
        Returns: undefined
      }
      edit_expense: {
        Args: {
          p_expense_id: string
          p_expected_version_no: number
          p_occurred_on: string
          p_title: string
          p_merchant_name: string
          p_expense_type: Database["public"]["Enums"]["expense_type"]
          p_total_cents: number
          p_service_fee_bps: number
          p_fixed_fee_cents: number
          p_payload: Json
        }
        Returns: Json
      }
      effective_expense_payload: {
        Args: {
          p_expense_id: string
          p_version_no: number
        }
        Returns: Json
      }
      emit_event: {
        Args: {
          p_group_id: string
          p_kind: Database["public"]["Enums"]["event_kind"]
          p_actor: string
          p_expense_id?: string
          p_settlement_id?: string
          p_subject_user_id?: string
          p_payload?: Json
        }
        Returns: number
      }
      emit_ledger_event: {
        Args: {
          p_group_id: string
          p_kind: Database["public"]["Enums"]["event_kind"]
          p_actor: string
          p_subject_user_id?: string
          p_payload?: Json
        }
        Returns: number
      }
      enter_group_assignment_room:
        | {
            Args: {
              p_room_id: string
              p_member_token: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_room_id: string
              p_member_token: string
              p_participant_id: string
              p_person_ct: string
            }
            Returns: Json
          }
      erase_chat_message: {
        Args: {
          p_message_id: string
        }
        Returns: Json
      }
      erase_chat_message_content: {
        Args: {
          p_message_id: string
        }
        Returns: Json
      }
      erase_room_participant_identity: {
        Args: {
          p_user_id: string
        }
        Returns: undefined
      }
      expense_change_summary: {
        Args: {
          p_expense_id: string
          p_from: number
          p_to: number
        }
        Returns: Json
      }
      finalize_assignment_room:
        | {
            Args: {
              p_room_id: string
              p_expected_revision: number
              p_ledger: Json
              p_group_keyring: Json
              p_invitee_wraps: Json
              p_guest_keyring: Json
              p_bindings: Json
              p_new_group_profile_ct?: string
              p_new_group_room_key?: Json
            }
            Returns: Json
          }
        | {
            Args: {
              p_room_id: string
              p_expected_revision: number
              p_payload: Json
            }
            Returns: Json
          }
      flag_group_keyring_rotation: {
        Args: {
          p_group_id: string
        }
        Returns: undefined
      }
      fulfill_device_approval: {
        Args: {
          p_request_id: string
          p_sealed_bundle: string
          p_account_generation: number
        }
        Returns: undefined
      }
      fulfill_reshare: {
        Args: {
          p_group_id: string
          p_user_id: string
          p_generation: number
          p_wraps: Json
        }
        Returns: undefined
      }
      get_account_keys: {
        Args: {
          p_user_ids: string[]
        }
        Returns: Json
      }
      get_activity: {
        Args: {
          p_before_id: number
          p_limit?: number
        }
        Returns: Json
      }
      get_assignment_room: {
        Args: {
          p_room_id: string
          p_member_token: string
        }
        Returns: Json
      }
      get_assignment_room_completion: {
        Args: {
          p_room_id: string
          p_member_token?: string
        }
        Returns: Json
      }
      get_assignment_room_initial_bill: {
        Args: {
          p_room_id: string
        }
        Returns: string
      }
      get_assignment_room_key: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      get_assignment_room_ledger_completion: {
        Args: {
          p_room_id: string
          p_member_token?: string
        }
        Returns: Json
      }
      get_conversation: {
        Args: {
          p_group_id: string
          p_message_before_created_at?: string
          p_message_before_id?: string
          p_event_before_created_at?: string
          p_event_before_id?: number
          p_limit?: number
        }
        Returns: Json
      }
      get_conversation_v2: {
        Args: {
          p_group_id: string
          p_message_before_created_at?: string
          p_message_before_id?: string
          p_event_before_created_at?: string
          p_event_before_id?: number
          p_limit?: number
        }
        Returns: Json
      }
      get_device_approval: {
        Args: {
          p_request_id: string
        }
        Returns: Json
      }
      get_expense: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      get_expense_content_versions: {
        Args: {
          p_group_id: string
          p_versions: Json
        }
        Returns: Json
      }
      get_expense_contents: {
        Args: {
          p_group_id: string
          p_before_created_at?: string
          p_before_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      get_expense_context: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      get_expense_history: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      get_group: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      get_group_avatar: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      get_group_expenses: {
        Args: {
          p_group_id: string
          p_before_created_at?: string
          p_before_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      get_group_keyring_state: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      get_group_ledger_metadata: {
        Args: {
          p_group_id: string
          p_chat_version: number
        }
        Returns: Json
      }
      get_group_overview: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      get_group_overview_v2: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      get_group_pix: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: Json
      }
      get_group_profile_photo: {
        Args: {
          p_group_id: string
          p_photo_id: string
        }
        Returns: string
      }
      get_ledger_activity: {
        Args: {
          p_before_id: number
          p_limit?: number
        }
        Returns: Json
      }
      get_ledger_conversation: {
        Args: {
          p_group_id: string
          p_message_before_created_at: string
          p_message_before_id: string
          p_event_before_created_at: string
          p_event_before_id: number
          p_limit: number
          p_chat_version: number
        }
        Returns: Json
      }
      get_ledger_expense_context: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      get_ledger_settlement_group: {
        Args: {
          p_settlement_id: string
        }
        Returns: Json
      }
      get_ledger_since: {
        Args: {
          p_group_id: string
          p_after_seq: number
          p_limit?: number
        }
        Returns: Json
      }
      get_my_expense_contents: {
        Args: {
          p_before_created_at?: string
          p_before_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      get_my_expenses: {
        Args: {
          p_before_created_at?: string
          p_before_id?: string
          p_limit?: number
        }
        Returns: Json
      }
      get_my_keyring_state: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_my_pix: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_my_profile: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_or_create_dm:
        | {
            Args: {
              p_user_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_user_id: string
              p_wraps: Json
              p_group_id?: string
              p_commitment?: string
              p_signature?: string
              p_creator_generation?: number
            }
            Returns: Json
          }
      get_push_blockers: {
        Args: {
          p_actor_id: string
        }
        Returns: string[]
      }
      get_room_finalization_participants: {
        Args: {
          p_room_id: string
          p_expected_revision: number
        }
        Returns: Json
      }
      get_settlement: {
        Args: {
          p_settlement_id: string
        }
        Returns: Json
      }
      get_shared_spending: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      get_user_blocks: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_vendor_charges:
        | {
            Args: {
              p_before_created_at: string
              p_before_id: string
              p_limit: number
              p_wire_version: number
            }
            Returns: Json
          }
        | {
            Args: {
              p_before_created_at?: string
              p_before_id?: string
              p_limit?: number
            }
            Returns: Json
          }
      get_vendor_charges_today: {
        Args: {
          p_confirmed_from: string
          p_confirmed_until: string
          p_before_confirmed_at: string
          p_before_id: string
          p_limit: number
        }
        Returns: Json
      }
      group_pairwise_edges: {
        Args: {
          p_group_id: string
        }
        Returns: {
          from_kind: Database["public"]["Enums"]["participant_kind"]
          from_id: string
          to_id: string
          amount_cents: number
        }[]
      }
      group_transfers: {
        Args: {
          p_group_id: string
        }
        Returns: {
          from_kind: Database["public"]["Enums"]["participant_kind"]
          from_id: string
          to_id: string
          amount_cents: number
        }[]
      }
      increment_rate_limit: {
        Args: {
          p_bucket: string
          p_subject: string
          p_limit: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      initialize_group_keyring: {
        Args: {
          p_group_id: string
          p_wraps: Json
          p_commitment: string
          p_signature: string
          p_creator_generation: number
        }
        Returns: undefined
      }
      invite_member:
        | {
            Args: {
              p_group_id: string
              p_user_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_group_id: string
              p_user_id: string
              p_wraps: Json
            }
            Returns: Json
          }
      is_former_member: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      is_member: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      is_member_or_invited: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      is_reserved_handle: {
        Args: {
          p_handle: string
        }
        Returns: boolean
      }
      issue_ledger_guest_claim: {
        Args: {
          p_guest_id: string
          p_sealed_keyring: string
          p_sealed_preview: string
          p_expected_version_no: number
          p_current_epoch: number
          p_preview_schema: number
        }
        Returns: Json
      }
      join_assignment_room:
        | {
            Args: {
              p_room_id: string
              p_join_token: string
              p_member_token: string
              p_display_name: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_room_id: string
              p_join_token: string
              p_member_token: string
              p_participant_id: string
              p_person_ct: string
            }
            Returns: Json
          }
      join_via_link: {
        Args: {
          p_token: string
        }
        Returns: Json
      }
      leave_group: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      ledger_chat_message_json: {
        Args: {
          p_message_id: string
        }
        Returns: Json
      }
      ledger_event_json: {
        Args: {
          p_event_id: number
        }
        Returns: Json
      }
      ledger_expense_summary_json: {
        Args: {
          p_expense_id: string
          p_viewer: string
        }
        Returns: Json
      }
      ledger_expense_version_json: {
        Args: {
          p_expense_id: string
          p_version_no: number
        }
        Returns: Json
      }
      ledger_group_lifecycle_json: {
        Args: {
          p_group_id: string
          p_viewer: string
        }
        Returns: Json
      }
      ledger_group_metadata_json: {
        Args: {
          p_group_id: string
          p_viewer: string
          p_chat_version: number
        }
        Returns: Json
      }
      ledger_group_overview_json: {
        Args: {
          p_group_id: string
          p_viewer: string
        }
        Returns: Json
      }
      ledger_group_snapshot_json: {
        Args: {
          p_group_id: string
          p_viewer: string
        }
        Returns: Json
      }
      ledger_me_json: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      ledger_settlement_json: {
        Args: {
          p_settlement_id: string
        }
        Returns: Json
      }
      ledger_user_profile_json: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      list_account_key_backups: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_device_approval_requests: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_hosted_assignment_rooms: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_my_devices: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_my_open_assignment_rooms: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      list_open_assignment_rooms: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      lock_group: {
        Args: {
          p_group_id: string
        }
        Returns: undefined
      }
      lock_receipt_key: {
        Args: {
          p_creator_id: string
          p_chave_acesso: string
        }
        Returns: undefined
      }
      lookup_user_by_handle: {
        Args: {
          p_handle: string
        }
        Returns: Json
      }
      mark_read: {
        Args: {
          p_group_id: string
          p_last_read_message_id: string
        }
        Returns: undefined
      }
      mark_report_notified: {
        Args: {
          p_report_id: string
        }
        Returns: undefined
      }
      next_ledger_seq: {
        Args: {
          p_group_id: string
        }
        Returns: number
      }
      pairwise_from_nets: {
        Args: {
          p_kinds: Database["public"]["Enums"]["participant_kind"][]
          p_ids: string[]
          p_nets: number[]
        }
        Returns: {
          from_kind: Database["public"]["Enums"]["participant_kind"]
          from_id: string
          to_id: string
          amount_cents: number
        }[]
      }
      preview_invite_link:
        | {
            Args: {
              p_token: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_token: string
              p_preview_version: number
            }
            Returns: Json
          }
      purge_realtime_message: {
        Args: {
          p_message_id: string
        }
        Returns: undefined
      }
      put_group_pix: {
        Args: {
          p_group_id: string
          p_epoch: number
          p_ct: string
          p_own_ct: string
        }
        Returns: undefined
      }
      put_my_pix: {
        Args: {
          p_ct: string
          p_account_generation: number
        }
        Returns: undefined
      }
      read_apple_credential_for_revocation: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      read_report_chat_binding: {
        Args: {
          p_reporter_id: string
          p_target_user_id: string
          p_message_id: string
        }
        Returns: Json
      }
      recompute_group_balances: {
        Args: {
          p_group_id: string
        }
        Returns: number
      }
      record_settlement: {
        Args: {
          p_operation_id: string
          p_group_id: string
          p_from_user_id: string
          p_to_user_id: string
          p_amount_cents: number
          p_allow_overpay?: boolean
        }
        Returns: Json
      }
      record_vendor_charge:
        | {
            Args: {
              p_amount_cents: number
              p_description?: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_charge_id: string
              p_account_generation: number
              p_ct: string
            }
            Returns: Json
          }
      redeem_assignment_room_ledger_guest: {
        Args: {
          p_room_id: string
          p_member_token: string
        }
        Returns: Json
      }
      redeem_ledger_guest_claim: {
        Args: {
          p_token: string
        }
        Returns: Json
      }
      refresh_assignment_room_member: {
        Args: {
          p_room_id: string
          p_member_token: string
        }
        Returns: Json
      }
      register_account_keys: {
        Args: {
          p_identity_public_key: string
          p_encryption_public_key: string
          p_endorsement?: string
          p_device_label?: string
        }
        Returns: Json
      }
      register_device: {
        Args: {
          p_label: string
        }
        Returns: Json
      }
      remove_assignment_room_participant: {
        Args: {
          p_room_id: string
          p_participant_id: string
          p_expected_revision: number
          p_join_token: string
        }
        Returns: Json
      }
      remove_member: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: Json
      }
      report_content:
        | {
            Args: {
              p_reporter_id: string
              p_target_user_id: string
              p_reason: string
              p_message_id: string
              p_details: string
              p_message_snapshot: string
              p_commitment: string
              p_ct_digest: string
            }
            Returns: {
              report_id: string
              reason: Database["public"]["Enums"]["report_reason"]
              details: string
              message_snapshot: string
              notified_at: string
              reporter_handle: string
              target_handle: string
              group_id: string
            }[]
          }
        | {
            Args: {
              p_reporter_id: string
              p_target_user_id: string
              p_reason: string
              p_message_id?: string
              p_details?: string
            }
            Returns: {
              report_id: string
              reason: Database["public"]["Enums"]["report_reason"]
              details: string
              message_snapshot: string
              notified_at: string
              reporter_handle: string
              target_handle: string
              group_name: string
            }[]
          }
      reserve_group_id: {
        Args: {
          p_group_id: string
        }
        Returns: undefined
      }
      resolve_expense_participants: {
        Args: {
          p_expense_id: string
          p_payload: Json
        }
        Returns: Json
      }
      resolve_guest_claim_token: {
        Args: {
          p_token: string
        }
        Returns: Json
      }
      resolve_ledger_guest_claim: {
        Args: {
          p_token: string
          p_preview_version: number
        }
        Returns: Json
      }
      resolve_report: {
        Args: {
          p_report_id: string
          p_status: string
          p_note: string
        }
        Returns: undefined
      }
      respond_device_approval: {
        Args: {
          p_request_id: string
          p_approver_nonce: string
        }
        Returns: undefined
      }
      restore_expense: {
        Args: {
          p_expense_id: string
        }
        Returns: Json
      }
      reveal_device_approval: {
        Args: {
          p_request_id: string
          p_ephemeral_public_key: string
          p_requester_nonce: string
        }
        Returns: undefined
      }
      revoke_device: {
        Args: {
          p_device_id: string
          p_identity_public_key: string
          p_encryption_public_key: string
          p_endorsement: string
          p_expected_generation: number
        }
        Returns: undefined
      }
      revoke_guest_claim_token: {
        Args: {
          p_guest_id: string
        }
        Returns: Json
      }
      revoke_ledger_guest_claim: {
        Args: {
          p_guest_id: string
        }
        Returns: Json
      }
      room_ledger_version_fields: {
        Args: {
          p_args: Json
          p_extra_keys: string[]
        }
        Returns: {
          group_id: string
          expense_id: string
          version_no: number
          epoch: number
          author_generation: number
          schema_version: number
          lifecycle: Database["public"]["Enums"]["expense_status"]
          participant_user_ids: string[]
          money_ct: string
          content_ct: string
          prev_hash: string
          signature: string
          version_hash: string
          guest_ids: string[]
          client_id: string
          expected_version_no: number
          room_bill_ct: string
        }[]
      }
      room_participant_routes_to_account: {
        Args: {
          p_room_id: string
          p_user_id: string
        }
        Returns: boolean
      }
      rotate_assignment_room_join: {
        Args: {
          p_room_id: string
          p_join_token: string
        }
        Returns: Json
      }
      rotate_group_epoch: {
        Args: {
          p_group_id: string
          p_expected_epoch: number
          p_wraps: Json
          p_commitment: string
          p_signature: string
          p_creator_generation: number
        }
        Returns: Json
      }
      sealed_assignment_room_snapshot: {
        Args: {
          p_room_id: string
          p_self_participant_id: string
          p_host: boolean
        }
        Returns: Json
      }
      sealed_assignment_room_summary: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      sealed_chat_message_json: {
        Args: {
          p_message_id: string
        }
        Returns: Json
      }
      sealed_room_opened_payload: {
        Args: {
          p_room_id: string
        }
        Returns: Json
      }
      sealed_vendor_charge_json: {
        Args: {
          p_charge: Database["public"]["Tables"]["vendor_charges"]["Row"]
        }
        Returns: Json
      }
      send_message:
        | {
            Args: {
              p_client_id: string
              p_group_id: string
              p_content: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_client_id: string
              p_group_id: string
              p_epoch: number
              p_sender_generation: number
              p_ct: string
              p_commitment: string
              p_signature: string
            }
            Returns: Json
          }
      send_nudge: {
        Args: {
          p_group_id: string
          p_user_id: string
        }
        Returns: Json
      }
      set_assignment_room_claim: {
        Args: {
          p_room_id: string
          p_member_token: string
          p_item_id: string
          p_participant_id: string
          p_expected_item_revision: number
          p_ticks: number
        }
        Returns: Json
      }
      set_assignment_room_item_claims: {
        Args: {
          p_room_id: string
          p_item_id: string
          p_expected_item_revision: number
          p_claims: Json
        }
        Returns: Json
      }
      set_group_avatar:
        | {
            Args: {
              p_group_id: string
              p_actor_id: string
              p_emoji: string
              p_photo_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              p_group_id: string
              p_expected_profile_revision: number
              p_profile_epoch: number
              p_profile_ct: string
              p_photo_id?: string
              p_photo_ct?: string
            }
            Returns: Json
          }
      store_account_key_backup: {
        Args: {
          p_generation: number
          p_credential_id_digest: string
          p_sealed_bundle: string
        }
        Returns: Json
      }
      store_apple_credential: {
        Args: {
          p_user_id: string
          p_apple_subject: string
          p_refresh_token_encrypted: string
        }
        Returns: undefined
      }
      store_keyring_wraps: {
        Args: {
          p_group_id: string
          p_actor: string
          p_wraps: Json
        }
        Returns: number
      }
      touch_device: {
        Args: {
          p_device_id: string
        }
        Returns: undefined
      }
      try_charge_group_departure: {
        Args: {
          p_group_id: string
          p_actor: string
          p_bucket: string
        }
        Returns: boolean
      }
      unarchive_group: {
        Args: {
          p_group_id: string
        }
        Returns: Json
      }
      unblock_user: {
        Args: {
          p_user_id: string
        }
        Returns: Json
      }
      update_profile: {
        Args: {
          p_name?: string
          p_handle?: string
          p_notification_preferences?: Json
        }
        Returns: Json
      }
      upload_self_wraps: {
        Args: {
          p_group_id: string
          p_wraps: Json
        }
        Returns: undefined
      }
      validate_assignment_room_receipt: {
        Args: {
          p_header: Json
          p_items: Json
        }
        Returns: Json
      }
      validate_expense_payload: {
        Args: {
          p: Json
          p_expense_type: Database["public"]["Enums"]["expense_type"]
          p_total: number
          p_fee_bps: number
          p_fixed_fee: number
        }
        Returns: Json
      }
      void_settlement: {
        Args: {
          p_settlement_id: string
        }
        Returns: Json
      }
    }
    Enums: {
      event_kind:
        | "expense_created"
        | "expense_edited"
        | "expense_deleted"
        | "expense_restored"
        | "settlement_recorded"
        | "settlement_voided"
        | "member_invited"
        | "member_joined"
        | "member_left"
        | "member_removed"
        | "guest_claimed"
        | "nudge"
        | "assignment_room_opened"
      expense_status: "active" | "deleted"
      expense_type: "itemized" | "single_amount"
      group_kind: "group" | "dm"
      member_status: "invited" | "accepted"
      participant_kind: "user" | "guest"
      pix_key_type: "cpf" | "email" | "phone" | "random"
      report_reason:
        | "assedio"
        | "discurso_de_odio"
        | "ameaca_ou_violencia"
        | "conteudo_sexual"
        | "golpe_ou_spam"
        | "outro"
      report_status: "open" | "resolved" | "dismissed"
      settlement_status: "confirmed" | "voided"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Database[Extract<keyof Database, "public">]

export type Tables<
  PublicTableNameOrOptions extends
    | keyof (PublicSchema["Tables"] & PublicSchema["Views"])
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof (Database[PublicTableNameOrOptions["schema"]]["Tables"] &
        Database[PublicTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? (Database[PublicTableNameOrOptions["schema"]]["Tables"] &
      Database[PublicTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : PublicTableNameOrOptions extends keyof (PublicSchema["Tables"] &
        PublicSchema["Views"])
    ? (PublicSchema["Tables"] &
        PublicSchema["Views"])[PublicTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  PublicTableNameOrOptions extends
    | keyof PublicSchema["Tables"]
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema["Tables"]
    ? PublicSchema["Tables"][PublicTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  PublicTableNameOrOptions extends
    | keyof PublicSchema["Tables"]
    | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema["Tables"]
    ? PublicSchema["Tables"][PublicTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  PublicEnumNameOrOptions extends
    | keyof PublicSchema["Enums"]
    | { schema: keyof Database },
  EnumName extends PublicEnumNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = PublicEnumNameOrOptions extends { schema: keyof Database }
  ? Database[PublicEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : PublicEnumNameOrOptions extends keyof PublicSchema["Enums"]
    ? PublicSchema["Enums"][PublicEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof PublicSchema["CompositeTypes"]
    | { schema: keyof Database },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof Database
  }
    ? keyof Database[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof Database }
  ? Database[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof PublicSchema["CompositeTypes"]
    ? PublicSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

