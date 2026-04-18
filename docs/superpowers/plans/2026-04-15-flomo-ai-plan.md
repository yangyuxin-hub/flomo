# flomo AI 版 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 搭建一个本地 Webhook 服务，接收飞书事件，调用 Claude AI 处理内容，写入飞书多维表格和文档，实现 AI 知识管理和日记功能。

**Architecture:** 本地 Node.js + Express 接收飞书 Webhook，解析消息后先写多维表格，再调用 Claude 中转 API 生成标签和摘要，最后更新飞书文档日记。

**Tech Stack:** Node.js + Express + TypeScript, 飞书 Open API, Claude 中转 API

---

## 文件结构

```
flomo/
├── src/
│   ├── index.ts              # 入口，启动 HTTP 服务
│   ├── routes/
│   │   └── webhook.ts        # 飞书 Webhook 路由
│   ├── handlers/
│   │   ├── feishu.ts         # 飞书消息解析
│   │   └── ai.ts             # AI 处理（标签 + 摘要）
│   ├── services/
│   │   ├── bitable.ts        # 飞书多维表格写入
│   │   ├── doc.ts            # 飞书文档日记管理
│   │   └── claude.ts        # Claude API 调用
│   └── types/
│       └── index.ts          # 类型定义
├── .env                      # 环境变量（飞书密钥、AI 密钥）
├── tsconfig.json
└── package.json
```

---

## 前置步骤（Task 0）：环境准备

> 1. 用 lark-cli 初始化飞书多维表格结构
> 2. 确认 web-access CDP 环境可用

**Files:**
- Modify: `.env`（补充多维表格 token）

### Step 0.1: 配置 lark-cli 认证

先阅读 `lark-shared/SKILL.md` 了解认证方式。
```bash
lark-cli auth login
# 按提示输入飞书应用凭证（App ID + App Secret）
```

- [ ] **Step 0.2: 创建一个新的多维表格 Base**

```bash
lark-cli base +base-create --name "flomo AI 知识库"
```

Expected: 返回 `base_id`（即 app_token），复制备用。
访问链接：`https://your-domain/base/{base_id}`

- [ ] **Step 0.3: 获取默认 table_id**

```bash
lark-cli base +table-list --base-token {刚拿到的base_id}
```

Default Table 通常 ID 为 `tbl_default`，记录下来。

- [ ] **Step 0.4: 创建 `flomo_notes` 表**

```bash
lark-cli base +table-create --base-token {base_id} --name "flomo_notes"
```

记录返回的 `table_id`。

- [ ] **Step 0.5: 创建字段**

先获取当前字段列表：
```bash
lark-cli base +field-list --base-token {base_id} --table-id {table_id}
```

创建所需字段（字段名精确，顺序无关）：

```bash
# content 文本字段（默认字段，可以重命名或跳过）
# tags 多选字段
lark-cli base +field-create --base-token {base_id} --table-id {table_id} \
  --json '{"field_name": "tags", "type": 4}'

# summary 文本字段
lark-cli base +field-create --base-token {base_id} --table-id {table_id} \
  --json '{"field_name": "summary", "type": 1}'

# diary_date 日期字段
lark-cli base +field-create --base-token {base_id} --table-id {table_id} \
  --json '{"field_name": "diary_date", "type": 5}'

# series 多选字段（归档专题）
lark-cli base +field-create --base-token {base_id} --table-id {table_id} \
  --json '{"field_name": "series", "type": 4}'

# source_url 文本字段（来源链接）
lark-cli base +field-create --base-token {base_id} --table-id {table_id} \
  --json '{"field_name": "source_url", "type": 1}'
```

> 字段 type 对照：1=文本, 4=多选, 5=日期。`+field-list` 可查看完整类型映射。

- [ ] **Step 0.6: 获取文档文件夹 token**

在飞书云空间建一个文件夹存放日记文档，记录其 folder_token：
```bash
lark-cli drive folder create --name "flomo 日记"
```

- [ ] **Step 0.7: 填写 .env**

```
BITABLE_APP_TOKEN={base_id}
BITABLE_TABLE_ID={table_id}
DOC_FOLDER_TOKEN={folder_token}
```

- [ ] **Step 0.8: 提交**

```bash
git add .env
git commit -m "chore: 补充 lark-cli 初始化后的真实 token"
```

- [ ] **Step 0.9: 确认 web-access CDP 环境**

```bash
node "$CLAUDE_SKILL_DIR/scripts/check-deps.mjs"
```

Expected: 输出 `Node.js OK`, `Chrome OK`, `Proxy connected`

如果失败：
- 需要 Node.js 22+
- Chrome 地址栏打开 `chrome://inspect/#remote-debugging`，勾选 `Allow remote debugging`
- 重启 Chrome 后重试

---

