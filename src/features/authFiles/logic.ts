/**
 * 认证文件列表纯逻辑：通配搜索、字段匹配、排序。
 * React-free —— 由 tests/authFilesListLogic.test.ts 直接消费。
 */

import type { AuthFileItem } from '@/types';
import { isRecord } from '@/utils/helpers';
import { isPluginQuotaFile, normalizeQuotaProviderKey, resolveAuthProvider } from '@/utils/quota';
import {
  QUOTA_PROVIDER_TYPES,
  getAuthFileStatusMessage,
  isRuntimeOnlyAuthFile,
  normalizeProviderKey,
  type AuthFileQuotaFilter,
  type QuotaProviderType,
} from './constants';
import { deriveAuthFileIdentity } from './identity';
import type { AuthFilesSortMode } from './uiState';

export interface WildcardSearchMatcher {
  test: (input: string) => boolean;
}

/** 不含 '*' 时返回 null（走 includes 路径）。刻意不加 ^/$ 锚点——保持子串语义，线性时间无正则回溯。 */
export const buildWildcardSearch = (value: string): WildcardSearchMatcher | null => {
  if (!value.includes('*')) return null;
  const segments = value.toLowerCase().split('*').filter(Boolean);
  return {
    test: (input: string) => {
      if (segments.length === 0) return true;
      const haystack = input.toLowerCase();
      let pos = 0;
      for (const segment of segments) {
        const found = haystack.indexOf(segment, pos);
        if (found === -1) return false;
        pos = found + segment.length;
      }
      return true;
    },
  };
};

/** “全部”展示每张受支持卡片自己的额度；指定提供商时只展示匹配的额度。 */
export const resolveAuthFileQuotaType = (
  file: AuthFileItem,
  filter: AuthFileQuotaFilter
): QuotaProviderType | null => {
  if (!filter) return null;

  const provider = resolveAuthProvider(file);
  if (isPluginQuotaFile(file)) {
    if (filter !== 'all' && filter !== 'plugin' && provider !== filter) return null;
    return 'plugin';
  }
  if (QUOTA_PROVIDER_TYPES.has(provider as QuotaProviderType)) {
    if (filter !== 'all' && provider !== normalizeQuotaProviderKey(filter)) return null;
    return provider as QuotaProviderType;
  }

  return null;
};

const matchesField = (
  value: unknown,
  needle: string,
  wildcard: WildcardSearchMatcher | null
): boolean => {
  if (value === null || value === undefined || value === '') return false;
  const content = String(value);
  return wildcard ? wildcard.test(content) : content.toLowerCase().includes(needle);
};

const matchesAuthFileSearchPrepared = (
  file: AuthFileItem,
  needle: string,
  wildcard: WildcardSearchMatcher | null
): boolean => {
  if (!needle) return true;
  return (
    matchesField(file.name, needle, wildcard) ||
    matchesField(file.type, needle, wildcard) ||
    matchesField(file.provider, needle, wildcard) ||
    matchesField(file.email, needle, wildcard) ||
    matchesField(file.projectId, needle, wildcard) ||
    matchesField(getAuthFileStatusMessage(file), needle, wildcard)
  );
};

/**
 * 搜索 haystack：文件名 + 类型 + 提供方 + 账号邮箱 + 项目 ID + 状态/错误信息。
 * 显式不含 account —— api-key 凭证的 account 就是 API key 本身，见 identity.ts。
 */
export const matchesAuthFileSearch = (
  file: AuthFileItem,
  term: string,
  wildcard: WildcardSearchMatcher | null
): boolean => matchesAuthFileSearchPrepared(file, term.toLowerCase(), wildcard);

/** 返回新数组，不改动入参。未知 mode 原序返回拷贝。 */
export const sortAuthFiles = (files: AuthFileItem[], mode: AuthFilesSortMode): AuthFileItem[] => {
  const copy = [...files];
  if (mode === 'default') {
    const providerKeys = new Map(
      copy.map((file) => [
        file,
        normalizeProviderKey(String(file.provider ?? file.type ?? 'unknown')),
      ])
    );
    copy.sort((a, b) => {
      const providerCompare = (providerKeys.get(a) ?? '').localeCompare(providerKeys.get(b) ?? '');
      if (providerCompare !== 0) return providerCompare;
      return a.name.localeCompare(b.name);
    });
  } else if (mode === 'az') {
    // 按卡片主行排（有账号时即 email），所见即所排；同值用文件名决胜。
    // 装饰一次，避免在比较器里重复派生。
    const keys = new Map(copy.map((file) => [file, deriveAuthFileIdentity(file).primary]));
    copy.sort(
      (a, b) => (keys.get(a) ?? '').localeCompare(keys.get(b) ?? '') || a.name.localeCompare(b.name)
    );
  } else if (mode === 'priority') {
    copy.sort((a, b) => {
      const pa = typeof a.priority === 'number' ? a.priority : 0;
      const pb = typeof b.priority === 'number' ? b.priority : 0;
      return pb - pa; // 高优先级排前面
    });
  }
  return copy;
};

export function getAuthFileListResults(
  statusMatches: AuthFileItem[],
  provider: string,
  search: string,
  sortMode: AuthFilesSortMode
) {
  const wildcard = buildWildcardSearch(search);
  const needle = search.toLowerCase();
  const matches = statusMatches.filter((file) => {
    const type = normalizeProviderKey(String(file.type ?? file.provider ?? ''));
    return (
      (provider === 'all' || type === provider) &&
      matchesAuthFileSearchPrepared(file, needle, wildcard)
    );
  });
  const sorted = sortAuthFiles(matches, sortMode);
  const selectableNames = sorted
    .filter((file) => !isRuntimeOnlyAuthFile(file))
    .map((file) => file.name);
  return { sorted, selectableNames };
}

/** The provider's own sentence from a JSON error; any other status text stays as it is. */
export function readStatusMessage(raw: string): { text: string; usageLimit: boolean } {
  try {
    const parsed: unknown = JSON.parse(raw);
    const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : parsed;
    if (isRecord(error)) {
      const message = typeof error.message === 'string' ? error.message.trim() : '';
      return { text: message || raw, usageLimit: error.type === 'usage_limit_reached' };
    }
  } catch {
    // Most status messages are plain text.
  }
  return { text: raw, usageLimit: false };
}

/** Account names on more than one card, which need the file name to tell them apart. */
export function findSharedAccountNames(files: AuthFileItem[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const file of files) {
    const provider = normalizeProviderKey(String(file.type ?? file.provider ?? ''));
    const key = `${provider}:${deriveAuthFileIdentity(file).primary}`;
    if (seen.has(key)) shared.add(key);
    seen.add(key);
  }
  return shared;
}
