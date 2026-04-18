export interface FeishuMessageEvent {
  schema: string;
  event_id: string;
  event_type: string;
  create_time: string;
  token: string;
  app_id: string;
  tenant_key: string;
  message: {
    message_id: string;
    create_time: string;
    chat_id: string;
    chat_type: string;
    message_type: string;
    content: string;
  };
  sender: {
    sender_id: { open_id: string; union_id: string; user_id: string | null };
    sender_type: string;
    tenant_key: string;
  };
}

export interface NoteRecord {
  content: string;
  summary?: string;
  tags?: string[];
  series?: string[];  // 归档专题
  created_at: string;
  diary_date: string;
  source_url?: string;
}

export interface AIResult {
  tags: string[];
  summary: string;
}