## Task 1: 项目初始化

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/index.ts`
- Create: `src/types/index.ts`

- [ ] **Step 1: 创建 package.json**

```json
{
  "name": "flomo-ai",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "start": "tsx src/index.ts",
    "organize": "tsx src/scripts/organize.ts"
  },
  "dependencies": {
    "express": "^4.18.2",
    "axios": "^1.6.0",
    "dotenv": "^16.3.1"
  },
  "devDependencies": {
    "tsx": "^4.7.0",
    "typescript": "^5.3.0",
    "@types/express": "^4.17.21",
    "@types/node": "^20.10.0"
  }
}
```

- [ ] **Step 2: 创建 tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "outDir": "dist",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

- [ ] **Step 3: 创建 src/types/index.ts**

```typescript
export interface FeishuMessageEvent {
  schema: string;
  header: {
    event_id: string;
    event_type: string;
    create_time: string;
    token: string;
    app_id: string;
    tenant_key: string;
  };
  event: {
    sender: { sender_id: { open_id: string }; sender_type: string };
    message: {
      message_id: string;
      create_time: string;
      chat_id: string;
      chat_type: string;
      message_type: string;
      content: string;
    };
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
```

- [ ] **Step 4: 创建 src/index.ts**

```typescript
import express from 'express';
import { webhookRouter } from './routes/webhook.js';

const app = express();
app.use(express.json());

app.use('/webhook', webhookRouter);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Flomo AI 服务运行在 http://localhost:${PORT}`);
});
```

- [ ] **Step 5: 创建 src/routes/webhook.ts**

```typescript
import { Router } from 'express';
import { handleFeishuMessage } from '../handlers/feishu.js';

export const webhookRouter = Router();

webhookRouter.post('/', async (req, res) => {
  const event = req.body;
  console.log('收到飞书事件:', JSON.stringify(event, null, 2));
  try {
    await handleFeishuMessage(event);
    res.send({ code: 0, msg: 'ok' });
  } catch (err) {
    console.error('处理失败:', err);
    res.status(500).send({ code: 1, msg: '处理失败' });
  }
});
```

- [ ] **Step 6: 创建 .env 示例**

```
# 飞书
FEISHU_APP_ID=cli_xxxxxxxxxxxx
FEISHU_APP_SECRET=xxxxxxxxxxxxxxxxxxxx
FEISHU_VERIFICATION_TOKEN=xxxxxxxxxxxxxxxx

# Claude 中转
ANTHROPIC_BASE_URL=https://luckycodecc.cn/claude
ANTHROPIC_AUTH_TOKEN=sk-yIvRp1ndxpNBV2fXMMJzM4MphHqIIKVZj33BLX5X6E9Db3LJ

# 飞书 API
FEISHU_API_BASE=https://open.feishu.cn/open-apis

# 飞书多维表格
BITABLE_APP_TOKEN=
BITABLE_TABLE_ID=

# 飞书文档
DOC_FOLDER_TOKEN=

# 专题配置（在 data/series-config.json 中配置）
```

> 专题配置文件在 Task 4 Step 1 创建后补充内容：
> ```json
> { "series": [{ "name": "Claude Code 学习", "doc_token": "...", "keywords": ["Claude Code"] }] }
> ```

- [ ] **Step 7: 安装依赖并验证服务启动**

Run: `cd "D:/openclaw/ai实习/flomo" && npm install`
Run: `npm run dev`
Expected: `Flomo AI 服务运行在 http://localhost:3000`

- [ ] **Step 8: 提交**

```bash
cd "D:/openclaw/ai实习/flomo"
git init
git add package.json tsconfig.json src .env.example
git commit -m "feat: 项目初始化，搭建 Node.js + Express + TypeScript 骨架"
```

---

## Task 2: 飞书消息解析 + CDP 网页抓取

**Files:**
- Create: `src/handlers/feishu.ts`
- Create: `src/services/cdp.ts`
- Create: `src/services/feishu.ts`

- [ ] **Step 1: 实现飞书图片下载服务**

```typescript
// src/services/feishu.ts
import axios from 'axios';

// 获取飞书 Tenant Access Token
let cachedToken = '';
let tokenExpire = 0;

async function getTenantToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpire) return cachedToken;
  const { data } = await axios.post(
    `${process.env.FEISHU_API_BASE}/auth/v3/tenant_access_token/internal`,
    { app_id: process.env.FEISHU_APP_ID!, app_secret: process.env.FEISHU_APP_SECRET! }
  );
  cachedToken = data.tenant_access_token;
  tokenExpire = Date.now() + (data.expire - 60) * 1000;
  return cachedToken;
}

// 下载飞书图片，转 base64
export async function downloadFeishuImage(imageKey: string): Promise<string> {
  const token = await getTenantToken();
  const { data } = await axios.get(
    `${process.env.FEISHU_API_BASE}/im/v1/images/${imageKey}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'arraybuffer',
    }
  );
  return Buffer.from(data).toString('base64');
}
```

- [ ] **Step 2: 实现 CDP 抓取服务**

```typescript
// src/services/cdp.ts
// 通过用户本地 Chrome 的 CDP 会话抓取网页内容，绕过反爬
const CDP = 'http://localhost:3456';

export interface FetchResult {
  title: string;
  content: string;
  url: string;
}

