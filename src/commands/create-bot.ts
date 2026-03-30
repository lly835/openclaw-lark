/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * CLI helper for creating a new Feishu PersonalAgent bot.
 */

import type { PluginLogger } from 'openclaw/plugin-sdk';
import { feishuFetch } from '../core/feishu-fetch';

export type FeishuBotRegistrationEnv = 'prod' | 'boe' | 'pre';
export type FeishuBotRegistrationBrand = 'feishu' | 'lark';

export type FeishuBotRegistrationFetch = (url: string, init?: RequestInit) => Promise<Response>;

type FeishuBotRegistrationCliOptions = {
  env?: string;
  lane?: string;
  verbose?: boolean;
};

type FeishuBotRegistrationCommand = {
  description: (...args: any[]) => FeishuBotRegistrationCommand;
  option: (...args: any[]) => FeishuBotRegistrationCommand;
  action: (handler: (options: FeishuBotRegistrationCliOptions) => Promise<void>) => unknown;
};

type FeishuBotRegistrationClient = {
  init: () => Promise<{ supportedAuthMethods: string[] }>;
  begin: () => Promise<{ deviceCode: string; authorizationUrl: string; interval: number; expiresIn: number }>;
  poll: (deviceCode: string) => Promise<FeishuBotRegistrationPollResult>;
  setBrand: (brand: FeishuBotRegistrationBrand) => void;
};

type FeishuBotRegistrationPollResult = {
  appId?: string;
  appSecret?: string;
  error?: string;
  errorDescription?: string;
  interval?: number;
  tenantBrand?: string;
  userOpenId?: string;
};

export type FeishuBotRegistrationResult = {
  authorizationUrl: string;
  appId: string;
  appSecret: string;
  userOpenId?: string;
  domain: FeishuBotRegistrationBrand;
};

const FEISHU_ENV_URLS: Record<FeishuBotRegistrationEnv, string> = {
  prod: 'https://accounts.feishu.cn',
  boe: 'https://accounts.feishu-boe.cn',
  pre: 'https://accounts.feishu-pre.cn',
};

const LARK_ENV_URLS: Record<FeishuBotRegistrationEnv, string> = {
  prod: 'https://accounts.larksuite.com',
  boe: 'https://accounts.larksuite-boe.com',
  pre: 'https://accounts.larksuite-pre.com',
};

function normalizeEnv(value?: string): FeishuBotRegistrationEnv {
  const normalized = value?.trim().toLowerCase();
  if (!normalized || normalized === 'prod') return 'prod';
  if (normalized === 'boe' || normalized === 'pre') return normalized;
  throw new Error(`Unsupported registration env: ${value}`);
}

function resolveBaseUrl(env: FeishuBotRegistrationEnv, brand: FeishuBotRegistrationBrand): string {
  return brand === 'lark' ? LARK_ENV_URLS[env] : FEISHU_ENV_URLS[env];
}

async function parseJsonResponse(resp: Response): Promise<Record<string, unknown>> {
  const text = await resp.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`Unexpected registration response: HTTP ${resp.status}`);
  }
}

async function postRegistrationAction(params: {
  env: FeishuBotRegistrationEnv;
  brand: FeishuBotRegistrationBrand;
  action: 'init' | 'begin' | 'poll';
  lane?: string;
  fetchImpl: FeishuBotRegistrationFetch;
  extras?: Record<string, string>;
}): Promise<Record<string, unknown>> {
  const body = new URLSearchParams({ action: params.action, ...(params.extras ?? {}) }).toString();
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (params.lane?.trim()) {
    headers['x-tt-env'] = params.lane.trim();
  }

  const resp = await params.fetchImpl(`${resolveBaseUrl(params.env, params.brand)}/oauth/v1/app/registration`, {
    method: 'POST',
    headers,
    body,
  });

  return await parseJsonResponse(resp);
}

