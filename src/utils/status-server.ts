import * as http from 'node:http';
import {
  getStatus,
  getRecentLogs,
  getRecentTraces,
  getRecentErrors,
  type ChannelStatus,
  type LogEntry,
  type TraceRecord,
  type TraceStep,
} from './logger.js';

const PORT = 18790;

function renderTraceSteps(steps: TraceStep[]): string {
  if (!steps.length) return '';
  return steps.map(s => {
    const icon = s.success ? '✅' : '❌';
    const dur = s.durationMs != null ? ` ${s.durationMs}ms` : ' …';
    const err = s.error ? ` <span style="color:#f87171">${escHtml(s.error.slice(0, 80))}</span>` : '';
    return `<div style="padding:3px 0 3px 12px;border-left:2px solid ${s.success ? '#334155' : '#991b1b'};margin:2px 0;">
      <span style="color:#94a3b8">${icon}</span> <code style="color:#e2e8f0;font-size:12px">${escHtml(s.name)}</code>
      <span style="color:#475569;font-size:11px">${dur}</span>${err}
    </div>`;
  }).join('');
}

function renderTraceCard(t: TraceRecord): string {
  const levelColor = t.level === 'error' ? '#991b1b' : t.level === 'warn' ? '#b45309' : '#1d4ed8';
  const levelBg = t.level === 'error' ? '#fee2e2' : t.level === 'warn' ? '#fef3c7' : '#dbeafe';
  const stepsHtml = renderTraceSteps(t.steps);
  const actionLabel = t.action.split('.').pop() || t.action;
  const preview = t.preview ? `<span style="color:#64748b;font-size:12px">"${escHtml(t.preview.slice(0, 60))}${t.preview.length > 60 ? '…' : ''}"</span>` : '';
  const recordInfo = t.recordId ? `<span style="color:#64748b;font-size:11px">rec=${t.recordId.slice(0, 8)}…</span>` : '';
  return `<div class="trace-card trace-${t.level || 'info'}">
    <div class="trace-header" onclick="toggleTrace('${t.traceId}')">
      <span class="level" style="background:${levelBg};color:${levelColor}">${t.level || 'info'}</span>
      <code class="trace-id" style="color:#60a5fa;font-size:12px">${t.traceId}</code>
      <span style="color:#94a3b8;font-size:13px">${escHtml(actionLabel)}</span>
      ${recordInfo}
      ${preview}
      <span style="color:#475569;font-size:11px;margin-left:auto">${t.startedAt.slice(11, 19)}</span>
      <span style="color:#475569;font-size:11px">${t.durationMs}ms</span>
      ${stepsHtml ? '<span style="color:#60a5fa;font-size:11px;margin-left:8px">▾ steps</span>' : ''}
    </div>
    ${stepsHtml ? `<div class="trace-body" id="trace-body-${t.traceId}" style="display:none;padding:8px 12px 4px;">${stepsHtml}</div>` : ''}
  </div>`;
}

