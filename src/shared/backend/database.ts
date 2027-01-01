
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "graphql_public": {
          Tables: {
            [_ in never]: never
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "graphql":
{ Args: { "extensions"?: Json,"operationName"?: string,"query"?: string,"variables"?: Json }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        },"public": {
          Tables: {
            "account_devices": {
                  Row: {
                    "created_at": string,"id": string,"label": string,"last_seen_at": string | null,"revoked_at": string | null,"session_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"label": string,"last_seen_at"?: string | null,"revoked_at"?: string | null,"session_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"label"?: string,"last_seen_at"?: string | null,"revoked_at"?: string | null,"session_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_devices_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"account_key_backups": {
                  Row: {
                    "created_at": string,"credential_id_digest": string,"generation": number,"id": string,"sealed_bundle": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"credential_id_digest": string,"generation": number,"id"?: string,"sealed_bundle": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"credential_id_digest"?: string,"generation"?: number,"id"?: string,"sealed_bundle"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_key_backups_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "account_key_backups_user_id_generation_fkey"
      columns: ["user_id","generation"]
isOneToOne: false
      referencedRelation: "account_keys"
      referencedColumns: ["user_id","generation"]
    }
                  ]
                },"account_keys": {
                  Row: {
                    "created_at": string,"encryption_public_key": string,"endorsement": string | null,"generation": number,"identity_public_key": string,"superseded_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"encryption_public_key": string,"endorsement"?: string | null,"generation": number,"identity_public_key": string,"superseded_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"encryption_public_key"?: string,"endorsement"?: string | null,"generation"?: number,"identity_public_key"?: string,"superseded_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "account_keys_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"apple_sign_in_credentials": {
                  Row: {
                    "apple_subject": string,"created_at": string,"refresh_token_encrypted": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "apple_subject": string,"created_at"?: string,"refresh_token_encrypted": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "apple_subject"?: string,"created_at"?: string,"refresh_token_encrypted"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "apple_sign_in_credentials_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"assignment_room_claims": {
                  Row: {
                    "item_id": string,"participant_id": string,"room_id": string,"ticks": number
                  }
                  ComputedFields: never
                  Insert: {
                    "item_id": string,"participant_id": string,"room_id": string,"ticks": number
                  }
                  Update: {
                    "item_id"?: string,"participant_id"?: string,"room_id"?: string,"ticks"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "assignment_room_claims_room_id_item_id_fkey"
      columns: ["room_id","item_id"]
isOneToOne: false
      referencedRelation: "assignment_room_items"
      referencedColumns: ["room_id","id"]
    },{
      foreignKeyName: "assignment_room_claims_room_id_participant_id_fkey"
      columns: ["room_id","participant_id"]
isOneToOne: false
      referencedRelation: "assignment_room_participants"
      referencedColumns: ["room_id","id"]
    }
                  ]
                },"assignment_room_items": {
                  Row: {
                    "draft_ct": string | null,"id": string,"ordinal": number,"quantity_milliunits": number,"revision": number,"room_id": string,"split_mode": string
                  }
                  ComputedFields: never
                  Insert: {
                    "draft_ct"?: string | null,"id": string,"ordinal": number,"quantity_milliunits": number,"revision"?: number,"room_id": string,"split_mode"?: string
                  }
                  Update: {
                    "draft_ct"?: string | null,"id"?: string,"ordinal"?: number,"quantity_milliunits"?: number,"revision"?: number,"room_id"?: string,"split_mode"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "assignment_room_items_room_id_fkey"
      columns: ["room_id"]
isOneToOne: false
      referencedRelation: "assignment_rooms"
      referencedColumns: ["id"]
    }
                  ]
                },"assignment_room_participants": {
                  Row: {
                    "done_at": string | null,"id": string,"identity_erased_at": string | null,"ledger_guest_id": string | null,"ordinal": number,"person_ct": string | null,"removed_at": string | null,"room_id": string,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "done_at"?: string | null,"id": string,"identity_erased_at"?: string | null,"ledger_guest_id"?: string | null,"ordinal": number,"person_ct"?: string | null,"removed_at"?: string | null,"room_id": string,"user_id"?: string | null
                  }
                  Update: {
                    "done_at"?: string | null,"id"?: string,"identity_erased_at"?: string | null,"ledger_guest_id"?: string | null,"ordinal"?: number,"person_ct"?: string | null,"removed_at"?: string | null,"room_id"?: string,"user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "assignment_room_participants_ledger_guest_fk"
      columns: ["ledger_guest_id"]
isOneToOne: false
      referencedRelation: "ledger_guests"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assignment_room_participants_room_id_fkey"
      columns: ["room_id"]
isOneToOne: false
      referencedRelation: "assignment_rooms"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assignment_room_participants_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"assignment_rooms": {
                  Row: {
                    "closed_at": string | null,"created_at": string,"group_target": NonNullable<Json>,"guest_keyring_ct": string | null,"guest_keyring_epoch": number | null,"header_ct": string | null,"host_user_id": string,"id": string,"ledger_expense_id": string | null,"revision": number,"room_key_ct": string | null,"room_key_epoch": number | null,"room_owner_key_ct": string | null,"status": string,"summary_ct": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "closed_at"?: string | null,"created_at"?: string,"group_target": NonNullable<Json>,"guest_keyring_ct"?: string | null,"guest_keyring_epoch"?: number | null,"header_ct"?: string | null,"host_user_id": string,"id": string,"ledger_expense_id"?: string | null,"revision"?: number,"room_key_ct"?: string | null,"room_key_epoch"?: number | null,"room_owner_key_ct"?: string | null,"status"?: string,"summary_ct"?: string | null
                  }
                  Update: {
                    "closed_at"?: string | null,"created_at"?: string,"group_target"?: NonNullable<Json>,"guest_keyring_ct"?: string | null,"guest_keyring_epoch"?: number | null,"header_ct"?: string | null,"host_user_id"?: string,"id"?: string,"ledger_expense_id"?: string | null,"revision"?: number,"room_key_ct"?: string | null,"room_key_epoch"?: number | null,"room_owner_key_ct"?: string | null,"status"?: string,"summary_ct"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "assignment_rooms_host_user_id_fkey"
      columns: ["host_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "assignment_rooms_ledger_expense_fk"
      columns: ["ledger_expense_id"]
isOneToOne: true
      referencedRelation: "ledger_expenses"
      referencedColumns: ["id"]
    }
                  ]
                },"chat_messages": {
                  Row: {
                    "client_id": string,"commitment": string | null,"created_at": string,"ct": string | null,"epoch": number | null,"erased_at": string | null,"group_id": string,"id": string,"sender_generation": number | null,"sender_id": string,"signature": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"commitment"?: string | null,"created_at"?: string,"ct"?: string | null,"epoch"?: number | null,"erased_at"?: string | null,"group_id": string,"id"?: string,"sender_generation"?: number | null,"sender_id": string,"signature"?: string | null
                  }
                  Update: {
                    "client_id"?: string,"commitment"?: string | null,"created_at"?: string,"ct"?: string | null,"epoch"?: number | null,"erased_at"?: string | null,"group_id"?: string,"id"?: string,"sender_generation"?: number | null,"sender_id"?: string,"signature"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "chat_messages_group_epoch_fk"
      columns: ["group_id","epoch"]
isOneToOne: false
      referencedRelation: "group_epochs"
      referencedColumns: ["group_id","epoch"]
    },{
      foreignKeyName: "chat_messages_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "chat_messages_sender_generation_fk"
      columns: ["sender_id","sender_generation"]
isOneToOne: false
      referencedRelation: "account_keys"
      referencedColumns: ["user_id","generation"]
    },{
      foreignKeyName: "chat_messages_sender_id_fkey"
      columns: ["sender_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"conversation_reads": {
                  Row: {
                    "group_id": string,"last_read_at": string,"last_read_message_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"last_read_at"?: string,"last_read_message_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "group_id"?: string,"last_read_at"?: string,"last_read_message_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "conversation_reads_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_reads_last_read_message_id_fkey"
      columns: ["last_read_message_id"]
isOneToOne: false
      referencedRelation: "chat_messages"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "conversation_reads_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"device_approval_requests": {
                  Row: {
                    "approved_at": string | null,"approver_nonce": string | null,"cancelled_at": string | null,"commitment": string,"consumed_at": string | null,"created_at": string,"declined_at": string | null,"device_label": string,"ephemeral_public_key": string | null,"expires_at": string,"id": string,"requester_nonce": string | null,"sealed_bundle": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "approved_at"?: string | null,"approver_nonce"?: string | null,"cancelled_at"?: string | null,"commitment": string,"consumed_at"?: string | null,"created_at"?: string,"declined_at"?: string | null,"device_label": string,"ephemeral_public_key"?: string | null,"expires_at": string,"id"?: string,"requester_nonce"?: string | null,"sealed_bundle"?: string | null,"user_id": string
                  }
                  Update: {
                    "approved_at"?: string | null,"approver_nonce"?: string | null,"cancelled_at"?: string | null,"commitment"?: string,"consumed_at"?: string | null,"created_at"?: string,"declined_at"?: string | null,"device_label"?: string,"ephemeral_public_key"?: string | null,"expires_at"?: string,"id"?: string,"requester_nonce"?: string | null,"sealed_bundle"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "device_approval_requests_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"dm_opt_outs": {
                  Row: {
                    "created_at": string,"other_user_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"other_user_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"other_user_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "dm_opt_outs_other_user_id_fkey"
      columns: ["other_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "dm_opt_outs_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"group_epochs": {
                  Row: {
                    "commitment": string,"created_at": string,"created_by": string,"creator_generation": number,"epoch": number,"group_id": string,"signature": string
                  }
                  ComputedFields: never
                  Insert: {
                    "commitment": string,"created_at"?: string,"created_by": string,"creator_generation": number,"epoch": number,"group_id": string,"signature": string
                  }
                  Update: {
                    "commitment"?: string,"created_at"?: string,"created_by"?: string,"creator_generation"?: number,"epoch"?: number,"group_id"?: string,"signature"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_epochs_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_epochs_creator_key_fk"
      columns: ["created_by","creator_generation"]
isOneToOne: false
      referencedRelation: "account_keys"
      referencedColumns: ["user_id","generation"]
    },{
      foreignKeyName: "group_epochs_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"group_events": {
                  Row: {
                    "actor_id": string | null,"created_at": string,"group_id": string,"id": number,"kind": Database["public"]['Enums']["event_kind"],"ledger_expense_id": string | null,"ledger_seq": number | null,"ledger_settlement_id": string | null,"notified_at": string | null,"payload": NonNullable<Json>,"subject_user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "actor_id"?: string | null,"created_at"?: string,"group_id": string,"id"?: never,"kind": Database["public"]['Enums']["event_kind"],"ledger_expense_id"?: string | null,"ledger_seq"?: number | null,"ledger_settlement_id"?: string | null,"notified_at"?: string | null,"payload"?: NonNullable<Json>,"subject_user_id"?: string | null
                  }
                  Update: {
                    "actor_id"?: string | null,"created_at"?: string,"group_id"?: string,"id"?: never,"kind"?: Database["public"]['Enums']["event_kind"],"ledger_expense_id"?: string | null,"ledger_seq"?: number | null,"ledger_settlement_id"?: string | null,"notified_at"?: string | null,"payload"?: NonNullable<Json>,"subject_user_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_events_actor_id_fkey"
      columns: ["actor_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_events_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_events_ledger_expense_fk"
      columns: ["ledger_expense_id"]
isOneToOne: false
      referencedRelation: "ledger_expenses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_events_ledger_settlement_fk"
      columns: ["ledger_settlement_id"]
isOneToOne: false
      referencedRelation: "ledger_settlements"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_events_subject_user_id_fkey"
      columns: ["subject_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"group_id_reservations": {
                  Row: {
                    "group_id": string,"reserved_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "group_id": string,"reserved_at"?: string
                  }
                  Update: {
                    "group_id"?: string,"reserved_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"group_invite_links": {
                  Row: {
                    "created_at": string,"created_by": string,"expires_at": string | null,"group_id": string,"id": string,"is_active": boolean,"max_uses": number | null,"profile_preview_ct": string | null,"profile_preview_epoch": number | null,"profile_preview_revision": number | null,"sealed_keyring": string | null,"token": string,"use_count": number
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"expires_at"?: string | null,"group_id": string,"id"?: string,"is_active"?: boolean,"max_uses"?: number | null,"profile_preview_ct"?: string | null,"profile_preview_epoch"?: number | null,"profile_preview_revision"?: number | null,"sealed_keyring"?: string | null,"token": string,"use_count"?: number
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"expires_at"?: string | null,"group_id"?: string,"id"?: string,"is_active"?: boolean,"max_uses"?: number | null,"profile_preview_ct"?: string | null,"profile_preview_epoch"?: number | null,"profile_preview_revision"?: number | null,"sealed_keyring"?: string | null,"token"?: string,"use_count"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_invite_links_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_invite_links_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_departures": {
                  Row: {
                    "departed_at": string,"group_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "departed_at"?: string,"group_id": string,"user_id": string
                  }
                  Update: {
                    "departed_at"?: string,"group_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_departures_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_member_departures_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_exclusions": {
                  Row: {
                    "excluded_at": string,"excluded_by": string,"group_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "excluded_at"?: string,"excluded_by": string,"group_id": string,"user_id": string
                  }
                  Update: {
                    "excluded_at"?: string,"excluded_by"?: string,"group_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_exclusions_excluded_by_fkey"
      columns: ["excluded_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_member_exclusions_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_member_exclusions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"group_member_pix": {
                  Row: {
                    "ct": string,"epoch": number,"group_id": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ct": string,"epoch": number,"group_id": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "ct"?: string,"epoch"?: number,"group_id"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_member_pix_group_id_epoch_fkey"
      columns: ["group_id","epoch"]
isOneToOne: false
      referencedRelation: "group_epochs"
      referencedColumns: ["group_id","epoch"]
    },{
      foreignKeyName: "group_member_pix_group_id_user_id_fkey"
      columns: ["group_id","user_id"]
isOneToOne: true
      referencedRelation: "group_members"
      referencedColumns: ["group_id","user_id"]
    }
                  ]
                },"group_members": {
                  Row: {
                    "accepted_at": string | null,"archived_at": string | null,"created_at": string,"group_id": string,"invited_by": string | null,"status": Database["public"]['Enums']["member_status"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "accepted_at"?: string | null,"archived_at"?: string | null,"created_at"?: string,"group_id": string,"invited_by"?: string | null,"status"?: Database["public"]['Enums']["member_status"],"user_id": string
                  }
                  Update: {
                    "accepted_at"?: string | null,"archived_at"?: string | null,"created_at"?: string,"group_id"?: string,"invited_by"?: string | null,"status"?: Database["public"]['Enums']["member_status"],"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "group_members_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_members_invited_by_fkey"
      columns: ["invited_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "group_members_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"groups": {
                  Row: {
                    "created_at": string,"creator_id": string,"current_epoch": number,"dm_closed_at": string | null,"dm_user_a": string | null,"dm_user_b": string | null,"financial_history_shared_at": string | null,"id": string,"kind": Database["public"]['Enums']["group_kind"],"ledger_version": number,"profile_create_digest": string | null,"profile_ct": string | null,"profile_epoch": number | null,"profile_photo_ct": string | null,"profile_photo_id": string | null,"profile_revision": number | null,"rotation_required_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"creator_id": string,"current_epoch": number,"dm_closed_at"?: string | null,"dm_user_a"?: string | null,"dm_user_b"?: string | null,"financial_history_shared_at"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["group_kind"],"ledger_version"?: number,"profile_create_digest"?: string | null,"profile_ct"?: string | null,"profile_epoch"?: number | null,"profile_photo_ct"?: string | null,"profile_photo_id"?: string | null,"profile_revision"?: number | null,"rotation_required_at"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"creator_id"?: string,"current_epoch"?: number,"dm_closed_at"?: string | null,"dm_user_a"?: string | null,"dm_user_b"?: string | null,"financial_history_shared_at"?: string | null,"id"?: string,"kind"?: Database["public"]['Enums']["group_kind"],"ledger_version"?: number,"profile_create_digest"?: string | null,"profile_ct"?: string | null,"profile_epoch"?: number | null,"profile_photo_ct"?: string | null,"profile_photo_id"?: string | null,"profile_revision"?: number | null,"rotation_required_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "groups_creator_id_fkey"
      columns: ["creator_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "groups_current_epoch_fkey"
      columns: ["id","current_epoch"]
isOneToOne: false
      referencedRelation: "group_epochs"
      referencedColumns: ["group_id","epoch"]
    },{
      foreignKeyName: "groups_dm_user_a_fkey"
      columns: ["dm_user_a"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "groups_dm_user_b_fkey"
      columns: ["dm_user_b"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "groups_profile_epoch_fkey"
      columns: ["id","profile_epoch"]
isOneToOne: false
      referencedRelation: "group_epochs"
      referencedColumns: ["group_id","epoch"]
    }
                  ]
                },"keyring_discards": {
                  Row: {
                    "created_at": string,"fulfilled_by": string,"generation": number,"group_id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"fulfilled_by": string,"generation": number,"group_id": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"fulfilled_by"?: string,"generation"?: number,"group_id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "keyring_discards_fulfilled_by_fkey"
      columns: ["fulfilled_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "keyring_discards_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "keyring_discards_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"keyring_wraps": {
                  Row: {
                    "created_at": string,"created_by": string,"epoch": number,"group_id": string,"recipient_generation": number,"recipient_id": string,"sealed": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by": string,"epoch": number,"group_id": string,"recipient_generation": number,"recipient_id": string,"sealed": string
                  }
                  Update: {
                    "created_at"?: string,"created_by"?: string,"epoch"?: number,"group_id"?: string,"recipient_generation"?: number,"recipient_id"?: string,"sealed"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "keyring_wraps_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "keyring_wraps_group_id_epoch_fkey"
      columns: ["group_id","epoch"]
isOneToOne: false
      referencedRelation: "group_epochs"
      referencedColumns: ["group_id","epoch"]
    },{
      foreignKeyName: "keyring_wraps_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "keyring_wraps_recipient_id_fkey"
      columns: ["recipient_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "keyring_wraps_recipient_id_recipient_generation_fkey"
      columns: ["recipient_id","recipient_generation"]
isOneToOne: false
      referencedRelation: "account_keys"
      referencedColumns: ["user_id","generation"]
    }
                  ]
                },"ledger_expense_versions": {
                  Row: {
                    "author_generation": number,"author_id": string,"content_ct": string,"content_hash": string | null,"created_at": string,"epoch": number,"expense_id": string,"group_id": string,"guest_ids": (string)[],"lifecycle": Database["public"]['Enums']["expense_status"],"money_ct": string,"participant_user_ids": (string)[],"prev_hash": string,"room_bill_ct": string | null,"schema_version": number,"seq": number,"signature": string,"version_hash": string,"version_no": number
                  }
                  ComputedFields: never
                  Insert: {
                    "author_generation": number,"author_id": string,"content_ct": string,"content_hash"?: never,"created_at"?: string,"epoch": number,"expense_id": string,"group_id": string,"guest_ids"?: (string)[],"lifecycle": Database["public"]['Enums']["expense_status"],"money_ct": string,"participant_user_ids": (string)[],"prev_hash": string,"room_bill_ct"?: string | null,"schema_version": number,"seq": number,"signature": string,"version_hash": string,"version_no": number
                  }
                  Update: {
                    "author_generation"?: number,"author_id"?: string,"content_ct"?: string,"content_hash"?: never,"created_at"?: string,"epoch"?: number,"expense_id"?: string,"group_id"?: string,"guest_ids"?: (string)[],"lifecycle"?: Database["public"]['Enums']["expense_status"],"money_ct"?: string,"participant_user_ids"?: (string)[],"prev_hash"?: string,"room_bill_ct"?: string | null,"schema_version"?: number,"seq"?: number,"signature"?: string,"version_hash"?: string,"version_no"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_expense_versions_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_expense_versions_expense_id_fkey"
      columns: ["expense_id"]
isOneToOne: false
      referencedRelation: "ledger_expenses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_expense_versions_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"ledger_expenses": {
                  Row: {
                    "client_id": string,"created_at": string,"creator_id": string,"current_version_no": number,"deleted_at": string | null,"group_id": string,"id": string,"receipt_digest": string | null,"status": Database["public"]['Enums']["expense_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "client_id": string,"created_at"?: string,"creator_id": string,"current_version_no": number,"deleted_at"?: string | null,"group_id": string,"id": string,"receipt_digest"?: string | null,"status": Database["public"]['Enums']["expense_status"]
                  }
                  Update: {
                    "client_id"?: string,"created_at"?: string,"creator_id"?: string,"current_version_no"?: number,"deleted_at"?: string | null,"group_id"?: string,"id"?: string,"receipt_digest"?: string | null,"status"?: Database["public"]['Enums']["expense_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_expenses_creator_id_fkey"
      columns: ["creator_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_expenses_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"ledger_guests": {
                  Row: {
                    "claimed_at": string | null,"claimed_by": string | null,"claimed_seq": number | null,"created_at": string,"created_in_expense_id": string,"group_id": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "claimed_at"?: string | null,"claimed_by"?: string | null,"claimed_seq"?: number | null,"created_at"?: string,"created_in_expense_id": string,"group_id": string,"id": string
                  }
                  Update: {
                    "claimed_at"?: string | null,"claimed_by"?: string | null,"claimed_seq"?: number | null,"created_at"?: string,"created_in_expense_id"?: string,"group_id"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_guests_claimed_by_fkey"
      columns: ["claimed_by"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_guests_created_in_expense_id_fkey"
      columns: ["created_in_expense_id"]
isOneToOne: false
      referencedRelation: "ledger_expenses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_guests_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"ledger_membership_facts": {
                  Row: {
                    "change": string,"created_at": string,"group_id": string,"seq": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "change": string,"created_at"?: string,"group_id": string,"seq": number,"user_id": string
                  }
                  Update: {
                    "change"?: string,"created_at"?: string,"group_id"?: string,"seq"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_membership_facts_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    }
                  ]
                },"ledger_settlements": {
                  Row: {
                    "allow_overpay": boolean,"author_generation": number,"author_id": string,"bill_ct": string | null,"bill_signature": string | null,"created_at": string,"epoch": number,"from_id": string,"from_kind": Database["public"]['Enums']["participant_kind"],"group_id": string,"id": string,"money_ct": string,"operation_id": string,"schema_version": number,"seq": number,"signature": string,"to_user_id": string,"void_author_generation": number | null,"void_author_id": string | null,"void_seq": number | null,"void_signature": string | null,"voided_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "allow_overpay": boolean,"author_generation": number,"author_id": string,"bill_ct"?: string | null,"bill_signature"?: string | null,"created_at"?: string,"epoch": number,"from_id": string,"from_kind": Database["public"]['Enums']["participant_kind"],"group_id": string,"id": string,"money_ct": string,"operation_id": string,"schema_version": number,"seq": number,"signature": string,"to_user_id": string,"void_author_generation"?: number | null,"void_author_id"?: string | null,"void_seq"?: number | null,"void_signature"?: string | null,"voided_at"?: string | null
                  }
                  Update: {
                    "allow_overpay"?: boolean,"author_generation"?: number,"author_id"?: string,"bill_ct"?: string | null,"bill_signature"?: string | null,"created_at"?: string,"epoch"?: number,"from_id"?: string,"from_kind"?: Database["public"]['Enums']["participant_kind"],"group_id"?: string,"id"?: string,"money_ct"?: string,"operation_id"?: string,"schema_version"?: number,"seq"?: number,"signature"?: string,"to_user_id"?: string,"void_author_generation"?: number | null,"void_author_id"?: string | null,"void_seq"?: number | null,"void_signature"?: string | null,"voided_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "ledger_settlements_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_settlements_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_settlements_to_user_id_fkey"
      columns: ["to_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "ledger_settlements_void_author_id_fkey"
      columns: ["void_author_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"push_subscriptions": {
                  Row: {
                    "channel": string,"created_at": string,"endpoint_digest": string,"id": string,"subscription_encrypted": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "channel": string,"created_at"?: string,"endpoint_digest": string,"id"?: string,"subscription_encrypted": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "channel"?: string,"created_at"?: string,"endpoint_digest"?: string,"id"?: string,"subscription_encrypted"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "push_subscriptions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"rate_limit_counters": {
                  Row: {
                    "bucket": string,"count": number,"subject": string,"window_start": string
                  }
                  ComputedFields: never
                  Insert: {
                    "bucket": string,"count": number,"subject": string,"window_start": string
                  }
                  Update: {
                    "bucket"?: string,"count"?: number,"subject"?: string,"window_start"?: string
                  }
                  Relationships: [
                    
                  ]
                },"reports": {
                  Row: {
                    "created_at": string,"details": string | null,"group_id": string | null,"id": string,"message_id": string | null,"message_snapshot": string | null,"notified_at": string | null,"reason": Database["public"]['Enums']["report_reason"],"reporter_id": string,"resolution_note": string | null,"resolved_at": string | null,"status": Database["public"]['Enums']["report_status"],"target_user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"details"?: string | null,"group_id"?: string | null,"id"?: string,"message_id"?: string | null,"message_snapshot"?: string | null,"notified_at"?: string | null,"reason": Database["public"]['Enums']["report_reason"],"reporter_id": string,"resolution_note"?: string | null,"resolved_at"?: string | null,"status"?: Database["public"]['Enums']["report_status"],"target_user_id": string
                  }
                  Update: {
                    "created_at"?: string,"details"?: string | null,"group_id"?: string | null,"id"?: string,"message_id"?: string | null,"message_snapshot"?: string | null,"notified_at"?: string | null,"reason"?: Database["public"]['Enums']["report_reason"],"reporter_id"?: string,"resolution_note"?: string | null,"resolved_at"?: string | null,"status"?: Database["public"]['Enums']["report_status"],"target_user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reports_group_fk"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "groups"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_reporter_fk"
      columns: ["reporter_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reports_target_fk"
      columns: ["target_user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"user_blocks": {
                  Row: {
                    "blocked_id": string,"blocker_id": string,"created_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_id": string,"blocker_id": string,"created_at"?: string
                  }
                  Update: {
                    "blocked_id"?: string,"blocker_id"?: string,"created_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_blocks_blocked_id_fkey"
      columns: ["blocked_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "user_blocks_blocker_id_fkey"
      columns: ["blocker_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                },"users": {
                  Row: {
                    "avatar_url": string | null,"created_at": string,"deleted_at": string | null,"email": string,"handle": string,"id": string,"is_bot": boolean,"name": string,"notification_preferences": NonNullable<Json>,"onboarded": boolean,"pix_ct": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"email": string,"handle": string,"id": string,"is_bot"?: boolean,"name": string,"notification_preferences"?: NonNullable<Json>,"onboarded"?: boolean,"pix_ct"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "avatar_url"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"email"?: string,"handle"?: string,"id"?: string,"is_bot"?: boolean,"name"?: string,"notification_preferences"?: NonNullable<Json>,"onboarded"?: boolean,"pix_ct"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"vendor_charges": {
                  Row: {
                    "account_generation": number | null,"confirmed_at": string | null,"created_at": string,"ct": string | null,"id": string,"status": string,"user_id": string,"sealed_vendor_charge_json": Json | null
                  }
                  ComputedFields: "sealed_vendor_charge_json"
                  Insert: {
                    "account_generation"?: number | null,"confirmed_at"?: string | null,"created_at"?: string,"ct"?: string | null,"id"?: string,"status"?: string,"user_id": string
                  }
                  Update: {
                    "account_generation"?: number | null,"confirmed_at"?: string | null,"created_at"?: string,"ct"?: string | null,"id"?: string,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vendor_charges_account_generation_fk"
      columns: ["user_id","account_generation"]
isOneToOne: false
      referencedRelation: "account_keys"
      referencedColumns: ["user_id","generation"]
    },{
      foreignKeyName: "vendor_charges_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "users"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "accept_invitation":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"announce_assignment_room":
{ Args: { "p_room_id": string }; Returns: Json
                           },
"append_corrected_expense_version":
{ Args: { "p_corrections": Json,"p_expected_last_seq": number,"p_room_bill_ct"?: string,"p_room_id"?: string,"p_version": Json }; Returns: Json
                           },
"append_expense_version":
{ Args: { "p_author_generation": number,"p_client_id"?: string,"p_content_ct": string,"p_epoch": number,"p_expected_version_no"?: number,"p_expense_id": string,"p_group_id": string,"p_guest_ids": (string)[],"p_lifecycle": Database["public"]['Enums']["expense_status"],"p_money_ct": string,"p_participant_user_ids": (string)[],"p_prev_hash": string,"p_receipt_digest"?: string,"p_schema_version": number,"p_signature": string,"p_version_hash": string,"p_version_no": number }; Returns: Json
                           },
"append_ledger_expense_version":
{ Args: { "p_assignment_room_id"?: string,"p_author_generation": number,"p_client_id"?: string,"p_content_ct": string,"p_epoch": number,"p_expected_version_no"?: number,"p_expense_id": string,"p_group_id": string,"p_guest_ids": (string)[],"p_lifecycle": Database["public"]['Enums']["expense_status"],"p_money_ct": string,"p_participant_user_ids": (string)[],"p_prev_hash": string,"p_receipt_digest"?: string,"p_room_bill_ct"?: string,"p_schema_version": number,"p_signature": string,"p_version_hash": string,"p_version_no": number }; Returns: Json
                           },
"append_refunded_expense_version":
{ Args: { "p_corrections": Json,"p_expected_last_seq": number,"p_refund_bill": Json,"p_room_bill_ct"?: string,"p_room_id"?: string,"p_version": Json }; Returns: Json
                           },
"append_room_expense_version":
{ Args: { "p_room_bill_ct": string,"p_room_id": string,"p_version": Json }; Returns: Json
                           },
"append_settlement":
{ Args: { "p_allow_overpay": boolean,"p_author_generation": number,"p_epoch": number,"p_from_id": string,"p_from_kind": Database["public"]['Enums']["participant_kind"],"p_group_id": string,"p_money_ct": string,"p_operation_id": string,"p_schema_version": number,"p_settlement_id": string,"p_signature": string,"p_to_user_id": string }; Returns: Json
                           } |
{ Args: { "p_allow_overpay": boolean,"p_author_generation": number,"p_bill_ct": string,"p_bill_signature": string,"p_epoch": number,"p_from_id": string,"p_from_kind": Database["public"]['Enums']["participant_kind"],"p_group_id": string,"p_money_ct": string,"p_operation_id": string,"p_schema_version": number,"p_settlement_id": string,"p_signature": string,"p_to_user_id": string }; Returns: Json
                           } |
{ Args: { "p_allow_overpay": boolean,"p_author_generation": number,"p_bill_ct"?: string,"p_bill_signature"?: string,"p_epoch": number,"p_expected_last_seq": number,"p_from_id": string,"p_from_kind": Database["public"]['Enums']["participant_kind"],"p_group_id": string,"p_money_ct": string,"p_operation_id": string,"p_schema_version": number,"p_settlement_id": string,"p_signature": string,"p_to_user_id": string }; Returns: Json
                           },
"append_settlement_void":
{ Args: { "p_author_generation": number,"p_settlement_id": string,"p_signature": string }; Returns: Json
                           },
"archive_group":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"assert_dm_open":
{ Args: { "p_group_id": string }; Returns: undefined
                           },
"assert_dm_pair_allowed":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: undefined
                           },
"assert_epoch_proof_creator":
{ Args: { "p_actor": string,"p_commitment": string,"p_creator_generation": number,"p_signature": string }; Returns: undefined
                           },
"assert_keyring_wraps_complete":
{ Args: { "p_epoch": number,"p_group_id": string,"p_wraps": Json }; Returns: number
                           },
"assert_ledger_at":
{ Args: { "p_expected_last_seq": number,"p_group_id": string }; Returns: undefined
                           },
"assert_live_device_session":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"assert_member":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: undefined
                           },
"assert_member_or_invited":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: undefined
                           },
"assert_user_contact_allowed":
{ Args: { "p_actor": string,"p_other": string }; Returns: undefined
                           },
"assignment_room_summary_json":
{ Args: { "p_room_id": string }; Returns: Json
                           },
"assignment_room_topic_allowed":
{ Args: { "p_topic": string }; Returns: boolean
                           },
"assignment_room_view":
{ Args: { "p_host": boolean,"p_room_id": string,"p_self_participant_id": string }; Returns: Json
                           },
"block_user":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"bootstrap_ledger":
{ Args: { "p_chat_version": number }; Returns: Json
                           },
"broadcast_assignment_room":
{ Args: { "p_event"?: string,"p_room_id": string,"p_topic"?: string }; Returns: undefined
                           },
"broadcast_group":
{ Args: { "p_event_id": number,"p_group_id": string,"p_ledger_version": number }; Returns: undefined
                           },
"broadcast_user":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: undefined
                           },
"broadcast_user_event":
{ Args: { "p_event": string,"p_payload": Json,"p_user_id": string }; Returns: undefined
                           },
"cancel_assignment_room":
{ Args: { "p_expected_revision": number,"p_room_id": string }; Returns: Json
                           },
"cancel_device_approval":
{ Args: { "p_request_id": string }; Returns: undefined
                           },
"cancel_vendor_charge":
{ Args: { "p_charge_id": string,"p_wire_version": number }; Returns: undefined
                           },
"claim_ledger_guest_participant":
{ Args: { "p_guest_id": string }; Returns: Json
                           },
"claim_push_subscription":
{ Args: { "p_channel": string,"p_endpoint_digest": string,"p_subscription_encrypted": string,"p_user_id": string }; Returns: Json
                           },
"cleanup_expired_rate_limit_counters":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"close_assignment_room":
{ Args: { "p_expected_revision": number,"p_room_id": string }; Returns: Json
                           },
"complete_onboarding":
{ Args: { "p_handle": string,"p_name": string,"p_pix_ct": string }; Returns: Json
                           },
"confirm_vendor_charge":
{ Args: { "p_charge_id": string,"p_wire_version": number }; Returns: Json
                           },
"consume_ai_request":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"consume_device_approval":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"correct_payments":
{ Args: { "p_corrections": Json,"p_expected_last_seq": number,"p_group_id": string }; Returns: Json
                           },
"create_assignment_room":
{ Args: { "p_group_room_key": Json,"p_group_target": Json,"p_header_ct": string,"p_items": Json,"p_join_token": string,"p_participants": Json,"p_room_id": string,"p_room_owner_key_ct": string,"p_summary_ct": string }; Returns: Json
                           },
"create_device_approval_request":
{ Args: { "p_commitment": string,"p_device_label": string }; Returns: Json
                           },
"create_group":
{ Args: { "p_commitment": string,"p_creator_generation": number,"p_group_id": string,"p_member_ids": (string)[],"p_profile_ct": string,"p_signature": string,"p_wraps": Json }; Returns: Json
                           },
"create_invite_link":
{ Args: { "p_expires_at"?: string,"p_group_id": string,"p_max_uses"?: number,"p_profile_epoch": number,"p_profile_preview_ct": string,"p_profile_revision": number,"p_sealed_keyring": string }; Returns: Json
                           } |
{ Args: { "p_expires_at"?: string,"p_group_id": string,"p_max_uses"?: number,"p_profile_epoch": number,"p_profile_preview_ct": string,"p_profile_revision": number,"p_sealed_keyring": string,"p_token": string }; Returns: Json
                           },
"current_user_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"current_user_is_active":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"current_user_is_member":
{ Args: { "p_group_id": string }; Returns: boolean
                           },
"deactivate_invite_link":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"decline_device_approval":
{ Args: { "p_request_id": string }; Returns: undefined
                           },
"decline_invitation":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"delete_account":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"delete_account_key_backup":
{ Args: { "p_id": string }; Returns: undefined
                           },
"delete_apple_credential":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"delete_group":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"discard_my_wraps":
{ Args: { "p_group_id": string }; Returns: undefined
                           },
"emit_ledger_event":
{ Args: { "p_actor": string,"p_group_id": string,"p_kind": Database["public"]['Enums']["event_kind"],"p_payload"?: Json,"p_subject_user_id"?: string }; Returns: number
                           },
"enter_group_assignment_room":
{ Args: { "p_member_token": string,"p_participant_id": string,"p_person_ct": string,"p_room_id": string }; Returns: Json
                           },
"erase_chat_message":
{ Args: { "p_message_id": string }; Returns: Json
                           },
"erase_chat_message_content":
{ Args: { "p_message_id": string }; Returns: Json
                           },
"erase_room_participant_identity":
{ Args: { "p_user_id": string }; Returns: undefined
                           },
"finalize_assignment_room":
{ Args: { "p_bindings": Json,"p_expected_revision": number,"p_group_keyring": Json,"p_guest_keyring": Json,"p_invitee_wraps": Json,"p_ledger": Json,"p_new_group_profile_ct"?: string,"p_new_group_room_key"?: Json,"p_room_id": string }; Returns: Json
                           },
"find_assignment_room_number":
{ Args: { "p_lookup": string }; Returns: Json
                           },
"flag_group_keyring_rotation":
{ Args: { "p_group_id": string }; Returns: undefined
                           },
"fulfill_device_approval":
{ Args: { "p_account_generation": number,"p_request_id": string,"p_sealed_bundle": string }; Returns: undefined
                           },
"fulfill_reshare":
{ Args: { "p_generation": number,"p_group_id": string,"p_user_id": string,"p_wraps": Json }; Returns: undefined
                           },
"get_account_keys":
{ Args: { "p_user_ids": (string)[] }; Returns: Json
                           },
"get_assignment_room":
{ Args: { "p_member_token": string,"p_room_id": string }; Returns: Json
                           },
"get_assignment_room_initial_bill":
{ Args: { "p_room_id": string }; Returns: string
                           },
"get_assignment_room_key":
{ Args: { "p_room_id": string }; Returns: Json
                           },
"get_assignment_room_ledger_completion":
{ Args: { "p_completion_version": number,"p_member_token"?: string,"p_room_id": string }; Returns: Json
                           } |
{ Args: { "p_member_token"?: string,"p_room_id": string }; Returns: Json
                           },
"get_device_approval":
{ Args: { "p_request_id": string }; Returns: Json
                           },
"get_expense_content_versions":
{ Args: { "p_group_id": string,"p_versions": Json }; Returns: Json
                           },
"get_expense_contents":
{ Args: { "p_before_created_at"?: string,"p_before_id"?: string,"p_group_id": string,"p_limit"?: number }; Returns: Json
                           },
"get_expense_history":
{ Args: { "p_expense_id": string }; Returns: Json
                           },
"get_group_keyring_state":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"get_group_ledger_metadata":
{ Args: { "p_chat_version": number,"p_group_id": string }; Returns: Json
                           },
"get_group_pix":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: Json
                           },
"get_group_profile_photo":
{ Args: { "p_group_id": string,"p_photo_id": string }; Returns: string
                           },
"get_ledger_activity":
{ Args: { "p_before_id": number,"p_limit"?: number }; Returns: Json
                           },
"get_ledger_conversation":
{ Args: { "p_chat_version": number,"p_event_before_created_at": string,"p_event_before_id": number,"p_group_id": string,"p_limit": number,"p_message_before_created_at": string,"p_message_before_id": string }; Returns: Json
                           },
"get_ledger_expense_context":
{ Args: { "p_expense_id": string }; Returns: Json
                           },
"get_ledger_portfolio_since":
{ Args: { "p_chat_version": number,"p_fact_limit": number,"p_known": Json }; Returns: Json
                           } |
{ Args: { "p_chat_version": number,"p_fact_limit": number,"p_fact_version": number,"p_known": Json }; Returns: Json
                           },
"get_ledger_settlement_group":
{ Args: { "p_settlement_id": string }; Returns: Json
                           },
"get_ledger_since":
{ Args: { "p_after_seq": number,"p_group_id": string,"p_limit"?: number }; Returns: Json
                           } |
{ Args: { "p_after_seq": number,"p_fact_version": number,"p_group_id": string,"p_limit": number }; Returns: Json
                           },
"get_my_expense_contents":
{ Args: { "p_before_created_at"?: string,"p_before_id"?: string,"p_limit"?: number }; Returns: Json
                           },
"get_my_keyring_state":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_pix":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_pix_copies":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_my_profile":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_or_create_dm":
{ Args: { "p_commitment"?: string,"p_creator_generation"?: number,"p_group_id"?: string,"p_signature"?: string,"p_user_id": string,"p_wraps": Json }; Returns: Json
                           },
"get_push_blockers":
{ Args: { "p_actor_id": string }; Returns: (string)[]
                           },
"get_room_finalization_participants":
{ Args: { "p_expected_revision": number,"p_room_id": string }; Returns: Json
                           },
"get_user_blocks":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_vendor_charges":
{ Args: { "p_before_created_at": string,"p_before_id": string,"p_limit": number,"p_wire_version": number }; Returns: Json
                           },
"get_vendor_charges_today":
{ Args: { "p_before_confirmed_at": string,"p_before_id": string,"p_confirmed_from": string,"p_confirmed_until": string,"p_limit": number }; Returns: Json
                           },
"increment_rate_limit":
{ Args: { "p_bucket": string,"p_limit": number,"p_subject": string,"p_window_seconds": number }; Returns: boolean
                           },
"invite_member":
{ Args: { "p_group_id": string,"p_user_id": string,"p_wraps": Json }; Returns: Json
                           },
"is_member":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: boolean
                           },
"is_member_or_invited":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: boolean
                           },
"is_reserved_handle":
{ Args: { "p_handle": string }; Returns: boolean
                           },
"issue_ledger_guest_claim":
{ Args: { "p_current_epoch": number,"p_expected_version_no": number,"p_guest_id": string,"p_preview_schema": number,"p_sealed_keyring": string,"p_sealed_preview": string }; Returns: Json
                           } |
{ Args: { "p_current_epoch": number,"p_expected_version_no": number,"p_guest_id": string,"p_preview_schema": number,"p_sealed_keyring": string,"p_sealed_preview": string,"p_token": string }; Returns: Json
                           },
"join_assignment_room":
{ Args: { "p_join_token": string,"p_member_token": string,"p_participant_id": string,"p_person_ct": string,"p_room_id": string }; Returns: Json
                           },
"join_via_link":
{ Args: { "p_token": string }; Returns: Json
                           },
"leave_group":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"ledger_event_json":
{ Args: { "p_event_id": number }; Returns: Json
                           },
"ledger_group_metadata_json":
{ Args: { "p_chat_version": number,"p_group_id": string,"p_viewer": string }; Returns: Json
                           },
"ledger_me_json":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"ledger_user_profile_json":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"list_account_key_backups":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"list_device_approval_requests":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"list_hosted_assignment_rooms":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"list_my_devices":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"list_my_open_assignment_rooms":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"list_open_assignment_rooms":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"live_assignment_room_numbers":
{ Args: { "p_lookup": string }; Returns: {
              "invite_ct": string,"room_id": string
            }[]
                           },
"lock_group":
{ Args: { "p_group_id": string }; Returns: undefined
                           },
"lookup_user_by_handle":
{ Args: { "p_handle": string }; Returns: Json
                           },
"mark_read":
{ Args: { "p_group_id": string,"p_last_read_message_id": string }; Returns: undefined
                           },
"mark_report_notified":
{ Args: { "p_report_id": string }; Returns: undefined
                           },
"move_assignment_room_share_member":
{ Args: { "p_from_item_id": string,"p_member_token": string,"p_participant_id": string,"p_room_id": string,"p_to_item_id": string }; Returns: Json
                           },
"next_ledger_seq":
{ Args: { "p_group_id": string }; Returns: number
                           },
"preview_invite_link":
{ Args: { "p_preview_version": number,"p_token": string }; Returns: Json
                           },
"purge_realtime_message":
{ Args: { "p_message_id": string }; Returns: undefined
                           },
"put_assignment_room_owner_key":
{ Args: { "p_account_generation": number,"p_ct": string,"p_expected_ct": string,"p_room_id": string }; Returns: undefined
                           },
"put_group_pix":
{ Args: { "p_ct": string,"p_epoch": number,"p_group_id": string,"p_own_ct": string }; Returns: undefined
                           },
"put_my_pix":
{ Args: { "p_account_generation": number,"p_ct": string }; Returns: undefined
                           } |
{ Args: { "p_account_generation": number,"p_ct": string,"p_expected_ct": string,"p_owner_id": string }; Returns: undefined
                           },
"read_apple_credential_for_revocation":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"read_report_chat_binding":
{ Args: { "p_message_id": string,"p_reporter_id": string,"p_target_user_id": string }; Returns: Json
                           },
"rebalance_assignment_room_shared_item":
{ Args: { "p_item_id": string,"p_room_id": string }; Returns: undefined
                           },
"record_vendor_charge":
{ Args: { "p_account_generation": number,"p_charge_id": string,"p_ct": string }; Returns: Json
                           },
"redeem_assignment_room_ledger_guest":
{ Args: { "p_member_token": string,"p_room_id": string }; Returns: Json
                           } |
{ Args: { "p_member_token": string,"p_room_id": string,"p_shown_at_seq": number }; Returns: Json
                           },
"redeem_ledger_guest_claim":
{ Args: { "p_token": string }; Returns: Json
                           } |
{ Args: { "p_shown_at_seq": number,"p_token": string }; Returns: Json
                           },
"refresh_assignment_room_member":
{ Args: { "p_member_token": string,"p_room_id": string }; Returns: Json
                           },
"register_account_keys":
{ Args: { "p_device_label"?: string,"p_encryption_public_key": string,"p_endorsement"?: string,"p_identity_public_key": string }; Returns: Json
                           },
"register_device":
{ Args: { "p_label": string }; Returns: Json
                           },
"remove_assignment_room_participant":
{ Args: { "p_expected_revision": number,"p_join_token": string,"p_participant_id": string,"p_room_id": string }; Returns: Json
                           },
"remove_member":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: Json
                           },
"renew_ledger_guest_claim":
{ Args: { "p_guest_id": string,"p_sealed_preview": string,"p_token": string }; Returns: Json
                           },
"report_content":
{ Args: { "p_commitment": string,"p_ct_digest": string,"p_details": string,"p_message_id": string,"p_message_snapshot": string,"p_reason": string,"p_reporter_id": string,"p_target_user_id": string }; Returns: {
              "details": string,"group_id": string,"message_snapshot": string,"notified_at": string,"reason": Database["public"]['Enums']["report_reason"],"report_id": string,"reporter_handle": string,"target_handle": string
            }[]
                           },
"reserve_group_id":
{ Args: { "p_group_id": string }; Returns: undefined
                           },
"resolve_ledger_guest_claim":
{ Args: { "p_preview_version": number,"p_token": string }; Returns: Json
                           },
"resolve_report":
{ Args: { "p_note": string,"p_report_id": string,"p_status": string }; Returns: undefined
                           },
"respond_device_approval":
{ Args: { "p_approver_nonce": string,"p_request_id": string }; Returns: undefined
                           },
"retire_closed_bot_group":
{ Args: { "p_expected_ledger_version": number,"p_group_id": string }; Returns: boolean
                           },
"reveal_device_approval":
{ Args: { "p_ephemeral_public_key": string,"p_request_id": string,"p_requester_nonce": string }; Returns: undefined
                           },
"revoke_device":
{ Args: { "p_device_id": string,"p_encryption_public_key": string,"p_endorsement": string,"p_expected_generation": number,"p_identity_public_key": string }; Returns: undefined
                           },
"revoke_ledger_guest_claim":
{ Args: { "p_guest_id": string }; Returns: Json
                           },
"room_ledger_version_fields":
{ Args: { "p_args": Json,"p_extra_keys": (string)[] }; Returns: {
              "author_generation": number,"client_id": string,"content_ct": string,"epoch": number,"expected_version_no": number,"expense_id": string,"group_id": string,"guest_ids": (string)[],"lifecycle": Database["public"]['Enums']["expense_status"],"money_ct": string,"participant_user_ids": (string)[],"prev_hash": string,"room_bill_ct": string,"schema_version": number,"signature": string,"version_hash": string,"version_no": number
            }[]
                           },
"room_participant_routes_to_account":
{ Args: { "p_room_id": string,"p_user_id": string }; Returns: boolean
                           },
"rotate_assignment_room_join":
{ Args: { "p_join_token": string,"p_room_id": string }; Returns: Json
                           } |
{ Args: { "p_join_token": string,"p_known_revision": number,"p_room_id": string }; Returns: Json
                           },
"rotate_group_epoch":
{ Args: { "p_commitment": string,"p_creator_generation": number,"p_expected_epoch": number,"p_group_id": string,"p_signature": string,"p_wraps": Json }; Returns: Json
                           },
"sealed_assignment_room_snapshot":
{ Args: { "p_host": boolean,"p_room_id": string,"p_self_participant_id": string }; Returns: Json
                           },
"sealed_assignment_room_summary":
{ Args: { "p_room_id": string }; Returns: Json
                           },
"sealed_chat_message_json":
{ Args: { "p_message_id": string }; Returns: Json
                           },
"sealed_room_opened_payload":
{ Args: { "p_room_id": string }; Returns: Json
                           },
"sealed_vendor_charge_json":
{ Args: { "p_charge": Omit<Database["public"]['Tables']["vendor_charges"]['Row'], Database["public"]['Tables']["vendor_charges"]['ComputedFields']> }; Returns: Json
                           },
"send_message":
{ Args: { "p_client_id": string,"p_commitment": string,"p_ct": string,"p_epoch": number,"p_group_id": string,"p_sender_generation": number,"p_signature": string }; Returns: Json
                           },
"send_nudge":
{ Args: { "p_group_id": string,"p_user_id": string }; Returns: Json
                           },
"set_assignment_room_claim":
{ Args: { "p_expected_item_revision": number,"p_item_id": string,"p_member_token": string,"p_participant_id": string,"p_room_id": string,"p_ticks": number }; Returns: Json
                           },
"set_assignment_room_item_claims":
{ Args: { "p_claims": Json,"p_expected_item_revision": number,"p_item_id": string,"p_room_id": string }; Returns: Json
                           },
"set_assignment_room_item_split_mode":
{ Args: { "p_expected_item_revision": number,"p_item_id": string,"p_room_id": string,"p_split_mode": string }; Returns: Json
                           },
"set_assignment_room_number":
{ Args: { "p_invite_ct": string,"p_lookup": string,"p_room_id": string }; Returns: Json
                           },
"set_assignment_room_participant_done":
{ Args: { "p_done": boolean,"p_member_token": string,"p_room_id": string }; Returns: Json
                           },
"set_assignment_room_share_member":
{ Args: { "p_item_id": string,"p_member": boolean,"p_member_token": string,"p_participant_id": string,"p_room_id": string }; Returns: Json
                           },
"set_group_avatar":
{ Args: { "p_expected_profile_revision": number,"p_group_id": string,"p_photo_ct"?: string,"p_photo_id"?: string,"p_profile_ct": string,"p_profile_epoch": number }; Returns: Json
                           },
"split_assignment_room_leftovers":
{ Args: { "p_items": Json,"p_participant_ids": Json,"p_room_id": string }; Returns: Json
                           },
"store_account_key_backup":
{ Args: { "p_credential_id_digest": string,"p_generation": number,"p_sealed_bundle": string }; Returns: Json
                           },
"store_apple_credential":
{ Args: { "p_apple_subject": string,"p_refresh_token_encrypted": string,"p_user_id": string }; Returns: undefined
                           },
"store_keyring_wraps":
{ Args: { "p_actor": string,"p_group_id": string,"p_wraps": Json }; Returns: number
                           },
"touch_device":
{ Args: { "p_device_id": string }; Returns: undefined
                           },
"try_charge_group_departure":
{ Args: { "p_actor": string,"p_bucket": string,"p_group_id": string }; Returns: boolean
                           },
"unarchive_group":
{ Args: { "p_group_id": string }; Returns: Json
                           },
"unblock_user":
{ Args: { "p_user_id": string }; Returns: Json
                           },
"update_profile":
{ Args: { "p_handle"?: string,"p_name"?: string,"p_notification_preferences"?: Json }; Returns: Json
                           },
"upload_self_wraps":
{ Args: { "p_group_id": string,"p_wraps": Json }; Returns: undefined
                           }
          }
          Enums: {
            "event_kind": "expense_created"|"expense_edited"|"expense_deleted"|"expense_restored"|"settlement_recorded"|"settlement_voided"|"member_invited"|"member_joined"|"member_left"|"member_removed"|"guest_claimed"|"nudge"|"assignment_room_opened","expense_status": "active"|"deleted","group_kind": "group"|"dm","member_status": "invited"|"accepted","participant_kind": "user"|"guest","report_reason": "assedio"|"discurso_de_odio"|"ameaca_ou_violencia"|"conteudo_sexual"|"golpe_ou_spam"|"outro","report_status": "open"|"resolved"|"dismissed"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "graphql_public": {
          Enums: {
            
          }
        },"public": {
          Enums: {
            "event_kind": ["expense_created", "expense_edited", "expense_deleted", "expense_restored", "settlement_recorded", "settlement_voided", "member_invited", "member_joined", "member_left", "member_removed", "guest_claimed", "nudge", "assignment_room_opened"],"expense_status": ["active", "deleted"],"group_kind": ["group", "dm"],"member_status": ["invited", "accepted"],"participant_kind": ["user", "guest"],"report_reason": ["assedio", "discurso_de_odio", "ameaca_ou_violencia", "conteudo_sexual", "golpe_ou_spam", "outro"],"report_status": ["open", "resolved", "dismissed"]
          }
        }
} as const
