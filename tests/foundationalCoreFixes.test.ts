import { describe, expect, test } from 'bun:test';
import { computeApiUrl, normalizeApiBase, resolveLoginBase } from '../src/utils/connection';
import { formatDisplayUrl, isSafeHttpUrl, sanitizeHttpUrl } from '../src/utils/safeUrl';
import { formatFileSize, maskApiKey } from '../src/utils/format';
import { compareVersions } from '../src/utils/compareVersions';
import {
  normalizeGeminiKeyConfig,
  normalizeOpenAIProvider,
  normalizeProviderKeyConfig,
} from '../src/services/api/transformers';
import { statusBarDataFromRecentRequests } from '../src/utils/recentRequests';
import { useNotificationStore } from '../src/stores/useNotificationStore';
import { isSupportedTheme, useThemeStore } from '../src/stores/useThemeStore';
import { enrichApiErrorFromBlob } from '../src/services/api/apiError';
import type { ApiError } from '../src/types';

describe('Wave 1 core foundational fixes', () => {
  test('normalizeApiBase discards hash, query, and /management.html suffix', () => {
    expect(normalizeApiBase('http://127.0.0.1:8317/management.html#/login?next=quota')).toBe(
      'http://127.0.0.1:8317'
    );
    expect(normalizeApiBase('https://proxy.example/sub/management.html#/overview')).toBe(
      'https://proxy.example/sub'
    );
    expect(normalizeApiBase('http://proxy.example/#/login')).toBe('http://proxy.example');
    expect(normalizeApiBase('javascript:alert(1)')).toBe('');
    expect(normalizeApiBase('file:///index.html')).toBe('');
    expect(computeApiUrl('   ')).toBe('');
  });

  test('safeUrl blocks non-http schemes and strips credentials from display URLs', () => {
    expect(isSafeHttpUrl('https://example.com/path')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:8317')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('//evil.example/x')).toBe(false);
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBe('');
    expect(formatDisplayUrl('http://user:secret@proxy.example:8080/v1?api_key=abc#frag')).toBe(
      'http://proxy.example:8080/v1'
    );
    expect(formatDisplayUrl('api.example.com/v1')).toBe('api.example.com/v1');
  });

  test('maskApiKey fully masks short keys and formatFileSize handles edge values', () => {
    expect(maskApiKey('abcd')).toBe('****');
    expect(maskApiKey('ab')).toBe('****');
    expect(maskApiKey('123456')).toBe('1********6');
    expect(maskApiKey('sk-1234567890')).toBe('sk******90');
    expect(formatFileSize(-10)).toBe('0 B');
    expect(formatFileSize(Number.NaN)).toBe('0 B');
    expect(formatFileSize(1024 ** 4)).toBe('1.00 TB');
  });

  test('compareVersions treats git-describe post-release builds as newer than base tag', () => {
    expect(compareVersions('v8.1.0-3-gabc1234', 'v8.1.0')).toBe(1);
    expect(compareVersions('v8.1.0', 'v8.1.0-3-gabc1234')).toBe(-1);
    expect(compareVersions('v8.1.0-5-gdef5678', 'v8.1.0-3-gabc1234')).toBe(1);
    expect(compareVersions('v8.1.0-rc.1-2-gabc1234', 'v8.1.0-rc.1')).toBe(1);
    expect(compareVersions('v8.1.0', 'v8.1.0-rc.1-2-gabc1234')).toBe(1);
  });

  test('transformers read auth_index snake_case and allow unnamed OpenAI-compatible groups', () => {
    expect(
      normalizeProviderKeyConfig({ 'api-key': 'k1', auth_index: 'idx-1' })?.authIndex
    ).toBe('idx-1');
    expect(normalizeGeminiKeyConfig({ 'api-key': 'k2', auth_index: 'idx-2' })?.authIndex).toBe(
      'idx-2'
    );
    const unnamed = normalizeOpenAIProvider({
      'base-url': 'https://api.example.com/v1',
      auth_index: 'idx-3',
      keys: [{ 'api-key': 'k3' }],
    });
    expect(unnamed).not.toBeNull();
    expect(unnamed?.name).toBe('openai-compatibility');
    expect(unnamed?.authIndex).toBe('idx-3');
  });

  test.each(['https:/server.example:8317', 'htp://server:8317', 'javascript:alert(1)'])(
    'a mistyped login address %s never falls back to another server',
    (input) => {
      expect(resolveLoginBase(input, 'http://panel.example')).toBeNull();
    }
  );

  test('an empty login address uses the detected server', () => {
    expect(resolveLoginBase('  ', 'http://panel.example')).toBe('http://panel.example');
    expect(resolveLoginBase('server:8317', 'http://panel.example')).toBe('http://server:8317');
  });

  test('statusBarDataFromRecentRequests aligns blocks to 10-minute wall-clock windows', () => {
    const data = statusBarDataFromRecentRequests([{ time: '15:00-15:10', success: 3, failed: 1 }]);
    const last = data.blockDetails.at(-1)!;
    expect(last.success).toBe(3);
    expect(last.startTime % 600_000).toBe(0);
    expect(Date.now() - last.startTime).toBeLessThan(600_000 + 1_000);
  });

  test('showConfirmation cancels displaced confirmation and hideConfirmation checks id', () => {
    let cancelled = 0;
    useNotificationStore.getState().clearSession();
    useNotificationStore.getState().showConfirmation({
      message: 'first',
      onConfirm: () => {},
      onCancel: () => {
        cancelled += 1;
      },
    });
    const firstId = useNotificationStore.getState().confirmation.id;
    useNotificationStore.getState().showConfirmation({
      message: 'second',
      onConfirm: () => {},
    });
    expect(cancelled).toBe(1);
    useNotificationStore.getState().hideConfirmation(firstId);
    expect(useNotificationStore.getState().confirmation.isOpen).toBe(true);
    useNotificationStore.getState().hideConfirmation();
    expect(useNotificationStore.getState().confirmation.isOpen).toBe(false);
  });

  test('useThemeStore defaults to light mode and validates theme values', () => {
    expect(useThemeStore.getState().theme).toBe('light');
    expect(isSupportedTheme('light')).toBe(true);
    expect(isSupportedTheme('system')).toBe(false);
  });

  test('enrichApiErrorFromBlob extracts JSON errors and rejects raw HTML error pages', async () => {
    const htmlErr = new Error('original 502') as ApiError;
    htmlErr.data = new Blob(['<html>Bad gateway</html>'], { type: 'text/html' });
    await enrichApiErrorFromBlob(htmlErr, undefined, { allowPlainText: true });
    expect(htmlErr.message).toBe('original 502');

    const plainErr = new Error('Request failed with status code 404') as ApiError;
    plainErr.data = new Blob(['file not found'], { type: 'text/plain' });
    await enrichApiErrorFromBlob(plainErr, undefined, { allowPlainText: true });
    expect(plainErr.message).toBe('file not found');

    const jsonErr = new Error('Request failed') as ApiError;
    jsonErr.data = new Blob([JSON.stringify({ error: 'not_found', message: 'missing auth' })], {
      type: 'application/json',
    });
    await enrichApiErrorFromBlob(jsonErr);
    expect(jsonErr.message).toBe('missing auth');
    expect(jsonErr.apiCode).toBe('not_found');
  });
});
