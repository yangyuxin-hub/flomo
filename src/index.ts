import * as Lark from '@larksuiteoapi/node-sdk';
import 'dotenv/config';
import { handleFeishuMessage } from './handlers/feishu.js';
import { setRunning, log } from './utils/logger.js';
import { startStatusServer } from './utils/status-server.js';
import { startTraceApi } from './utils/pipeline-context.js';

const wsClient = new Lark.WSClient({
  appId: process.env.FEISHU_APP_ID!,
  appSecret: process.env.FEISHU_APP_SECRET!,
  loggerLevel: Lark.LoggerLevel.info,
});

wsClient.start({
  eventDispatcher: new Lark.EventDispatcher({}).register({
    'im.message.receive_v1': async (data: any) => {
      console.log('[WS] 收到飞书事件:', JSON.stringify(data, null, 2));
      try {
        await handleFeishuMessage(data);
      } catch (err) {
        console.error('[WS] 处理失败:', err);
      }
    },
  }),
});

setRunning(true);
log({ level: 'info', action: 'startup', message: 'Flomo AI 服务已启动，长连接模式' });
startStatusServer();
startTraceApi();