export function createFeishuBotRegistrationClient(params?: {
  env?: FeishuBotRegistrationEnv;
  lane?: string;
  fetchImpl?: FeishuBotRegistrationFetch;
}): FeishuBotRegistrationClient {
  const env = params?.env ?? 'prod';
  const fetchImpl = params?.fetchImpl ?? ((url: string, init?: RequestInit) => feishuFetch(url, init));
  let brand: FeishuBotRegistrationBrand = 'feishu';

  return {
    async init() {
      const data = await postRegistrationAction({
        env,
        brand,
        action: 'init',
        lane: params?.lane,
        fetchImpl,
      });

      return {
        supportedAuthMethods: Array.isArray(data.supported_auth_methods)
          ? data.supported_auth_methods.map((entry) => String(entry))
          : [],
      };
    },

    async begin() {
      const data = await postRegistrationAction({
        env,
        brand,
        action: 'begin',
        lane: params?.lane,
        fetchImpl,
        extras: {
          archetype: 'PersonalAgent',
          auth_method: 'client_secret',
          request_user_info: 'open_id',
        },
      });

      const deviceCode = String(data.device_code ?? '').trim();
      const authorizationUrl = String(data.verification_uri_complete ?? data.verification_uri ?? '').trim();
      const interval = Number(data.interval ?? 5);
      const expiresIn = Number(data.expire_in ?? 600);

      if (!deviceCode || !authorizationUrl) {
        throw new Error('Registration flow did not return a valid authorization URL');
      }

      return {
        deviceCode,
        authorizationUrl,
        interval: Number.isFinite(interval) && interval > 0 ? interval : 5,
        expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 600,
      };
    },

    async poll(deviceCode: string) {
      const data = await postRegistrationAction({
        env,
        brand,
        action: 'poll',
        lane: params?.lane,
        fetchImpl,
        extras: {
          device_code: deviceCode,
        },
      });

      return {
        appId: typeof data.client_id === 'string' ? data.client_id : undefined,
        appSecret: typeof data.client_secret === 'string' ? data.client_secret : undefined,
        error: typeof data.error === 'string' ? data.error : undefined,
        errorDescription: typeof data.error_description === 'string' ? data.error_description : undefined,
        interval: typeof data.interval === 'number' ? data.interval : undefined,
        tenantBrand:
          typeof data.user_info === 'object' &&
          data.user_info &&
          typeof (data.user_info as Record<string, unknown>).tenant_brand === 'string'
            ? String((data.user_info as Record<string, unknown>).tenant_brand)
            : undefined,
        userOpenId:
          typeof data.user_info === 'object' &&
          data.user_info &&
          typeof (data.user_info as Record<string, unknown>).open_id === 'string'
            ? String((data.user_info as Record<string, unknown>).open_id)
            : undefined,
      };
    },

    setBrand(nextBrand) {
      brand = nextBrand;
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runFeishuBotRegistration(params?: {
  client?: FeishuBotRegistrationClient;
  env?: string;
  lane?: string;
  sleep?: (ms: number) => Promise<void>;
  onAuthorizationUrl?: (url: string) => void | Promise<void>;
}): Promise<FeishuBotRegistrationResult> {
  const client =
    params?.client ??
    createFeishuBotRegistrationClient({
      env: normalizeEnv(params?.env),
      lane: params?.lane,
    });
  const wait = params?.sleep ?? sleep;

  const init = await client.init();
  if (!init.supportedAuthMethods.includes('client_secret')) {
    throw new Error('Current environment does not support client_secret bot registration');
  }

  const begin = await client.begin();
  await params?.onAuthorizationUrl?.(begin.authorizationUrl);
  const deadline = Date.now() + begin.expiresIn * 1000;
  let interval = begin.interval;
  let domain: FeishuBotRegistrationBrand = 'feishu';

  while (Date.now() <= deadline) {
    const poll = await client.poll(begin.deviceCode);

    if (poll.tenantBrand === 'lark' && domain !== 'lark') {
      domain = 'lark';
      client.setBrand('lark');
      continue;
    }

    if (poll.appId && poll.appSecret) {
      return {
        authorizationUrl: begin.authorizationUrl,
        appId: poll.appId,
        appSecret: poll.appSecret,
        userOpenId: poll.userOpenId,
        domain,
      };
    }

    if (!poll.error || poll.error === 'authorization_pending') {
      await wait(interval * 1000);
      continue;
    }

    if (poll.error === 'slow_down') {
      interval += 5;
      await wait(interval * 1000);
      continue;
    }

    if (poll.error === 'access_denied') {
      throw new Error('Bot registration was denied by the user');
    }

    if (poll.error === 'expired_token') {
      throw new Error('Bot registration session expired');
    }

    throw new Error(poll.errorDescription || poll.error || 'Bot registration failed');
  }

  throw new Error('Timed out waiting for Feishu bot registration to complete');
}

function formatFeishuBotRegistrationResult(result: FeishuBotRegistrationResult): string {
  const lines = [
    'Created bot credentials:',
    `App ID: ${result.appId}`,
    `App Secret: ${result.appSecret}`,
    `Domain: ${result.domain}`,
  ];

  if (result.userOpenId) {
    lines.push(`User Open ID: ${result.userOpenId}`);
  }

  return lines.join('\n');
}

export function registerFeishuCreateBotCli(params: {
  program: {
    command: (name: string) => FeishuBotRegistrationCommand;
  };
  logger: PluginLogger;
}): void {
  params.program
    .command('feishu-create-bot')
    .description('创建一个新的飞书机器人，并输出新的 App ID / App Secret')
    .option('--env <env>', '注册环境（prod, boe, pre）', 'prod')
    .option('--lane <lane>', '注册请求使用的流量 lane')
    .option('--verbose', '输出更详细的注册信息')
    .action(async (options: FeishuBotRegistrationCliOptions) => {
      try {
        const result = await runFeishuBotRegistration({
          env: options.env,
          lane: options.lane,
          onAuthorizationUrl: async (url) => {
            // eslint-disable-next-line no-console -- CLI command should print the authorization URL immediately
            console.log(`Open this URL to create a new Feishu bot:\n${url}\n`);
          },
        });
        // eslint-disable-next-line no-console -- CLI command should print the created credentials
        console.log(formatFeishuBotRegistrationResult(result));
      } catch (err) {
        const suffix = options.verbose && err instanceof Error && err.stack ? `\n${err.stack}` : '';
        params.logger.error(`创建飞书机器人失败: ${err instanceof Error ? err.message : String(err)}${suffix}`);
        process.exitCode = 1;
      }
    });
}
