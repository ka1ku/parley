import type { Json } from "@parley/core";

export type MessageDirection = "in" | "out";

export type MessageStatus = "received" | "queued" | "sending" | "sent" | "delivered" | "failed";

export type ConversationRow = {
  id: string;
  is_group: boolean;
  card_sent: boolean;
};

export type ProviderChatRow = {
  conversation_id: string;
  provider_chat_id: string;
};

export type ParticipantRow = {
  conversation_id: string;
  handle: string;
};

export type PersonRow = {
  handle: string;
  name: string | null;
  asked_name_at: string | null;
  name_asks: number;
  turns_since_ask: number;
  updated_at: string;
};

export type MessageRow = {
  id: string;
  conversation_id: string;
  direction: MessageDirection;
  parts: Json;
  status: MessageStatus;
  idempotency_key: string | null;
  provider_message_id: string | null;
  sender_handle: string | null;
  last_error: string | null;
  attempts: number;
  not_before: string;
  sent_at: string | null;
  created_at: string;
};

export type MessageActionRow = {
  message_id: string;
  action: string;
  data: Json;
};

export type FollowUpRow = {
  chat_id: string;
  handle: string;
  data: Json;
  expires_at: string;
};

export type ReleaseModeRow = {
  id: boolean;
  mode: string;
};

type Table<Row, Insert, Relationships extends unknown[] = []> = {
  Row: Row;
  Insert: Insert;
  Update: Partial<Row>;
  Relationships: Relationships;
};

export type ConversationInsert = Partial<ConversationRow>;

export type PersonInsert = { handle: string } & Partial<Omit<PersonRow, "handle">>;

export type MessageInsert = {
  conversation_id: string;
  direction: MessageDirection;
  parts: Json;
  status: MessageStatus;
} & Partial<Omit<MessageRow, "conversation_id" | "direction" | "parts" | "status">>;

export type MessageActionInsert = { message_id: string; action: string; data?: Json };

export type FollowUpInsert = { chat_id: string; handle: string; expires_at: string; data?: Json };

export type ReleaseModeInsert = Partial<ReleaseModeRow>;

type ProviderChatKey = {
  foreignKeyName: "provider_chats_conversation_id_fkey";
  columns: ["conversation_id"];
  isOneToOne: true;
  referencedRelation: "conversations";
  referencedColumns: ["id"];
};

type ParticipantKey = {
  foreignKeyName: "participants_conversation_id_fkey";
  columns: ["conversation_id"];
  isOneToOne: false;
  referencedRelation: "conversations";
  referencedColumns: ["id"];
};

type MessageKey = {
  foreignKeyName: "messages_conversation_id_fkey";
  columns: ["conversation_id"];
  isOneToOne: false;
  referencedRelation: "conversations";
  referencedColumns: ["id"];
};

type MessageActionKey = {
  foreignKeyName: "message_actions_message_id_fkey";
  columns: ["message_id"];
  isOneToOne: true;
  referencedRelation: "messages";
  referencedColumns: ["id"];
};

export type ParleyTables = {
  conversations: Table<ConversationRow, ConversationInsert>;
  provider_chats: Table<ProviderChatRow, ProviderChatRow, [ProviderChatKey]>;
  participants: Table<ParticipantRow, ParticipantRow, [ParticipantKey]>;
  people: Table<PersonRow, PersonInsert>;
  messages: Table<MessageRow, MessageInsert, [MessageKey]>;
  message_actions: Table<MessageActionRow, MessageActionInsert, [MessageActionKey]>;
  follow_ups: Table<FollowUpRow, FollowUpInsert>;
  release_mode: Table<ReleaseModeRow, ReleaseModeInsert>;
};

export type ParleyFunctions = {
  record_inbound: {
    Args: {
      p_chat_id: string;
      p_is_group: boolean;
      p_message_id: string;
      p_parts: Json;
      p_sender_handle: string;
    };
    Returns: { conversation_id: string; message_id: string }[];
  };
  conversation_for: { Args: { p_handles: string[] }; Returns: string };
  claim_outbound: {
    Args: { p_id?: string; p_limit?: number };
    Returns: MessageRow[];
    SetofOptions: { from: "*"; to: "messages"; isOneToOne: false; isSetofReturn: true };
  };
  sync_group_members: {
    Args: { p_chat_id: string; p_handles: string[] };
    Returns: undefined;
  };
  mushy_removed: { Args: { p_chat_id: string }; Returns: undefined };
  mushy_back: { Args: { p_chat_id: string }; Returns: string };
  group_conversation: { Args: { p_chat_id: string }; Returns: string };
  removed_chats: { Args: never; Returns: string[] };
  beta_allows: { Args: { p_chat_id: string; p_sender: string }; Returns: boolean };
};

export type ParleySchema = {
  __InternalSupabase: { PostgrestVersion: "14.18" };
  public: {
    Tables: ParleyTables;
    Views: { [_ in never]: never };
    Functions: ParleyFunctions;
    Enums: { message_direction: MessageDirection; message_status: MessageStatus };
    CompositeTypes: { [_ in never]: never };
  };
};
