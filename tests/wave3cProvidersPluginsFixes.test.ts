import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PluginFrame } from '@/features/plugins/components/PluginFrame';
import {
  buildRepositoryURL,
  isOfficialRepository,
  resolvePluginAssetURL,
  resolvePluginPageURL,
} from '@/features/plugins/pluginResources';
import {
  fetchPluginReleaseVersions,
  getGitHubRepositorySlug,
} from '@/features/plugins/pluginReleaseVersions';
import { capturePluginSession, waitForPluginState } from '@/features/plugins/pluginPolling';
import { ResourceDetailView } from '@/features/providers/sheets/ResourceDetailView';
import { useModelDiscovery } from '@/features/providers/sheets/forms/useModelDiscovery';
import { useConnectivityTest } from '@/features/providers/sheets/forms/useConnectivityTest';
import { persistedForm, validateProviderForm } from '@/features/providers/sheets/forms/formChecks';
import {
  buildNativeGroupSettings,
  readNativeGroupSettings,
} from '@/features/providers/nativeGroupSettings';
import type { ProviderEntryFormInput, ProviderResource } from '@/features/providers/types';
import { getOpenAIProviderTotalStats } from '@/components/providers/utils';
import { apiCallApi, apiClient, modelsApi, pluginsApi } from '@/services/api';
import { useAuthStore } from '@/stores';
import { buildRecentRequestCompositeKey } from '@/utils/recentRequests';
import { mountHook } from './helpers/liveHook';

afterEach(() => mock.restore());

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('plugin pages and links cannot reach the panel', () => {
  test('the plugin frame runs in an opaque origin without clipboard reads', () => {
    const html = renderToStaticMarkup(createElement(PluginFrame, { src: '/x', title: 't' }));
    expect(html).toContain('sandbox="allow-scripts allow-forms"');
    expect(html).toContain('allow="clipboard-write"');
    expect(html).not.toContain('allow-same-origin');
    expect(html).not.toContain('clipboard-read');
  });

  test.each([
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'data:image/png;base64,AAAA',
    '//evil.example/page',
    '/\\evil.example/page',
    '/\n/evil.example/page',
    'vbscript:x',
  ])('a plugin page is never framed from %p', (url) => {
    expect(resolvePluginPageURL(url, 'http://panel.example')).toBe('');
  });

  test('pages resolve against the connected server, logos also accept raster data', () => {
    expect(resolvePluginPageURL('/v0/resource/plugins/a', 'http://panel.example')).toBe(
      'http://panel.example/v0/resource/plugins/a'
    );
    expect(resolvePluginAssetURL('data:image/png;base64,AAAA', '')).toBe(
      'data:image/png;base64,AAAA'
    );
    expect(resolvePluginAssetURL('data:image/svg+xml;base64,AAAA', '')).toBe('');
    expect(resolvePluginAssetURL('data:text/html;base64,AAAA', '')).toBe('');
  });

  test('repository links are http(s) only', () => {
    expect(buildRepositoryURL('javascript:alert(1)')).toBe('');
    expect(buildRepositoryURL('//evil.example/a')).toBe('');
    expect(buildRepositoryURL('owner/repo')).toBe('https://github.com/owner/repo');
  });

  test.each([
    'https://github.com/router-for-me/../evil/plugin',
    'https://github.com/router-for-me/%2e%2e/evil/plugin',
    'https://github.com/router-for-me\\..\\evil',
    'https://github.com:444/router-for-me/plugin',
    'https://user@github.com/router-for-me/plugin',
    'https://github.com/router-for-me/plugin/extra',
    'https://github.com.evil.example/router-for-me/plugin',
  ])('%p is not an official repository', (repository) => {
    expect(isOfficialRepository(repository)).toBe(false);
  });

  test('the official repository is recognized', () => {
    expect(isOfficialRepository('https://github.com/router-for-me/plugin')).toBe(true);
  });

  test.each(['owner/repo/../../gists', '../..', 'owner/..', 'owner?x=1/repo', 'owner/repo#x'])(
    'the slug %p never reaches the GitHub API',
    async (repository) => {
      const request = spyOn(apiCallApi, 'request');
      expect(getGitHubRepositorySlug(repository)).toBe('');
      await expect(fetchPluginReleaseVersions(repository)).rejects.toThrow();
      expect(request).not.toHaveBeenCalled();
    }
  );
});

