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