function renderHtml(status: ChannelStatus, logs: LogEntry[], traces: TraceRecord[], errors: TraceRecord[]): string {
  const fmt = (n: number | null) => n ? new Date(n).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '—';
  const age = (n: number | null) => n ? msAge(n) : '—';

  const rows = logs.slice().reverse().map(l => {
    const stepsHtml = (l.steps || []).map(s => `<div class="step">↳ ${escHtml(s)}</div>`).join('');
    const preview = l.preview ? `<div class="preview">"${escHtml(l.preview.slice(0, 80))}${l.preview.length > 80 ? '…' : ''}"</div>` : '';
    return `<tr>
      <td class="time">${l.timestamp ? l.timestamp.slice(11, 19) : ''}</td>
      <td><span class="level level-${l.level}">${l.level}</span></td>
      <td>
        <div class="action-cell">
          <strong>${escHtml(l.action || '')}</strong>
          ${l.duration != null ? `<span class="dur">${l.duration}ms</span>` : ''}
          ${preview}
          ${stepsHtml ? `<div class="steps">${stepsHtml}</div>` : ''}
          ${l.message ? `<div class="msg">${escHtml(l.message)}</div>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');

  const errorCards = errors.slice().reverse().map(renderTraceCard).join('');
  const traceCards = traces.slice().reverse().slice(0, 20).map(renderTraceCard).join('');

  const statusColor = status.running ? '#22c55e' : '#ef4444';
  const statusLabel = status.running ? '🟢 运行中' : '🔴 已停止';

  return `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<title>Flomo AI — 操作记录</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif; background: #0f172a; color: #e2e8f0; min-height: 100vh; padding: 24px; }
  h1 { font-size: 20px; margin-bottom: 20px; color: #f1f5f9; }
  h2 { font-size: 15px; color: #94a3b8; margin-bottom: 10px; }
  .card { background: #1e293b; border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .status-bar { display: flex; gap: 24px; align-items: center; flex-wrap: wrap; }
  .status-dot { width: 12px; height: 12px; border-radius: 50%; background: ${statusColor}; box-shadow: 0 0 8px ${statusColor}; flex-shrink: 0; }
  .status-label { font-size: 18px; font-weight: 600; }
  .stat { display: flex; flex-direction: column; gap: 4px; }
  .stat-label { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: .05em; }
  .stat-value { font-size: 14px; color: #94a3b8; font-family: monospace; }
  .error { color: #f87171; font-size: 13px; background: #2d1a1a; border-radius: 6px; padding: 8px 12px; margin-top: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  th { text-align: left; font-size: 11px; color: #475569; text-transform: uppercase; letter-spacing: .05em; padding: 8px 10px; border-bottom: 1px solid #334155; }
  td { padding: 10px 10px; font-size: 13px; border-bottom: 1px solid #1e293b; vertical-align: top; }
  tr:hover td { background: #263348; }
  .time { color: #475569; font-family: monospace; white-space: nowrap; }
  .level { padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; display: inline-block; }
  .level-info { background: #1d4ed8; color: #dbeafe; }
  .level-warn { background: #b45309; color: #fef3c7; }
  .level-error { background: #991b1b; color: #fee2e2; }
  .level-debug { background: #334155; color: #94a3b8; }
  .action-cell { display: flex; flex-direction: column; gap: 4px; }
  .action-cell strong { color: #e2e8f0; }
  .dur { font-size: 11px; color: #64748b; margin-left: 6px; }
  .steps { display: flex; flex-direction: column; gap: 2px; }
  .step { font-size: 12px; color: #64748b; padding-left: 8px; border-left: 2px solid #334155; margin-top: 2px; }
  .msg { font-size: 12px; color: #94a3b8; }
  .preview { font-size: 12px; color: #475569; font-style: italic; max-width: 400px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .updated { font-size: 12px; color: #475569; margin-top: 12px; }
  /* Trace cards */
  .trace-card { background: #0f172a; border-radius: 8px; margin-bottom: 6px; border: 1px solid #334155; overflow: hidden; }
  .trace-error { border-color: #991b1b; }
  .trace-header { display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; flex-wrap: wrap; }
  .trace-header:hover { background: #1e293b; }
  .trace-id { font-size: 12px; }
  .trace-body { border-top: 1px solid #334155; }
  /* Search bar */
  .search-bar { display: flex; gap: 8px; margin-bottom: 12px; align-items: center; }
  .search-bar input { background: #0f172a; border: 1px solid #334155; border-radius: 6px; color: #e2e8f0; padding: 6px 12px; font-size: 13px; flex: 1; font-family: monospace; }
  .search-bar input:focus { outline: none; border-color: #60a5fa; }
  .search-bar button { background: #334155; border: none; border-radius: 6px; color: #e2e8f0; padding: 6px 14px; cursor: pointer; font-size: 13px; }
  .search-bar button:hover { background: #475569; }
  /* Section nav */
  .tabs { display: flex; gap: 4px; margin-bottom: 12px; }
  .tab { background: #0f172a; border: 1px solid #334155; border-radius: 6px; padding: 6px 14px; font-size: 13px; cursor: pointer; color: #64748b; }
  .tab.active { background: #334155; color: #e2e8f0; border-color: #475569; }
  .tab:hover { color: #e2e8f0; }
  .tab-section { display: none; }
  .tab-section.active { display: block; }
</style>
</head>
<body>
  <h1>Flomo AI — 操作记录</h1>
  <div class="card">
    <div class="status-bar">
      <div class="status-dot"></div>
      <span class="status-label">${statusLabel}</span>
      <div class="stat"><span class="stat-label">最后事件</span><span class="stat-value">${fmt(status.lastEventAt)}</span></div>
      <div class="stat"><span class="stat-label">距今</span><span class="stat-value">${age(status.lastEventAt)}</span></div>
      <div class="stat"><span class="stat-label">最后接收</span><span class="stat-value">${fmt(status.lastInboundAt)}</span></div>
      <div class="stat"><span class="stat-label">最后回复</span><span class="stat-value">${fmt(status.lastOutboundAt)}</span></div>
    </div>
    ${status.lastError ? `<div class="error">❌ ${escHtml(status.lastError)}</div>` : ''}
  </div>

  <!-- Trace / Error Section -->
  <div class="card">
    <div class="tabs">
      <button class="tab active" onclick="showTab('errors')">❌ 失败链路 <span style="background:#991b1b;color:#fee2e2;padding:1px 6px;border-radius:10px;font-size:11px">${errors.length}</span></button>
      <button class="tab" onclick="showTab('traces')">🔍 执行链路</button>
      <button class="tab" onclick="showTab('logs')">📋 原始日志</button>
    </div>

    <!-- Trace ID Search -->
    <div class="search-bar">
      <input type="text" id="traceSearch" placeholder="输入 traceId 搜索，例如: A3fK9x..." onkeydown="if(event.key==='Enter')searchTrace()" />
      <button onclick="searchTrace()">搜索链路</button>
      <span id="searchResult" style="font-size:12px;color:#64748b"></span>
    </div>

    <!-- Errors Tab -->
    <div id="tab-errors" class="tab-section active">
      ${errorCards || '<p style="color:#475569;font-size:13px">暂无失败记录 ✅</p>'}
    </div>

    <!-- Traces Tab -->
    <div id="tab-traces" class="tab-section">
      ${traceCards || '<p style="color:#475569;font-size:13px">暂无链路记录</p>'}
    </div>

    <!-- Logs Tab -->
    <div id="tab-logs" class="tab-section">
      <table>
        <thead><tr><th style="width:70px">时间</th><th style="width:50px">级别</th><th>详情</th></tr></thead>
        <tbody>${rows || '<tr><td colspan=3 style="color:#475569">暂无记录</td></tr>'}</tbody>
      </table>
    </div>
    <p class="updated">每 5 秒自动刷新 · ${new Date().toLocaleString('zh-CN')}</p>
  </div>

  <script>
    function showTab(name) {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.tab-section').forEach(s => s.classList.remove('active'));
      document.querySelector('.tab[onclick="showTab(\\'' + name + '\\')"]')?.classList.add('active');
      document.getElementById('tab-' + name)?.classList.add('active');
    }
    function toggleTrace(id) {
      const body = document.getElementById('trace-body-' + id);
      if (body) body.style.display = body.style.display === 'none' ? 'block' : 'none';
    }
    async function searchTrace() {
      const id = document.getElementById('traceSearch').value.trim();
      const result = document.getElementById('searchResult');
      if (!id) { result.textContent = ''; return; }
      try {
        const res = await fetch('/trace?id=' + encodeURIComponent(id));
        const rec = await res.json();
        if (res.ok && rec.traceId) {
          const stepsHtml = rec.steps && rec.steps.length
            ? rec.steps.map(s => {
                const icon = s.success ? '✅' : '❌';
                const dur = s.durationMs != null ? ' ' + s.durationMs + 'ms' : '';
                const err = s.error ? ' <span style="color:#f87171">' + s.error.slice(0, 80) + '</span>' : '';
                return '<div style="padding:3px 0 3px 12px;border-left:2px solid ' + (s.success ? '#334155' : '#991b1b') + ';margin:2px 0;"><span style="color:#94a3b8">' + icon + '</span> <code style="color:#e2e8f0;font-size:12px">' + s.name + '</code><span style="color:#475569;font-size:11px">' + dur + '</span>' + err + '</div>';
              }).join('')
            : '';
          result.innerHTML = ' <span style="color:#22c55e">✅ 找到</span> ' +
            '<span style="color:#60a5fa;font-size:12px">' + rec.traceId + '</span> ' +
            '<span style="color:#94a3b8;font-size:12px">' + (rec.action || '') + '</span> ' +
            '<span style="color:#475569;font-size:12px">' + (rec.durationMs || 0) + 'ms</span>' +
            (stepsHtml ? '<div style="margin-top:6px;background:#0f172a;border-radius:6px;padding:8px;">' + stepsHtml + '</div>' : '');
        } else {
          result.innerHTML = ' <span style="color:#f87171">❌ 未找到: ' + id + '</span>';
        }
      } catch(e) {
        result.innerHTML = ' <span style="color:#f87171">查询失败</span>';
      }
    }
  </script>
  <script>setTimeout(() => location.reload(), 5000);</script>
</body>
</html>`;
}

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function msAge(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return `${Math.round(diff / 1000)}秒前`;
  if (diff < 3600000) return `${Math.round(diff / 60000)}分钟前`;
  return `${Math.round(diff / 3600000)}小时前`;
}

export function startStatusServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    const s = getStatus();
    const logs = getRecentLogs(100);

    if (url.pathname === '/traces') {
      const n = parseInt(url.searchParams.get('n') || '30');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(getRecentTraces(n)));
      return;
    }
    if (url.pathname === '/errors') {
      const n = parseInt(url.searchParams.get('n') || '30');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(getRecentErrors(n)));
      return;
    }
    if (url.pathname === '/trace') {
      const id = url.searchParams.get('id');
      if (!id) { res.writeHead(400); res.end(JSON.stringify({ error: 'missing id' })); return; }
      const allTraces = [...getRecentTraces(200), ...getRecentErrors(200)];
      const found = allTraces.find(t => t.traceId === id);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (found) { res.writeHead(200); res.end(JSON.stringify(found)); }
      else { res.writeHead(404); res.end(JSON.stringify({ error: 'not found' })); }
      return;
    }

    const traces = getRecentTraces(20);
    const errors = getRecentErrors(20);
    const html = renderHtml(s, logs, traces, errors);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`\n📊 操作记录: http://127.0.0.1:${PORT}\n`);
  });
  return server;
}