// 检测消息中是否包含 URL
export function extractUrl(text: string): string | null {
  const match = text.match(/https?:\/\/[^\s<>"{}|\\^`\[\]]+/);
  return match ? match[0] : null;
}

// 用 CDP 抓取页面正文
export async function fetchPageContent(url: string): Promise<FetchResult> {
  // 1. 新建后台 tab
  const newTab = await fetch(`${CDP}/new?url=${encodeURIComponent(url)}`);
  const { targetId } = await newTab.json();

  try {
    // 2. 等待页面加载
    await new Promise((r) => setTimeout(r, 3000));

    // 3. 提取正文（公众号用 #js_content）
    const result = await fetch(`${CDP}/eval?target=${targetId}`, {
      method: 'POST',
      body: `
        (function() {
          var el = document.querySelector('#js_content') || document.querySelector('.article-content');
          return {
            title: (document.querySelector('#activity-name') || {innerText:document.title}).innerText,
            content: el ? el.innerText.slice(0, 8000) : document.body.innerText.slice(0, 5000)
          };
        })()
      `,
    });
    const data = await result.json();
    return { title: data.title || '', content: data.content || '', url };
  } finally {
    // 4. 关闭 tab
    await fetch(`${CDP}/close?target=${targetId}`);
  }
}
```

- [ ] **Step 3: 实现消息解析 + 图片/文字路由**

```typescript
// src/handlers/feishu.ts
import { FeishuMessageEvent } from '../types/index.js';
import { extractUrl, fetchPageContent } from '../services/cdp.js';
import { downloadFeishuImage, sendReply } from '../services/feishu.js';

export interface ParsedMessage {
  openId: string;
  content: string;
  sourceUrl?: string;
  title?: string;
  imageKey?: string;  // 图片专用
}

export function parseFeishuMessage(event: FeishuMessageEvent): ParsedMessage | null {
  const message = event.event?.message;
  if (!message) return null;
  const openId = event.event.sender.sender_id.open_id;

  if (message.message_type === 'text') {
    const parsed = JSON.parse(message.content);
    const text = parsed.text;
    const url = extractUrl(text);
    return url ? { openId, content: text, sourceUrl: url } : { openId, content: text };
  }

  // 图片消息
  if (message.message_type === 'image') {
    const parsed = JSON.parse(message.content);
    return { openId, content: '[图片]', sourceUrl: parsed.image_key, imageKey: parsed.image_key };
  }

  return null;
}
}

export async function handleFeishuMessage(event: FeishuMessageEvent) {
  const parsed = parseFeishuMessage(event);
  if (!parsed) { console.log('不支持的消息类型'); return; }

  let aiContent = parsed.content;
  let title: string | undefined;

  let aiContent = parsed.content;
  let title: string | undefined;
  let imageBase64: string | undefined;

  if (parsed.imageKey) {
    // 图片消息：下载并转 base64
    console.log(`检测到图片，正在下载: ${parsed.imageKey}`);
    try {
      imageBase64 = await downloadFeishuImage(parsed.imageKey);
      console.log(`图片下载成功，base64 长度: ${imageBase64.length}`);
    } catch (err) {
      console.error(`图片下载失败: ${err}`);
    }
  } else if (parsed.sourceUrl) {
    console.log(`检测到 URL，正在抓取: ${parsed.sourceUrl}`);
    try {
      const page = await fetchPageContent(parsed.sourceUrl);
      aiContent = page.content || parsed.content;
      title = page.title;
      console.log(`抓取成功，标题: ${title}，正文: ${aiContent.length}字`);
    } catch (err) {
      console.error(`抓取失败: ${err}`);
    }
  }

  console.log(`收到消息，长度: ${aiContent.length}`);
  // TODO: Task 3 — 这里会调用 AI 处理，完成后推送摘要给用户
}
```

> `sendReply` 已定义在 `src/services/feishu.ts`（Step 1），此处不再重复定义。
```

- [ ] **Step 4: 本地测试解析逻辑**

Run: `npm run dev`（已在 Task 1 启动）

发送纯文字：
```bash
curl -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{"schema":"2.0","header":{"event_id":"test","event_type":"im.message.receive_v1","create_time":"2026-04-15T10:00:00Z","token":"test","app_id":"cli_test","tenant_key":"test"},"event":{"sender":{"sender_id":{"open_id":"ou_test"},"sender_type":"user"},"message":{"message_id":"msg_test","create_time":"2026-04-15T10:00:00Z","chat_id":"oc_test","chat_type":"p2p","message_type":"text","content":"{\"text\":\"今天学到一个很棒的AI工具叫Cursor\"}"}}}'
```
Expected: 输出 `收到消息，长度: N`

发送含 URL 的文字：
```bash
curl -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{"schema":"2.0","header":{"event_id":"test2","event_type":"im.message.receive_v1","create_time":"2026-04-15T10:00:00Z","token":"test","app_id":"cli_test","tenant_key":"test"},"event":{"sender":{"sender_id":{"open_id":"ou_test"},"sender_type":"user"},"message":{"message_id":"msg_test2","create_time":"2026-04-15T10:00:00Z","chat_id":"oc_test","chat_type":"p2p","message_type":"text","content":"{\"text\":\"这篇公众号文章不错 https://mp.weixin.qq.com/s/test\"}"}}}'
```
Expected: 输出 `检测到 URL，正在抓取` → `抓取成功`

- [ ] **Step 5: 提交**

```bash
git add src/handlers/feishu.ts src/services/cdp.ts src/services/feishu.ts
git commit -m "feat: 解析飞书消息，检测URL，通过CDP抓取正文"
```

---

## Task 3: 接入飞书多维表格写入

**Files:**
- Create: `src/services/bitable.ts`
- Modify: `src/handlers/feishu.ts`（集成写入）

- [ ] **Step 1: 创建 bitable.ts 服务**

```typescript
import axios from 'axios';
import { NoteRecord } from '../types/index.js';

const BASE_URL = 'https://open.feishu.cn/open-apis';

function getClient() {
  return axios.create({
    baseURL: BASE_URL,
    headers: {
      'Content-Type': 'application/json',
    },
  });
}

// 获取 Tenant Access Token
let cachedToken = '';
let tokenExpire = 0;

export async function getTenantToken(): Promise<string> {
  if (cachedToken && Date.now() < tokenExpire) return cachedToken;

  const { data } = await getClient().post('/auth/v3/tenant_access_token/internal', {
    app_id: process.env.FEISHU_APP_ID!,
    app_secret: process.env.FEISHU_APP_SECRET!,
  });

  cachedToken = data.tenant_access_token;
  tokenExpire = Date.now() + (data.expire - 60) * 1000;
  return cachedToken;
}

// 写入一条笔记到多维表格
export async function createNoteRecord(note: NoteRecord): Promise<string> {
  const token = await getTenantToken();
  const { data } = await getClient().post(
    `/bitable/v1/apps/${process.env.BITABLE_APP_TOKEN}/tables/${process.env.BITABLE_TABLE_ID}/records`,
    {
      fields: {
        content: note.content,
        created_at: note.created_at,
        diary_date: note.diary_date,
        source_url: note.source_url || '',
        // AI 字段先留空，后续 Task 4 更新
      },
    },
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  return data.data.record.record_id;
}

// 根据 record_id 更新 AI 标签和摘要
export async function updateNoteAI(recordId: string, summary: string, tags: string[]) {
  const token = await getTenantToken();
  await getClient().put(
    `/bitable/v1/apps/${process.env.BITABLE_APP_TOKEN}/tables/${process.env.BITABLE_TABLE_ID}/records/${recordId}`,
    {
      fields: {
        summary,
        tags,
      },
    },
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
}
```

- [ ] **Step 2: 在 feishu handler 中集成写入**

```typescript
import { parseFeishuMessage } from './feishu.js';
import { createNoteRecord, updateNoteAI } from '../services/bitable.js';
import { processWithAI } from './ai.js';

export async function handleFeishuMessage(event: FeishuMessageEvent) {
  const parsed = parseFeishuMessage(event);
  if (!parsed) return;

  const now = new Date();
  const diaryDate = now.toISOString().split('T')[0]; // YYYY-MM-DD

  // 1. 写入多维表格
  const recordId = await createNoteRecord({
    content: parsed.content,
    created_at: now.toISOString(),
    diary_date: diaryDate,
  });

  console.log(`笔记写入成功, record_id: ${recordId}`);

  // 2. 异步调用 AI 处理（不阻塞响应）
  // 传入当天已有笔记和 openId，让 AI 带上下文打标签
  const { getNotesByDate } = await import('../services/doc.js');
  const todayNotes = await getNotesByDate(diaryDate);
  processWithAI(recordId, parsed.content, parsed.openId, todayNotes).catch(console.error);
}
```

- [ ] **Step 3: 提交**

```bash
git add src/services/bitable.ts src/handlers/feishu.ts
git commit -m "feat: 接入飞书多维表格，写入笔记记录"
```

---

## Task 4: 接入 Claude API（打标签 + 偏好学习）

**Files:**
- Create: `src/services/claude.ts`
- Create: `src/services/preferences.ts`
- Create: `data/user-preferences.md`
- Create: `data/series-config.json`  # 专题配置
- Create: `src/handlers/ai.ts`

- [ ] **Step 0: 创建偏好学习服务**

```typescript
// src/services/preferences.ts
import { readFileSync, appendFileSync, existsSync } from 'fs';
import { join } from 'path';

const PREF_FILE = join(process.cwd(), 'data', 'user-preferences.md');

export function getPreferences(): string {
  if (!existsSync(PREF_FILE)) return '';
  return readFileSync(PREF_FILE, 'utf-8');
}

export function appendPreference(keyword: string, preferredTag: string) {
  const line = `- "${keyword}" → ${preferredTag}\n`;
  appendFileSync(PREF_FILE, line, 'utf-8');
}
```

- [ ] **Step 1: 创建专题归档服务**

```typescript
// src/services/series.ts
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { getTenantToken } from './bitable.js';
import axios from 'axios';

const SERIES_CONFIG = join(process.cwd(), 'data', 'series-config.json');

interface SeriesItem {
  name: string;
  doc_token: string;
  keywords: string[];
}

export function getSeriesConfig(): SeriesItem[] {
  if (!existsSync(SERIES_CONFIG)) return [];
  return JSON.parse(readFileSync(SERIES_CONFIG, 'utf-8')).series || [];
}

// 判断笔记是否适合归入某个专题
function scoreSeries(content: string, series: SeriesItem): number {
  const lower = content.toLowerCase();
  const matched = series.keywords.filter(kw => lower.includes(kw.toLowerCase())).length;
  return matched / series.keywords.length; // 匹配比例
}

export interface ArchiveResult {
  seriesName?: string;
  confident: boolean;   // 高置信度，直接归档
  ask: boolean;         // 低置信度，需询问
  none: boolean;       // 不归档
  archive?: { seriesName: string; noteContent: string; archivedAt: string }; // 高置信度归档记录
}

// 归档到专题文档（追加到末尾），返回归档记录
async function archiveToSeries(series: SeriesItem, content: string, summary: string) {
  const token = await getTenantToken();
  await axios.post(
    `${process.env.FEISHU_API_BASE}/docx/v1/documents/${series.doc_token}/blocks/root/children`,
    {
      children: [{
        block_type: 2,
        text: {
          elements: [{ text_run: { content: `- ${content}\n  摘要: ${summary}` }}],
          style: null,
        },
      }],
    },
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );
  return { seriesName: series.name, noteContent: content, archivedAt: new Date().toISOString().split('T')[0] };
}

// 匹配专题并归档
export async function matchAndArchiveSeries(
  recordId: string,
  content: string,
  summary: string
): Promise<ArchiveResult> {
  const config = getSeriesConfig();
  if (!config.length) return { confident: false, ask: false, none: true };

  let best: { series: SeriesItem; score: number } | null = null;
  for (const s of config) {
    const score = scoreSeries(content, s);
    if (!best || score > best.score) best = { series: s, score };
  }

  if (!best || best.score < 0.3) return { confident: false, ask: false, none: true };
  if (best.score >= 0.6) {
    // 高置信度：直接归档
    const archive = await archiveToSeries(best.series, content, summary);
    return { seriesName: best.series.name, confident: true, ask: false, none: false, archive };
  }
  // 低置信度：询问用户
  return { seriesName: best.series.name, confident: false, ask: true, none: false };
}
```

- [ ] **Step 2: 创建 Claude 服务（含不确定询问）**

```typescript
import axios from 'axios';
import { AIResult } from '../types/index.js';
import { getPreferences } from './preferences.js';

export async function callClaudeAI(
  content: string,
  todayNotes: { time: string; content: string; tags: string[] }[],
  imageBase64?: string,
  forcedTag?: string  // 用户已指定的标签，跳过询问
): Promise<AIResult> {
  // 构建 prompt：含分类偏好 + 上下文
  const preferences = getPreferences();
  const prefSection = preferences ? `\n【用户的归类偏好】\n${preferences}` : '';

  // 如果用户已指定标签，直接用，只生成摘要
  if (forcedTag) {
    const { data } = await axios.post(
      `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
      {
        model: 'claude-sonnet-4-6',
        max_tokens: 512,
        messages: [{
          role: 'user',
          content: `请为以下内容生成一句话摘要（50字以内）：\n${content}\n\n只用 JSON 回复：\n{"tags": ["${forcedTag}"], "summary": "摘要"}`,
        }],
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      }
    );
    const text = data.content[0].text;
    const match = text.match(/\{[\s\S]*?\}/);
    return JSON.parse(match![0]);
  }

  const contextLines = todayNotes
    .map((n) => `- ${n.time}: ${n.content}`)
    .join('\n');
  const existingTags = [...new Set(todayNotes.flatMap((n) => n.tags))].join(', ');

  const systemPrompt = contextLines
    ? `【今日已有笔记】\n${contextLines}\n\n已有标签：${existingTags || '暂无'}${prefSection}\n\n请为以下新笔记打标签（参考已有标签避免重复），并生成摘要：`
    : `【用户的归类偏好】\n${preferences || '暂无'}\n\n请为以下笔记打标签，并生成摘要：`;

  // 构建消息内容：图片 + 文字
  const messageContent: object[] = [];
  if (imageBase64) {
    messageContent.push({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: imageBase64 },
    });
  }
  messageContent.push({ type: 'text', text: `${systemPrompt}\n${content}\n\n请用 JSON 格式回复：\n{"tags": ["标签1", "标签2"], "summary": "一句话摘要"}` });

  const { data } = await axios.post(
    `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
    {
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      messages: [{ role: 'user', content: messageContent }],
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    }
  );

  const text = data.content[0].text;
  const match = text.match(/\{[\s\S]*?\}/);
  if (!match) throw new Error('Claude 返回格式异常: ' + text);
  return JSON.parse(match[0]);
}
```

- [ ] **Step 2: 创建 AI handler（含不确定询问）**

```typescript
// src/handlers/ai.ts
import { callClaudeAI } from '../services/claude.js';
import { updateNoteAI } from '../services/bitable.js';
import { appendPreference } from '../services/preferences.js';
import { sendReply } from '../services/feishu.js';
import { getTenantToken } from '../services/bitable.js';

// 待确认队列：AI 拿不准时，先存这里，等用户回复
interface PendingItem {
  recordId: string;
  content: string;
  imageBase64?: string;
  timestamp: number;
  askSeries?: string;  // 专题询问
}
const pendingQueue = new Map<string, PendingItem>(); // openId → pendingItem

export async function processWithAI(
  recordId: string,
  content: string,
  openId: string,
  todayNotes: { time: string; content: string; tags: string[] }[],
  imageBase64?: string
) {
  console.log(`开始 AI 处理, record_id: ${recordId}`);
  try {
    const result = await callClaudeAI(content, todayNotes, imageBase64);

    if ('ask' in result && result.ask) {
      // AI 拿不准，主动问用户
      pendingQueue.set(openId, { recordId, content, imageBase64, timestamp: Date.now() });
      await sendReply(openId, { text: `🤔 ${result.question}\n直接回复标签名即可` });
      console.log(`AI 询问用户，record_id: ${recordId}`);
      return;
    }

    // AI 能归类：直接入库
    console.log(`AI 结果: tags=${result.tags.join(',')}, summary=${result.summary}`);
    await updateNoteAI(recordId, result.summary, result.tags);

    // 判断是否归档到专题文档
    const { matchAndArchiveSeries } = await import('../services/series.js');
    const archiveResult = await matchAndArchiveSeries(recordId, content, result.summary);
    if (archiveResult.confident) {
      // 高置信度直接归档，反馈给用户
      await sendReply(openId, {
        text: `✅ 已收录\n📚 已归入「${archiveResult.seriesName}」\n🏷️ ${result.tags.join(' · ')}\n📝 ${result.summary}`
      });
    } else if (archiveResult.ask) {
      // 低置信度询问
      pendingQueue.set(openId, { recordId, content, imageBase64, timestamp: Date.now(), askSeries: archiveResult.seriesName });
      await sendReply(openId, { text: `🤔 这条内容是否归入「${archiveResult.seriesName}」？回复 是/否` });
    } else {
      // 不归档
      await sendReply(openId, { tags: result.tags, summary: result.summary });
    }

    // 更新日记文档（无论是否归档）
    const { generateDailyReview, buildDiaryDocBody, getNotesByDate, createDiaryDoc } = await import('../services/doc.js');
    const today = new Date().toISOString().split('T')[0];
    const allNotes = await getNotesByDate(today);
    const topicArchives = archiveResult.archive ? [archiveResult.archive] : [];
    const { summary, topicUpdates } = await generateDailyReview(allNotes, topicArchives);
    const docBody = buildDiaryDocBody(summary, allNotes, topicUpdates);
    await createDiaryDoc(`flomo_${today}`, `日记 ${today}`, docBody);
    console.log(`日记文档已更新, date: ${today}`);

    console.log(`完成，record_id: ${recordId}`);
  } catch (err) {
    console.error(`AI 处理失败:`, err);
  }
}

// 处理用户回复（标签确认 或 专题确认）
export async function handleUserReply(openId: string, reply: string) {
  const pending = pendingQueue.get(openId);
  if (!pending) return false;

  // 专题确认
  if (pending.askSeries) {
    const confirm = reply.trim();
    pendingQueue.delete(openId);
    if (confirm === '是' || confirm === 'y' || confirm === 'yes') {
      const { matchAndArchiveSeries } = await import('../services/series.js');
      // 用户刚确认的系列，重新调用会高置信度归档
      const archiveResult = await matchAndArchiveSeries(pending.recordId, pending.content, '');
      if (archiveResult.archive) {
        await sendReply(openId, { text: `✅ 已归入「${archiveResult.seriesName}」` });

        // 更新日记（补上本次确认归档的记录）
        const today = new Date().toISOString().split('T')[0];
        const { generateDailyReview, buildDiaryDocBody, getNotesByDate, createDiaryDoc } = await import('../services/doc.js');
        const allNotes = await getNotesByDate(today);
        const { summary, topicUpdates } = await generateDailyReview(allNotes, [archiveResult.archive]);
        await createDiaryDoc(`flomo_${today}`, `日记 ${today}`, buildDiaryDocBody(summary, allNotes, topicUpdates));
      } else {
        await sendReply(openId, { text: `✅ 已归入「${archiveResult.seriesName}」` });
      }
    } else {
      await sendReply(openId, { text: '好的，跳过归档。' });
    }
    return true;
  }

  // 标签确认
  const tag = reply.trim().replace(/^[A-Z]\.\s*/, '');
  pendingQueue.delete(openId);
  appendPreference(pending.content.slice(0, 20), tag);
  const { callClaudeAI } = await import('../services/claude.js');
  const result = await callClaudeAI(pending.content, [], pending.imageBase64, tag);
  await updateNoteAI(pending.recordId, result.summary, [tag]);
  await sendReply(openId, { tags: [tag], summary: result.summary });
  return true;
}

// 判断用户回复是不是标签（而非普通消息）
export function isTagReply(text: string): boolean {
  return text.length < 30 && !text.match(/\s{5,}/);
}
```

- [ ] **Step 3: 修改 feishu handler，支持标签回复**

```typescript
// 在 handleFeishuMessage 中加入：
export async function handleFeishuMessage(event: FeishuMessageEvent) {
  const parsed = parseFeishuMessage(event);
  if (!parsed) return;

  // 检查是否是标签回复
  if (parsed.content && isTagReply(parsed.content)) {
    const handled = await handleUserReply(parsed.openId, parsed.content);
    if (handled) return;
  }

  // ... 正常处理流程（文字/图片/链接）
}
```

- [ ] **Step 4: 接入 processWithAI 到 handleFeishuMessage**

```typescript
// 在 handleFeishuMessage 末尾替换 TODO：
const { getNotesByDate } = await import('../services/doc.js');
const todayNotes = await getNotesByDate(diaryDate);
processWithAI(recordId, aiContent, parsed.openId, todayNotes, imageBase64).catch(console.error);
```

- [ ] **Step 5: 本地测试（需要填写真实 .env）**

确认 `.env` 中填写了真实的飞书 App ID/Secret 和多维表格 ID，以及 Claude 中转地址。

Run: `npm run dev`
发送测试消息（参考 Task 2 的 curl 命令）
Expected: 多维表格中出现一条新记录，含 AI 标签和摘要

- [ ] **Step 6: 提交**

```bash
git add src/services/claude.ts src/services/preferences.ts src/handlers/ai.ts data/user-preferences.md
git commit -m "feat: 接入 Claude API + 偏好学习，自动打标签"
```

---

## Task 5: 飞书文档日记（每日回顾）

**Files:**
- Create: `src/services/doc.ts`
- Modify: `src/handlers/ai.ts`（触发日记更新）

- [ ] **Step 1: 创建 doc.ts 服务**

```typescript
import axios from 'axios';
import { getTenantToken } from './bitable.js';

const BASE_URL = 'https://open.feishu.cn/open-apis';

function getClient() {
  return axios.create({
    baseURL: BASE_URL,
    headers: { 'Content-Type': 'application/json' },
  });
}

// 获取多维表格中指定日期的所有笔记
export async function getNotesByDate(date: string): Promise<any[]> {
  const token = await getTenantToken();
  const { data } = await getClient().post(
    `/bitable/v1/apps/${process.env.BITABLE_APP_TOKEN}/tables/${process.env.BITABLE_TABLE_ID}/records/search`,
    {
      filter: {
        conjunction: 'and',
        conditions: [
          {
            field_name: 'diary_date',
            operator: 'is',
            value: [date],
          },
        ],
      },
    },
    { headers: { Authorization: `Bearer ${token}` } }
  );
  return data.data.items || [];
}

// 创建飞书文档
export async function createDiaryDoc(date: string, title: string, body: string): Promise<string> {
  const token = await getTenantToken();

  const { data } = await getClient().post(
    '/docx/v1/documents',
    {
      folder_token: process.env.DOC_FOLDER_TOKEN || '',
      title,
    },
    { headers: { Authorization: `Bearer ${token}` } }
  );

  const docToken = data.data.document.document_id;

  // 写入文档内容
  await getClient().post(
    `/docx/v1/documents/${docToken}/blocks/${'0'}/children`,
    {
      children: [
        {
          block_type: 2, // heading1
          heading1: { elements: [{ text_run: { content: title } }] },
        },
        {
          block_type: 3, // heading2
          heading2: { elements: [{ text_run: { content: '📝 今日笔记' } }] },
        },
        {
          block_type: 2,
          heading2: { elements: [{ text_run: { content: body } }] },
        },
      ],
      index: 0,
    },
    { headers: { Authorization: `Bearer ${token}` } }
  );

  return docToken;
}

// 更新已有文档（追加内容）
export async function updateDiaryDoc(docToken: string, newContent: string) {
  const token = await getTenantToken();
  await getClient().post(
    `/docx/v1/documents/${docToken}/blocks/${'0'}/children`,
    {
      children: [
        {
          block_type: 2,
          heading2: { elements: [{ text_run: { content: newContent } }] },
        },
      ],
    },
    { headers: { Authorization: `Bearer ${token}` } }
  );
}

// 专题归档记录结构（从 series.ts 流入）
export interface TopicArchive {
  seriesName: string;
  noteContent: string;
  archivedAt: string; // ISO date string
}

// 用 AI 生成日回顾
export async function generateDailyReview(
  notes: any[],
  topicArchives: TopicArchive[] = []
): Promise<{ summary: string; topicUpdates: TopicArchive[] }> {
  const { callClaudeAI } = await import('./claude.js');
  const contents = notes.map((n) => n.fields.content).filter(Boolean).join('\n---\n');
  if (!contents) return { summary: '今日暂无记录。', topicUpdates: [] };

  const { data } = await axios.post(
    `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
    {
      model: 'claude-sonnet-4-6',
      max_tokens: 512,
      messages: [
        {
          role: 'user',
          content: `以下是一天内收集的所有笔记，请生成一段简洁的日回顾（100字以内），总结今天的核心收获和感想。\n\n${contents}`,
        },
      ],
    },
    {
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    }
  );

  const summary = data.content[0].text.trim();
  return { summary, topicUpdates: topicArchives };
}

