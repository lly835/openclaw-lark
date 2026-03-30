/**
 * Tests for the Feishu bot registration flow used by the CLI command.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  createFeishuBotRegistrationClient,
  runFeishuBotRegistration,
  type FeishuBotRegistrationFetch,
} from '../src/commands/create-bot';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('runFeishuBotRegistration', () => {
  it('returns an authorization URL and the created bot credentials', async () => {
    const requests: Array<{ url: string; body: string }> = [];
    const fetchImpl: FeishuBotRegistrationFetch = vi.fn(async (url, init) => {
      requests.push({ url: String(url), body: String(init?.body ?? '') });

      const body = String(init?.body ?? '');
      if (body.includes('action=init')) {
        return jsonResponse({ supported_auth_methods: ['client_secret'] });
      }
      if (body.includes('action=begin')) {
        return jsonResponse({
          device_code: 'dev-123',
          verification_uri_complete: 'https://accounts.feishu.cn/onboard?token=abc',
          interval: 1,
          expire_in: 60,
        });
      }
      if (body.includes('action=poll')) {
        return jsonResponse({
          client_id: 'cli_new_bot',
          client_secret: 'secret_new_bot',
          user_info: { open_id: 'ou_user_1' },
        });
      }

      throw new Error(`Unexpected request body: ${body}`);
    });

    const result = await runFeishuBotRegistration({
      client: createFeishuBotRegistrationClient({ fetchImpl }),
      sleep: async () => undefined,
    });

    expect(result).toEqual({
      authorizationUrl: 'https://accounts.feishu.cn/onboard?token=abc',
      appId: 'cli_new_bot',
      appSecret: 'secret_new_bot',
      userOpenId: 'ou_user_1',
      domain: 'feishu',
    });
    expect(requests).toHaveLength(3);
    expect(requests[0]?.url).toContain('accounts.feishu.cn/oauth/v1/app/registration');
  });

  it('switches to the lark accounts domain when the registration flow reports a lark tenant', async () => {
    const requests: Array<{ url: string; body: string }> = [];
    let pollCount = 0;

    const fetchImpl: FeishuBotRegistrationFetch = vi.fn(async (url, init) => {
      requests.push({ url: String(url), body: String(init?.body ?? '') });
      const body = String(init?.body ?? '');

      if (body.includes('action=init')) {
        return jsonResponse({ supported_auth_methods: ['client_secret'] });
      }
      if (body.includes('action=begin')) {
        return jsonResponse({
          device_code: 'dev-lark',
          verification_uri_complete: 'https://accounts.feishu.cn/onboard?token=lark',
          interval: 1,
          expire_in: 60,
        });
      }
      if (body.includes('action=poll')) {
        pollCount += 1;
        if (pollCount === 1) {
          return jsonResponse({
            error: 'authorization_pending',
            user_info: { tenant_brand: 'lark' },
          });
        }
        return jsonResponse({
          client_id: 'cli_lark_bot',
          client_secret: 'secret_lark_bot',
          user_info: { open_id: 'ou_user_2', tenant_brand: 'lark' },
        });
      }

      throw new Error(`Unexpected request body: ${body}`);
    });

    const result = await runFeishuBotRegistration({
      client: createFeishuBotRegistrationClient({ fetchImpl }),
      sleep: async () => undefined,
    });

    expect(result.domain).toBe('lark');
    expect(result.appId).toBe('cli_lark_bot');
    expect(requests[2]?.url).toContain('accounts.feishu.cn/oauth/v1/app/registration');
    expect(requests[3]?.url).toContain('accounts.larksuite.com/oauth/v1/app/registration');
  });

  it('fails fast when the registration endpoint does not support client_secret auth', async () => {
    const fetchImpl: FeishuBotRegistrationFetch = vi.fn(async (_url, init) => {
      const body = String(init?.body ?? '');
      if (body.includes('action=init')) {
        return jsonResponse({ supported_auth_methods: ['token_exchange'] });
      }
      throw new Error(`Unexpected request body: ${body}`);
    });

    await expect(
      runFeishuBotRegistration({
        client: createFeishuBotRegistrationClient({ fetchImpl }),
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(/client_secret/i);
  });
});
