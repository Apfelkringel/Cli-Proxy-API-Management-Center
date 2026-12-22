/**
 * Limits survive a page reload within this tab. Providers answer frequent
 * limit queries with 429, so a reload must not ask again right away.
 */

import { isRecord } from '@/utils/helpers';
import type { QuotaCardState } from './providers';

const STORAGE_KEY = 'cli-proxy-limits';

export interface QuotaSnapshot {
  at: number;
  state: QuotaCardState;
}

type SnapshotStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Snapshots by account key; empty when they belong to another server or are unreadable. */
export function readSnapshots(
  server: string,
  storage: SnapshotStorage = sessionStorage
): Record<string, QuotaSnapshot> {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null');
    if (!isRecord(parsed) || parsed.server !== server || !isRecord(parsed.items)) return {};
    return parsed.items as Record<string, QuotaSnapshot>;
  } catch {
    return {};
  }
}

export function writeSnapshots(
  server: string,
  items: Record<string, QuotaSnapshot>,
  storage: SnapshotStorage = sessionStorage
) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ server, items }));
  } catch {
    // Without storage a reload simply asks the provider again.
  }
}