// 生成完整日记文档内容
export function buildDiaryDocBody(
  reviewSummary: string,
  notes: any[],
  topicArchives: TopicArchive[] = []
): string {
  // 专题更新段落
  const today = new Date().toISOString().split('T')[0];
  const todayArchives = topicArchives.filter((a) => a.archivedAt === today);
  const topicUpdateLines: string[] = [];

  if (todayArchives.length > 0) {
    // 按专题分组
    const bySeries = new Map<string, string[]>();
    for (const a of todayArchives) {
      if (!bySeries.has(a.seriesName)) bySeries.set(a.seriesName, []);
      bySeries.get(a.seriesName)!.push(a.noteContent);
    }
    for (const [seriesName, notes] of bySeries) {
      topicUpdateLines.push(`- **${seriesName}**：新增 ${notes.length} 条`);
      for (const note of notes) {
        topicUpdateLines.push(`  - ${note.slice(0, 80)}${note.length > 80 ? '...' : ''}`);
      }
    }
  }

  // 今日笔记段落
  const noteLines = notes.map(
    (n) => `- ${n.fields.content} — 标签: ${(n.fields.tags || []).join(', ') || '无'}`
  );

  const parts: string[] = [];
  parts.push(`## 今日回顾\n${reviewSummary}`);

  if (topicUpdateLines.length > 0) {
    parts.push(`## 专题更新\n${topicUpdateLines.join('\n')}`);
  }

  parts.push(`## 今日笔记\n${noteLines.join('\n') || '今日暂无笔记。'}`);

  return parts.join('\n\n');
}
```

- [ ] **Step 2: 日记更新已集成到 ai.ts `processWithAI`**

> 日记更新（`generateDailyReview` + `buildDiaryDocBody` + `createDiaryDoc`）已在 ai.ts `processWithAI` 中实现，详见 Task 4 Step 3（`src/handlers/ai.ts`）：
> - 高置信度归档后自动更新日记
> - 用户确认归档后（在 `handleUserReply` 中）自动更新日记

- [ ] **Step 3: 提交**

```bash
git add src/services/doc.ts src/handlers/ai.ts
git commit -m "feat: 实现飞书文档日记，AI 生成每日回顾"
```

---

## Task 6: 配置飞书事件订阅（ngrok 本地调试）

**Files:**
- Modify: `.env`（填写真实值）

- [ ] **Step 1: 安装 ngrok**

下载地址: https://ngrok.com/download
注册账号，获取 Authtoken

- [ ] **Step 2: 启动 ngrok 转发**

Run: `ngrok http 3000`
Expected: 输出 `Forwarding https://xxxx.ngrok-free.app -> http://localhost:3000`
复制 `https://xxxx.ngrok-free.app` 备用

