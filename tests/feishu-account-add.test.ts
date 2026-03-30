/**
 * Tests for creating additional Feishu bot accounts.
 */

import { describe, expect, it } from 'vitest';
import type { ClawdbotConfig } from 'openclaw/plugin-sdk';
import { assertCreatableFeishuAccountId, createFeishuNamedAccountConfig } from '../src/commands/account-add';

function makeCfg(feishu?: Record<string, unknown>): ClawdbotConfig {
  return feishu ? ({ channels: { feishu } } as unknown as ClawdbotConfig) : ({} as ClawdbotConfig);
}

describe('createFeishuNamedAccountConfig', () => {
  it('adds a named account without overwriting the default account', () => {
    const cfg = makeCfg({
      appId: 'default-app',
      appSecret: 'default-secret',
      allowFrom: ['*'],
      accounts: {
        existing: { appId: 'existing-app', appSecret: 'existing-secret', enabled: false },
      },
    });

    const next = createFeishuNamedAccountConfig(cfg, {
      accountId: 'writer',
      name: 'Writer',
      appId: 'writer-app',
      appSecret: 'writer-secret',
      domain: 'lark',
    });

    expect(next.channels?.feishu).toMatchObject({
      appId: 'default-app',
      appSecret: 'default-secret',
      allowFrom: ['*'],
      accounts: {
        existing: { appId: 'existing-app', appSecret: 'existing-secret', enabled: false },
        writer: {
          enabled: true,
          name: 'Writer',
          appId: 'writer-app',
          appSecret: 'writer-secret',
          domain: 'lark',
        },
      },
    });
  });

  it('initializes the feishu section when creating the first named account', () => {
    const next = createFeishuNamedAccountConfig(makeCfg(), {
      accountId: 'hr',
      appId: 'hr-app',
      appSecret: 'hr-secret',
    });

    expect(next.channels?.feishu).toMatchObject({
      accounts: {
        hr: {
          enabled: true,
          appId: 'hr-app',
          appSecret: 'hr-secret',
        },
      },
    });
  });
});

describe('assertCreatableFeishuAccountId', () => {
  it('rejects creating another account as default', () => {
    expect(() => assertCreatableFeishuAccountId(makeCfg(), 'default')).toThrow(/default/i);
  });

  it('rejects overwriting an existing named account', () => {
    const cfg = makeCfg({
      accounts: {
        writer: { appId: 'writer-app', appSecret: 'writer-secret' },
      },
    });

    expect(() => assertCreatableFeishuAccountId(cfg, 'writer')).toThrow(/already exists/i);
  });
});
