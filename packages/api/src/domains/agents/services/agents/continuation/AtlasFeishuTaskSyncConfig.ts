import { isAbsolute } from 'node:path';
import type { AtlasFeishuSyncTarget } from './AtlasFeishuTaskSyncStore.js';

const DEFAULT_INTERVAL_MS = 15_000;
const MIN_INTERVAL_MS = 5_000;
const MAX_INTERVAL_MS = 300_000;

export interface AtlasFeishuTaskSyncConfig {
  cliConfigDir: string;
  identity: 'user' | 'bot';
  intervalMs: number;
  explicitTarget?: AtlasFeishuSyncTarget;
  existingBaseToken?: string;
}

export function readAtlasFeishuTaskSyncConfig(
  env: Record<string, string | undefined> = process.env,
): AtlasFeishuTaskSyncConfig | null {
  const enabled = normalizeBoolean(env.ATLAS_FEISHU_SYNC_ENABLED);
  if (!enabled) return null;

  const cliConfigDir = env.ATLAS_FEISHU_CLI_CONFIG_DIR?.trim() ?? '';
  if (!cliConfigDir) {
    throw new Error('ATLAS_FEISHU_CLI_CONFIG_DIR is required when Atlas Feishu sync is enabled');
  }
  if (!isAbsolute(cliConfigDir)) {
    throw new Error('ATLAS_FEISHU_CLI_CONFIG_DIR must be absolute');
  }

  const baseToken = env.ATLAS_FEISHU_BASE_TOKEN?.trim() ?? '';
  const tableId = env.ATLAS_FEISHU_TABLE_ID?.trim() ?? '';
  if (tableId && !baseToken) {
    throw new Error('ATLAS_FEISHU_TABLE_ID requires ATLAS_FEISHU_BASE_TOKEN');
  }

  const identityRaw = env.ATLAS_FEISHU_IDENTITY?.trim().toLowerCase() || 'user';
  if (identityRaw !== 'user' && identityRaw !== 'bot') {
    throw new Error('ATLAS_FEISHU_IDENTITY must be user or bot');
  }

  const intervalRaw = env.ATLAS_FEISHU_SYNC_INTERVAL_MS?.trim();
  const intervalMs = intervalRaw ? Number(intervalRaw) : DEFAULT_INTERVAL_MS;
  if (!Number.isInteger(intervalMs) || intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) {
    throw new Error(
      `ATLAS_FEISHU_SYNC_INTERVAL_MS must be an integer between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS}`,
    );
  }

  return {
    cliConfigDir,
    identity: identityRaw,
    intervalMs,
    ...(baseToken && tableId ? { explicitTarget: { baseToken, tableId, url: null } } : {}),
    ...(baseToken && !tableId ? { existingBaseToken: baseToken } : {}),
  };
}

function normalizeBoolean(value: string | undefined): boolean {
  if (!value?.trim()) return false;
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'on', 'yes'].includes(normalized)) return true;
  if (['0', 'false', 'off', 'no'].includes(normalized)) return false;
  throw new Error('ATLAS_FEISHU_SYNC_ENABLED must be true/false or 1/0');
}