- [ ] **Step 3: 在飞书开放平台配置事件订阅**

1. 打开 https://open.feishu.cn/app
2. 选择你的应用 → 事件与回调 → 事件配置
3. 请求地址填：`https://你的ngrok地址/webhook`
4. 订阅事件：`im.message.receive_v1`（接收消息）
5. 保存

- [ ] **Step 4: 填写真实 .env**

```
FEISHU_APP_ID=cli_xxxxxxxxxxxx（从飞书应用凭证获取）
FEISHU_APP_SECRET=xxxxxxxxxxxxxxxx
FEISHU_VERIFICATION_TOKEN=xxxxxxxxxxxxxxxx（飞书控制台生成）

BITABLE_APP_TOKEN=xxxxxxxxxxxx（多维表格 URL 中的 app_token）
BITABLE_TABLE_ID=xxxxxxxxxxxx（多维表格的 table_id）

DOC_FOLDER_TOKEN=xxxxxxxxxxxx（文档存放的文件夹 token）
```

- [ ] **Step 5: 本地完整测试**

1. 确保 `npm run dev` 在运行
2. 确保 ngrok 在运行
3. 用飞书给机器人发一条消息
4. 检查飞书多维表格是否出现新记录
5. 检查是否有 AI 标签和摘要
6. 检查飞书文档是否生成日记

