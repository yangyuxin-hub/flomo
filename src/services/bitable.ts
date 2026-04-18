import { httpClient } from '../utils/http-client.js';
import { getTenantToken } from './feishu.js';
import { log } from '../utils/logger.js';

const BASE_URL = process.env.FEISHU_API_BASE || 'https://open.feishu.cn/open-apis';
const APP_TOKEN = () => process.env.BITABLE_APP_TOKEN!;
const TABLE_ID = () => process.env.BITABLE_TABLE_ID!;

// ── 写入笔记记录 ──────────────────────────────────────────────────────────────

export async function createNoteRecord(note: {
  content: string;
  created_at: string;
  diary_date: string;
  source_url?: string;
}): Promise<string> {
  const token = await getTenantToken();
  const createdAtTs = Math.floor(new Date(note.created_at).getTime() / 1000);
  const diaryDateTs = Math.floor(new Date(note.diary_date).getTime() / 1000);
  const fields: Record<string, unknown> = {
    content: note.content,
    created_at: createdAtTs,
    diary_date: diaryDateTs,
  };
  if (note.source_url) fields.source_url = note.source_url;

  const res = await httpClient.post<{ code: number; data: { record: { record_id: string } } }>(
    `/bitable/v1/apps/${APP_TOKEN()}/tables/${TABLE_ID()}/records`,
    { fields },
    {
      service: 'bitable',
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15_000,
      retries: 2,
    },
  );
  if (res.code !== 0) throw new Error(`bitable write failed: ${res.code}`);
  const recordId = res.data.record.record_id;
  log({ level: 'debug', action: 'bitable_write', recordId, detail: `diary_date=${note.diary_date}，content ${note.content.length} 字` });
  return recordId;
}

// ── 更新 AI 标签和摘要 ────────────────────────────────────────────────────────

export async function updateNoteAI(recordId: string, summary: string, tags: string[]) {
  const token = await getTenantToken();
  await httpClient.put(
    `/bitable/v1/apps/${APP_TOKEN()}/tables/${TABLE_ID()}/records/${recordId}`,
    { fields: { summary, tags } },
    {
      service: 'bitable',
      headers: { Authorization: `Bearer ${token}` },
      timeout: 15_000,
      retries: 2,
    },
  );
  log({ level: 'debug', action: 'bitable_update', recordId, detail: `更新 tags=[${tags.join(',')}]，summary=${summary.slice(0, 40)}` });
}
