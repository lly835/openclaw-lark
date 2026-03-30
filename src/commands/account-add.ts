/**
 * Copyright (c) 2026 ByteDance Ltd. and/or its affiliates
 * SPDX-License-Identifier: MIT
 *
 * CLI helper for creating additional Feishu bot accounts.
 */

import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import type { OpenClawConfig, PluginLogger } from 'openclaw/plugin-sdk';
import { DEFAULT_ACCOUNT_ID, normalizeAccountId as _sdkNormalizeAccountId } from 'openclaw/plugin-sdk/account-id';
import { updateConfig } from 'openclaw/plugin-sdk/config-runtime';
import { applyAccountConfig } from '../channel/config-adapter';
import { probeFeishu } from '../channel/probe';
import { getLarkAccount, getLarkAccountIds } from '../core/accounts';

const normalizeAccountId: (id: string) => string | undefined =
  typeof _sdkNormalizeAccountId === 'function'
    ? _sdkNormalizeAccountId
    : (id: string) => id?.trim().toLowerCase() || undefined;

export type FeishuAccountAddInput = {
  accountId: string;
  name?: string;
  appId: string;
  appSecret: string;
  domain?: 'feishu' | 'lark';
};

type FeishuAccountAddCliOptions = {
  name?: string;
  appId?: string;
  appSecret?: string;
  domain?: string;
  skipProbe?: boolean;
};

type FeishuAccountAddCliContext = {
  config: OpenClawConfig;
  logger: PluginLogger;
};

type FeishuAccountAddCommand = {
  description: (...args: any[]) => FeishuAccountAddCommand;
  option: (...args: any[]) => FeishuAccountAddCommand;
  action: (handler: (accountId: string | undefined, options: FeishuAccountAddCliOptions) => Promise<void>) => unknown;
};

function requireNonEmpty(value: string | undefined, label: string): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`${label} is required`);
  }
  return trimmed;
}

async function promptRequired(message: string, current?: string): Promise<string> {
  const preset = current?.trim();
  if (preset) return preset;
  if (!input.isTTY || !output.isTTY) {
    throw new Error(`${message} is required in non-interactive mode`);
  }

  const rl = createInterface({ input, output });
  try {
    const answer = String(await rl.question(`${message}: `)).trim();
    if (!answer) {
      throw new Error(`${message} is required`);
    }
    return answer;
  } finally {
    rl.close();
  }
}

async function promptOptional(message: string, current?: string): Promise<string | undefined> {
  const preset = current?.trim();
  if (preset) return preset;
  if (!input.isTTY || !output.isTTY) {
    return undefined;
  }

  const rl = createInterface({ input, output });
  try {
    const answer = String(await rl.question(`${message} (optional): `)).trim();
    return answer || undefined;
  } finally {
    rl.close();
  }
}

function normalizeDomain(value?: string): 'feishu' | 'lark' {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return 'feishu';
  if (normalized === 'feishu' || normalized === 'lark') {
    return normalized;
  }
  throw new Error(`Unsupported Feishu domain: ${value}`);
}

export function assertCreatableFeishuAccountId(cfg: OpenClawConfig, rawAccountId: string): string {
  const accountId = requireNonEmpty(normalizeAccountId(rawAccountId), 'account id');
  if (accountId === DEFAULT_ACCOUNT_ID) {
    throw new Error('Creating an additional Feishu bot requires a non-default account id');
  }

  const existingIds = new Set(getLarkAccountIds(cfg));
  if (existingIds.has(accountId)) {
    throw new Error(`Feishu account "${accountId}" already exists`);
  }

  return accountId;
}

export function createFeishuNamedAccountConfig(cfg: OpenClawConfig, input: FeishuAccountAddInput): OpenClawConfig {
  const patch: Record<string, unknown> = {
    enabled: true,
    appId: input.appId,
    appSecret: input.appSecret,
    domain: input.domain ?? 'feishu',
  };

  if (input.name?.trim()) {
    patch.name = input.name.trim();
  }

  return applyAccountConfig(cfg, input.accountId, patch);
}

async function resolveFeishuAccountAddInput(
  cfg: OpenClawConfig,
  accountIdArg: string | undefined,
  options: FeishuAccountAddCliOptions,
): Promise<FeishuAccountAddInput> {
  const rawAccountId = await promptRequired('Feishu account id', accountIdArg);
  const accountId = assertCreatableFeishuAccountId(cfg, rawAccountId);
  const appId = await promptRequired('Feishu App ID', options.appId);
  const appSecret = await promptRequired('Feishu App Secret', options.appSecret);
  const name = await promptOptional('Feishu bot name', options.name);
  const domain = normalizeDomain(options.domain);

  return {
    accountId,
    appId,
    appSecret,
    domain,
    ...(name ? { name } : {}),
  };
}

async function verifyFeishuAccount(cfg: OpenClawConfig, input: FeishuAccountAddInput): Promise<{ name?: string }> {
  const candidateCfg = createFeishuNamedAccountConfig(cfg, input);
  const candidate = getLarkAccount(candidateCfg, input.accountId);
  if (!candidate.configured) {
    throw new Error(`Feishu account "${input.accountId}" is not fully configured`);
  }

  const probe = await probeFeishu(candidate.config);
  if (!probe.ok) {
    throw new Error(probe.error ?? 'Feishu connection test failed');
  }

  return { name: probe.botName ?? undefined };
}

export async function runFeishuAccountAdd(
  ctx: FeishuAccountAddCliContext,
  accountIdArg?: string,
  options: FeishuAccountAddCliOptions = {},
): Promise<string> {
  const input = await resolveFeishuAccountAddInput(ctx.config, accountIdArg, options);
  const probe = options.skipProbe ? null : await verifyFeishuAccount(ctx.config, input);

  await updateConfig((cfg: OpenClawConfig) => createFeishuNamedAccountConfig(cfg, input));

  const nameSuffix = input.name ? ` (${input.name})` : probe?.name ? ` (${probe.name})` : '';
  const domainSuffix = input.domain === 'lark' ? ' on larksuite.com' : '';
  return `Created Feishu account "${input.accountId}"${nameSuffix}${domainSuffix}.`;
}

export function registerFeishuAccountAddCli(params: {
  program: {
    command: (name: string) => FeishuAccountAddCommand;
  };
  config: OpenClawConfig;
  logger: PluginLogger;
}): void {
  params.program
    .command('feishu-account-add [accountId]')
    .description('创建一个额外的飞书机器人账号配置')
    .option('--name <name>', '机器人显示名称')
    .option('--app-id <appId>', '飞书应用 App ID')
    .option('--app-secret <appSecret>', '飞书应用 App Secret')
    .option('--domain <domain>', '飞书域名（feishu 或 lark）', 'feishu')
    .option('--skip-probe', '跳过飞书连接校验')
    .action(async (accountId: string | undefined, options: FeishuAccountAddCliOptions) => {
      try {
        const message = await runFeishuAccountAdd(
          {
            config: params.config,
            logger: params.logger,
          },
          accountId,
          options,
        );
        // eslint-disable-next-line no-console -- CLI command should print the created account summary
        console.log(message);
      } catch (err) {
        params.logger.error(`新增飞书机器人失败: ${err instanceof Error ? err.message : String(err)}`);
        process.exitCode = 1;
      }
    });
}