- [ ] **Step 6: 提交**

```bash
git add .env.example
git commit -m "chore: 补充环境变量说明文档"
```

---

## Task 7: 专题文档整理命令（`/整理`）

用户说"整理"或运行 `npm run organize` 时，AI 对所有专题文档进行结构化重组。

**Files:**
- Create: `src/scripts/organize.ts`
- Create: `src/services/doc-organizer.ts`

- [ ] **Step 1: 创建文档整理服务**

```typescript
// src/services/doc-organizer.ts
import { getSeriesConfig } from './series.js';
import { getTenantToken } from './bitable.js';
import axios from 'axios';
import { fetchPageContent } from './cdp.js';

// 读取专题文档全部内容
async function getDocContent(docToken: string): Promise<string> {
  const token = await getTenantToken();
  const { data } = await axios.get(
    `${process.env.FEISHU_API_BASE}/docx/v1/documents/${docToken}/blocks`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  // 提取所有文本块
  const texts: string[] = [];
  for (const block of data.data.items || []) {
    if (block.text) {
      const t = block.text.elements?.map((e: any) => e.text_run?.content || '').join('') || '';
      if (t.trim()) texts.push(t);
    }
  }
  return texts.join('\n');
}

// 用 AI 整理文档内容
async function organizeWithAI(content: string): Promise<string> {
  const { default: axios } = await import('axios');
  const { data } = await axios.post(
    `${process.env.ANTHROPIC_BASE_URL}/v1/messages`,
    {
      model: 'claude-sonnet-4-6',
      max_tokens: 2048,
      messages: [{
        role: 'user',
        content: `以下是一个专题知识库的内容（按时间顺序排列的零散笔记）。\n请重新整理成有体系的知识结构：合并重复内容、提炼核心观点、按主题分组、形成清晰层次。\n\n原始内容：\n${content}\n\n请直接输出整理后的内容（Markdown 格式）。`
      }],
    },
    { headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_AUTH_TOKEN!,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    }}
  );
  return data.content[0].text;
}

export async function organizeAllSeries() {
  const config = getSeriesConfig();
  for (const s of config) {
    console.log(`整理专题: ${s.name}`);
    const content = await getDocContent(s.doc_token);
    const organized = await organizeWithAI(content);
    console.log(`整理完成，字数: ${organized.length}`);
    // TODO: 用飞书 API 替换文档内容（需要 delete + insert）
    console.log(`请手动更新 ${s.name} 文档`);
  }
}
```

- [ ] **Step 2: 创建入口脚本**

```typescript
// src/scripts/organize.ts
import { organizeAllSeries } from '../services/doc-organizer.js';
import 'dotenv/config';

async function main() {
  console.log('开始整理所有专题文档...');
  await organizeAllSeries();
  console.log('整理完成');
}

main().catch(console.error);
```

Run: `npm run organize`


---

## 自检清单

- [ ] Task 1 服务能正常启动
- [ ] Task 2 能正确解析飞书文本消息
- [ ] Task 3 能写入飞书多维表格（有真实 token）
- [ ] Task 4 Claude 能返回标签和摘要
- [ ] Task 5 飞书文档日记能正确生成
- [ ] Task 6 完整链路本地跑通（飞书发消息 → Webhook → 多维表格 → AI → 文档）

---

## 后续部署

本地验证通过后，下一步部署到 Cloudflare Workers：
1. 将 Express 服务改写为 Workers 语法（fetch 事件）
2. 将环境变量迁移到 Workers 环境变量
3. 飞书事件订阅 URL 改为 Workers 地址