describe('plugin data', () => {
  test('escaped server strings are decoded once', async () => {
    spyOn(apiClient, 'get').mockResolvedValue({
      plugins_enabled: true,
      plugins: [
        {
          id: 'a',
          metadata: { name: 'Tom &amp; Jerry', author: '&lt;b&gt;', version: '1' },
          config_fields: [{ name: 'mode', type: 'enum', enum_values: ['a&#39;b', ' spaced '] }],
          logo: '/logo?a=1&amp;amp;b=2',
        },
      ],
    });
    const [plugin] = (await pluginsApi.list()).plugins;
    expect(plugin.metadata?.name).toBe('Tom & Jerry');
    expect(plugin.metadata?.author).toBe('<b>');
    expect(plugin.configFields[0].enumValues).toEqual(["a'b", ' spaced ']);
    expect(plugin.logo).toBe('/logo?a=1&amp;b=2');
  });

  test('a config patch is conditional on the snapshot it was computed from', async () => {
    spyOn(apiClient, 'captureConnection').mockReturnValue(apiClient);
    spyOn(apiClient, 'getRaw').mockResolvedValue({
      data: { plugins: { configs: { a: { enabled: true, mode: 'x' } } } },
      headers: { etag: '"v1"' },
    } as never);
    const put = spyOn(apiClient, 'put').mockResolvedValue({});
    await pluginsApi.patchConfig('a', { mode: 'y' });
    expect(put.mock.calls[0]?.[1]).toMatchObject({ enabled: true, mode: 'y' });
    expect(put.mock.calls[0]?.[2]).toEqual({ headers: { 'If-Match': '"v1"' } });
  });

  test('a snapshot without an ETag is never written back', async () => {
    spyOn(apiClient, 'captureConnection').mockReturnValue(apiClient);
    spyOn(apiClient, 'getRaw').mockResolvedValue({ data: {}, headers: {} } as never);
    const put = spyOn(apiClient, 'put').mockResolvedValue({});
    await expect(pluginsApi.patchConfig('a', { mode: 'y' })).rejects.toThrow('ETag');
    expect(put).not.toHaveBeenCalled();
  });

  test('polling stops as soon as the page is left', async () => {
    const list = spyOn(pluginsApi, 'list').mockResolvedValue({ plugins: [] } as never);
    const controller = new AbortController();
    const waiting = waitForPluginState(
      'a',
      () => false,
      capturePluginSession(controller.signal),
      60_000,
      30_000
    );
    await Bun.sleep(5);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('results for inputs the form has left behind are discarded', () => {
  const discovery = (baseUrl: string) => ({
    brand: 'codex' as const,
    baseUrl,
    apiKey: 'fixture-key',
    formHeaders: [],
  });

  test('model discovery', async () => {
    const answer = deferred<Array<{ name: string }>>();
    spyOn(modelsApi, 'fetchV1ModelsViaApiCall').mockReturnValue(answer.promise);
    const hook = await mountHook(useModelDiscovery, discovery('https://a.example/v1'));
    let request!: Promise<void>;
    await act(async () => {
      request = hook.result.current.fetch();
    });
    await hook.rerender(discovery('https://b.example/v1'));
    await act(async () => {
      answer.resolve([{ name: 'only-on-a' }]);
      await request;
    });
    expect(hook.result.current).toMatchObject({ models: [], hasFetched: false, loading: false });
    await hook.unmount();
  });

  test('models fetched through one server are dropped on switching to another', async () => {
    spyOn(modelsApi, 'fetchV1ModelsViaApiCall').mockResolvedValue([{ name: 'only-on-a' }]);
    const before = useAuthStore.getState().apiBase;
    const props = discovery('https://a.example/v1');
    const hook = await mountHook(useModelDiscovery, props);
    await act(() => hook.result.current.fetch());
    expect(hook.result.current.models).toHaveLength(1);
    await act(async () => useAuthStore.setState({ apiBase: 'https://other-panel.invalid' }));
    expect(hook.result.current).toMatchObject({ models: [], hasFetched: false });
    await hook.unmount();
    useAuthStore.setState({ apiBase: before });
  });

  test('connectivity test', async () => {
    const answer = deferred<never>();
    spyOn(apiCallApi, 'request').mockReturnValue(answer.promise);
    const messages = {
      baseUrlRequired: 'base',
      endpointInvalid: 'endpoint',
      apiKeyRequired: 'key',
      modelRequired: 'model',
      timeout: () => 'timeout',
      requestFailed: 'failed',
    };
    const args = (baseUrl: string) => ({
      brand: 'codex' as const,
      baseUrl,
      apiKey: 'fixture-key',
      testModel: 'm',
      models: [],
      formHeaders: [],
    });
    const hook = await mountHook(
      (props: ReturnType<typeof args>) => useConnectivityTest(props, messages),
      args('https://a.example/v1')
    );
    let probe!: Promise<void>;
    await act(async () => {
      probe = hook.result.current.runCodex();
    });
    await hook.rerender(args('https://b.example/v1'));
    await act(async () => {
      answer.resolve({ statusCode: 200 } as never);
      await probe;
    });
    expect(hook.result.current.codexStatus.state).toBe('idle');
    expect(hook.result.current.isTestingAny).toBe(false);
    await hook.unmount();
  });
});

describe('native group settings', () => {
  test('headers that are not a record do not count as an edit', () => {
    const group = { name: 'g', headers: 'legacy' };
    const draft = readNativeGroupSettings(group);
    expect(buildNativeGroupSettings(group, { ...draft, name: 'n' })).toEqual({
      name: 'n',
      headers: 'legacy',
    });
  });

  test('excluded models split on commas and lines, and an empty list removes the key', () => {
    const group = { 'excluded-models': ['a'] };
    const draft = readNativeGroupSettings(group);
    expect(
      buildNativeGroupSettings(group, { ...draft, excludedModels: 'a, b\nc,' })['excluded-models']
    ).toEqual(['a', 'b', 'c']);
    expect(buildNativeGroupSettings(group, { ...draft, excludedModels: ' ' })).toEqual({});
  });
});

test('one key behind two proxies counts its requests once', () => {
  const usage = new Map([
    [
      'p',
      new Map([
        [
          buildRecentRequestCompositeKey('https://a.example', 'k'),
          { success: 3, failed: 1, recentRequests: [] },
        ],
      ]),
    ],
  ]);
  const provider = {
    name: 'p',
    baseUrl: 'https://a.example',
    apiKeyEntries: [
      { apiKey: 'k', proxyUrl: 'http://one' },
      { apiKey: 'k', proxyUrl: 'http://two' },
    ],
  };
  expect(getOpenAIProviderTotalStats(provider, usage)).toEqual({ success: 3, failure: 1 });
});

test('the detail view never shows credentials embedded in URLs', () => {
  const resource = {
    brand: 'codex',
    identifier: 'id',
    name: 'n',
    disabled: false,
    baseUrl: 'https://user:hunter2@a.example/v1?api_key=topsecret',
    proxyUrl: 'http://proxy:hunter3@p.example:8080',
    models: [],
    headerCount: 0,
    modelCount: 0,
    raw: {},
  } as unknown as ProviderResource;
  const html = renderToStaticMarkup(createElement(ResourceDetailView, { resource }));
  expect(html).toContain('a.example/v1');
  expect(html).not.toMatch(/hunter|topsecret/);
});

describe('provider form', () => {
  const form: ProviderEntryFormInput = {
    apiKey: 'k',
    name: 'n',
    baseUrl: 'https://a.example',
    prefix: '',
    proxyUrl: '',
    disabled: false,
    models: [],
    headers: [],
    excludedModelsText: '',
  };

  test('choosing a model to test is not an unsaved change', () => {
    expect(persistedForm({ ...form, testModel: 'm' })).toBe(persistedForm(form));
    expect(persistedForm({ ...form, prefix: 'p' })).not.toBe(persistedForm(form));
  });

  test.each([1.5, Number.NaN, 2 ** 53])('priority %p is rejected', (priority) => {
    const check = (value: number | undefined) =>
      validateProviderForm(
        { ...form, priority: value },
        form,
        'codex',
        'edit',
        'standard',
        ((key: string) => key) as never
      );
    expect(check(priority)).toBe('plugin_management.invalid_priority');
    expect(check(3)).toBeNull();
  });

  test('duplicate text replacements block saving until they are resolved', () => {
    const cloak = {
      mode: '',
      strictMode: false,
      sensitiveWordsText: '',
      sensitiveWordsReplace: {},
      sensitiveWordsRegexes: [],
    } as unknown as NonNullable<ProviderEntryFormInput['cloak']>;
    const check = (rows?: { key: string; value: string }[]) =>
      validateProviderForm(
        { ...form, cloak: { ...cloak, sensitiveWordsInvalidDraft: rows } },
        form,
        'claude',
        'edit',
        'standard',
        ((key: string) => key) as never
      );
    const twice = [
      { key: 'a', value: '1' },
      { key: 'a', value: '2' },
    ];
    expect(check(twice)).toBe('sensitive_replacements.duplicate_key');
    expect(check()).toBeNull();
  });
});
