import axios from 'axios';
import { httpClient } from '../utils/http-client.js';
import { log } from '../utils/logger.js';

const BASE_URL = process.env.FEISHU_API_BASE || 'https://open.feishu.cn/open-apis';

// ── Token 管理（带缓存）───────────────────────────────────────────────────────

let cachedToken = '';
let tokenExpire = 0;

export async function getTenantToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpire) return cachedToken;
  const res = await httpClient.post<{ tenant_access_token: string; expire: number }>(
    '/auth/v3/tenant_access_token/internal',
    { app_id: process.env.FEISHU_APP_ID!, app_secret: process.env.FEISHU_APP_SECRET! },
    { service: 'feishu-token', retries: 0, timeout: 10_000 },
  );
  cachedToken = res.tenant_access_token;
  tokenExpire = Date.now() + (res.expire - 60) * 1000;
  log({ level: 'debug', action: 'feishu_token', detail: `token缓存更新，有效期 ${res.expire}s` });
  return cachedToken;
}

// ── 图片下载（需要 responseType: arraybuffer，降级走原生 axios）────────────────

export async function downloadFeishuImage(imageKey: string): Promise<string> {
  const token = await getTenantToken();
  const { data } = await axios.get(`${BASE_URL}/im/v1/images/${imageKey}`, {
    headers: { Authorization: `Bearer ${token}` },
    responseType: 'arraybuffer',
    timeout: 15_000,
  });
  return Buffer.from(data).toString('base64');
}

// ── 消息发送 ──────────────────────────────────────────────────────────────────

export async function sendReply(openId: string, payload: { text?: string; tags?: string[]; summary?: string }) {
  const token = await getTenantToken();
  const text = payload.text || `✅ 已收录\n🏷️ ${(payload.tags || []).join(' · ')}\n📝 ${payload.summary || ''}`;
  await httpClient.post(
    '/im/v1/messages?receive_id_type=open_id',
    { receive_id: openId, msg_type: 'text', content: JSON.stringify({ text }) },
    {
      service: 'feishu',
      headers: { Authorization: `Bearer ${token}` },
      timeout: 10_000,
      retries: 2,
    },
  );
  log({ level: 'info', action: 'feishu_reply', senderId: openId, detail: `发送给 ${openId.slice(0, 12)}，内容 ${text.length} 字` });
}
