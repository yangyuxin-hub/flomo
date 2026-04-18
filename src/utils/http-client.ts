/**
 * httpClient — 统一 HTTP 客户端
 *
 * 所有外部 API 调用统一走这里，提供：
 * 1. 熔断器保护 — 防止级联失败打爆服务
 * 2. 指数退避重试 — 网络抖动/超时自动恢复
 * 3. ServiceError — 结构化错误，区分客户端/服务端/网络错误
 *
 * 用法：
 *   import { httpClient } from '../utils/http-client.js';
 *   const data = await httpClient.post('/users', { name: 'test' }, { service: 'users' });
 *   // url 使用相对路径，自动拼接 FEISHU_API_BASE 环境变量
 */

import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import { getBreaker, getAllBreakers, type CircuitState } from './circuit-breaker.js';

// ── baseURL 解析 ─────────────────────────────────────────────────────────────

export function resolveUrl(path: string): string {
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  const base = process.env.FEISHU_API_BASE || 'https://open.feishu.cn/open-apis';
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

// ── ServiceError ──────────────────────────────────────────────────────────────

export class ServiceError extends Error {
  constructor(
    message: string,
    public readonly service: string,
    public readonly statusCode: number | null,
    public readonly isRetryable: boolean,
    public readonly isCircuitOpen: boolean,
    public readonly attempt: number,
    public readonly cause: unknown,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

// ── Options ───────────────────────────────────────────────────────────────────

export interface HttpClientOptions {
  service: string;
  retries?: number;
  retryDelay?: number;
  timeout?: number;
  skipRetry?: boolean;
  circuitThreshold?: number;
  circuitResetMs?: number;
  headers?: Record<string, string>;
}

// ── httpClient ────────────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function request<T>(config: AxiosRequestConfig, opts: HttpClientOptions): Promise<T> {
  const {
    service,
    retries = 3,
    retryDelay = 1000,
    timeout = 30_000,
    skipRetry = false,
    circuitThreshold = 5,
    circuitResetMs = 30_000,
  } = opts;

  const breaker = getBreaker(service, { threshold: circuitThreshold, resetMs: circuitResetMs });

  if (!breaker.canExecute()) {
    throw new ServiceError(
      `CircuitBreaker [${service}] is OPEN — request blocked`,
      service, null, false, true, 0, null,
    );
  }

  const maxAttempts = skipRetry ? 1 : retries + 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await axios.request<T>({
        ...config,
        timeout,
        headers: {
          'Content-Type': 'application/json',
          ...opts.headers,
        },
      });
      breaker.reportSuccess();
      return response.data;

    } catch (err) {
      lastError = err;
      const axiosErr = err as AxiosError;
      const statusCode = axiosErr.response?.status ?? null;

      const isRetryable =
        !statusCode ||
        (statusCode >= 500 && statusCode < 600) ||
        statusCode === 429 ||
        statusCode === 409;

      if (statusCode === 401 || statusCode === 403) {
        breaker.reportFailure();
        throw new ServiceError(
          `Unauthorized / Forbidden: ${axiosErr.message}`,
          service, statusCode, false, false, attempt, err,
        );
      }

      if (!skipRetry && isRetryable && attempt < maxAttempts) {
        const backoff = retryDelay * Math.pow(2, attempt - 1);
        await sleep(backoff);
        continue;
      }

      breaker.reportFailure();
      throw new ServiceError(
        `HTTP ${statusCode ?? 'NETWORK'}: ${axiosErr.message}`,
        service, statusCode, isRetryable, breaker.status === 'open', attempt, err,
      );
    }
  }

  breaker.reportFailure();
  throw new ServiceError(
    `All ${maxAttempts} attempts failed`,
    service,
    (lastError as AxiosError)?.response?.status ?? null,
    false,
    breaker.status === 'open',
    maxAttempts,
    lastError,
  );
}

export const httpClient = {
  async get<T = unknown>(path: string, opts: HttpClientOptions): Promise<T> {
    return request<T>({ method: 'GET', url: resolveUrl(path) }, opts);
  },

  async post<T = unknown>(path: string, data: unknown, opts: HttpClientOptions): Promise<T> {
    return request<T>({ method: 'POST', url: resolveUrl(path), data }, opts);
  },

  async put<T = unknown>(path: string, data: unknown, opts: HttpClientOptions): Promise<T> {
    return request<T>({ method: 'PUT', url: resolveUrl(path), data }, opts);
  },

  async delete<T = unknown>(path: string, opts: HttpClientOptions): Promise<T> {
    return request<T>({ method: 'DELETE', url: resolveUrl(path) }, { skipRetry: true, ...opts });
  },
};

export { getBreaker, getAllBreakers, type CircuitState };
