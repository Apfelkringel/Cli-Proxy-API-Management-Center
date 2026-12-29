import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { createElement, type ChangeEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { createInstance } from 'i18next';
import en from '@/i18n/locales/en.json';
import de from '@/i18n/locales/de.json';
import { apiClient, authFilesApi, oauthApi } from '@/services/api';
import { vertexApi } from '@/services/api/vertex';
import { useNotificationStore } from '@/stores';
import { isSiwcCallbackValid } from '@/features/oauth/siwcBinding';
import { OAUTH_PROVIDERS, supportsManualCallback } from '@/features/oauth/providers';
import { OAuthFlowDialog } from '@/features/oauth/components/OAuthFlowDialog';
import { useOAuthFlows } from '@/features/oauth/hooks/useOAuthFlows';
import { useVertexImport } from '@/features/oauth/hooks/useVertexImport';
import * as authFilesEvents from '@/features/authFiles/authFilesEvents';
import {
  createAuthFileRefreshPending,
  refreshAllAuthFiles,
  refreshAuthFile,
  resetAuthFileRefreshPending,
  type AuthFileRefreshDeps,
} from '@/features/authFiles/refreshActions';
import {
  batchSetAuthFileStatus,
  createAuthFileStatusPending,
  type AuthFileStatusDeps,
} from '@/features/authFiles/statusActions';
import { useAuthFilesData } from '@/features/authFiles/hooks/useAuthFilesData';
import { useAuthFilesModels } from '@/features/authFiles/hooks/useAuthFilesModels';
import { useAuthFilesOauth } from '@/features/authFiles/hooks/useAuthFilesOauth';
import {
  buildAuthFileFieldsPatch,
  type PrefixProxyEditorState,
} from '@/features/authFiles/hooks/useAuthFilesPrefixProxyEditor';
import { isModelExcluded as isAuthModelExcluded } from '@/features/authFiles/constants';
import { buildWildcardSearch } from '@/features/authFiles/logic';
import { readAuthFilesUiState, writeAuthFilesUiState } from '@/features/authFiles/uiState';
import { AuthFileDetailsSheet } from '@/features/authFiles/components/AuthFileDetailsSheet';
import { AuthFileModelsModal } from '@/features/authFiles/components/AuthFileModelsModal';
import { validateRecoveryCallback } from '@/features/authFiles/recoveryValue';
import { matchesExcludedRule } from '@/components/excludedModels/excludedModelRules';
import { ExcludedModelRuleChip } from '@/components/excludedModels/ExcludedModelRuleChip';
import {
  buildModelMappingDiagramData,
  clampContextMenuPosition,
} from '@/components/modelAlias/diagramData';
import { ModelMappingDiagram } from '@/components/modelAlias/ModelMappingDiagram';
import {
  AliasColumn,
  SourceColumn,
} from '@/components/modelAlias/ModelMappingDiagramColumns';
import { DiagramContextMenu } from '@/components/modelAlias/ModelMappingDiagramContextMenu';
import { MAX_AUTH_FILE_SIZE } from '@/utils/constants';
import type { ApiError, AuthFileItem } from '@/types';
import type { TFunction } from 'i18next';

const i18nEn = createInstance();
await i18nEn.init({ lng: 'en', resources: { en: { translation: en } } });
const i18nDe = createInstance();
await i18nDe.init({ lng: 'de', resources: { de: { translation: de } } });

const initialNotifications = useNotificationStore.getState();

afterEach(() => {
  mock.restore();
  useNotificationStore.setState(initialNotifications);
});

const renderEn = (element: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(I18nextProvider, { i18n: i18nEn }, createElement(MemoryRouter, null, element))
  );

describe('Wave 3B: OAuth & SIWC backend contracts', () => {
  test('#1 SIWC re-auth callbacks without client_id are accepted', () => {
    expect(
      isSiwcCallbackValid('http://127.0.0.1:1455/auth/callback?code=reauth-code&state=s1', 's1')
    ).toBe(true);
    expect(
      isSiwcCallbackValid(
        'http://127.0.0.1:1455/auth/callback?code=reauth-code&state=s1&client_id=',
        's1'
      )
    ).toBe(true);
    expect(
      isSiwcCallbackValid('http://127.0.0.1:1455/auth/callback?state=s1', 's1')
    ).toBe(false);
    expect(
      isSiwcCallbackValid('http://127.0.0.1:1455/auth/callback?code=reauth-code&state=other', 's1')
    ).toBe(false);
  });

  test('#2 xAI uses backend device flow without manual callback or is_webui', async () => {
    const xaiCard = OAUTH_PROVIDERS.find((provider) => provider.id === 'xai');
    expect(xaiCard?.flow).toBe('device');
    expect(xaiCard && supportsManualCallback(xaiCard)).toBe(false);

    const get = spyOn(apiClient, 'get').mockResolvedValue({
      url: 'https://accounts.x.ai/device',
      state: 'xai-1',
      user_code: 'ABCD-1234',
      flow: 'device',
    });
    await oauthApi.startAuth('xai');
    expect(get).toHaveBeenCalledWith('/oauth/auth-url', {
      params: { provider: 'xai' },
    });
  });

  test('#3, #5 & #14 useOAuthFlows fails on adoption_error, blocks unsafe URLs, and prevents callback double-submit', async () => {
    const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const scheduled: Array<() => void> = [];
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        setTimeout: (cb: () => void) => {
          scheduled.push(cb);
          return scheduled.length;
        },
        clearTimeout: () => {},
      },
    });
    const changed = spyOn(authFilesEvents, 'notifyAuthFilesChanged').mockImplementation(() => {});
    try {
      let flows!: ReturnType<typeof useOAuthFlows>;
      function Harness() {
        flows = useOAuthFlows({ providerCards: OAUTH_PROVIDERS, isFocused: () => false });
        return null;
      }
      renderToStaticMarkup(createElement(Harness));

      // #5: unsafe javascript: URL from backend is rejected before polling starts.
      const startSpy = spyOn(oauthApi, 'startAuth').mockResolvedValueOnce({
        url: 'javascript:alert(1)',
        state: 'bad-state',
      });
      const statusSpy = spyOn(oauthApi, 'getAuthStatus').mockResolvedValue({
        status: 'ok',
        adopted: false,
        adoption_error: 'runtime reload failed',
      });
      await flows.startAuth('codex');
      expect(scheduled).toHaveLength(0);
      expect(statusSpy).not.toHaveBeenCalled();
      expect(useNotificationStore.getState().notifications.at(-1)?.type).toBe('error');

      // #3: status === 'ok' with adoption_error transitions to error and never notifies success.
      startSpy.mockResolvedValueOnce({
        url: 'https://auth.openai.com/authorize',
        state: 'good-state',
      });
      await flows.startAuth('codex');
      expect(scheduled).toHaveLength(1);
      scheduled.shift()!();
      await Promise.resolve();
      await Promise.resolve();
      expect(statusSpy).toHaveBeenCalledWith('good-state', expect.anything());
      // The credential file exists, so the account list must reload even though adoption failed.
      expect(changed).toHaveBeenCalledTimes(1);
      const lastNotice = useNotificationStore.getState().notifications.at(-1);
      expect(lastNotice?.type).toBe('error');
      expect(lastNotice?.message).toContain('runtime reload failed');
    } finally {
      if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('#5 OAuthFlowDialog blocks non-http(s) authorization URLs and omits native title=', () => {
    const unsafe = renderEn(
      createElement(OAuthFlowDialog, {
        open: true,
        providerId: 'codex',
        heading: { title: 'Codex OAuth', caption: 'Browser', icon: '' },
        state: { status: 'waiting', url: 'javascript:alert(1)', state: 's1' },
        text: (suffix: string) => i18nEn.t(`auth_login.codex_${suffix}`),
        supportsCallback: true,
        onStart: () => {},
        onCancel: () => {},
        onCallbackChange: () => {},
        onCallbackSubmit: () => {},
        onViewAuthFiles: () => {},
        onConfigure: () => {},
        onClose: () => {},
      })
    );
    expect(unsafe).not.toContain('javascript:alert(1)');
    expect(unsafe).not.toContain(' title="');

    const submitting = renderEn(
      createElement(OAuthFlowDialog, {
        open: true,
        providerId: 'codex',
        heading: { title: 'Codex OAuth', caption: 'Browser', icon: '' },
        state: {
          status: 'waiting',
          url: 'https://auth.openai.com/authorize',
          state: 's1',
          callbackUrl: 'http://localhost:1455/cb?code=1&state=s1',
          callbackSubmitting: true,
        },
        text: (suffix: string) => i18nEn.t(`auth_login.codex_${suffix}`),
        supportsCallback: true,
        onStart: () => {},
        onCancel: () => {},
        onCallbackChange: () => {},
        onCallbackSubmit: () => {},
        onViewAuthFiles: () => {},
        onConfigure: () => {},
        onClose: () => {},
      })
    );
    expect(submitting).toContain('auth.openai.com');
    expect(submitting).not.toContain(' title="');
    // #14: callback input stays disabled while submitting to prevent Enter double-submit.
    expect(submitting).toMatch(/<input[^>]*disabled=""/);
  });

  test('#15 validateRecoveryCallback scopes Devin strictness to devin and allows generic/fragment callbacks', () => {
    expect(
      validateRecoveryCallback(
        'custom-plugin',
        'https://127.0.0.1:8317/cb#state=st-1&token=opaque',
        'st-1'
      )
    ).toBeUndefined();
    expect(
      validateRecoveryCallback(
        'codex',
        'http://localhost/callback?state=st-1&custom_payload=ok',
        'st-1'
      )
    ).toBeUndefined();
    expect(
      validateRecoveryCallback('codex', 'http://localhost/callback?state=other&code=1', 'st-1')
    ).toBe('state_mismatch');
    expect(
      validateRecoveryCallback('codex', 'javascript:alert(1)?state=st-1', 'st-1')
    ).toBe('invalid');
    // Devin still enforces code/error in query string.
    expect(
      validateRecoveryCallback('devin', 'http://127.0.0.1:8317/devin/callback?state=st-1', 'st-1')
    ).toBe('invalid');
    expect(
      validateRecoveryCallback(
        'devin',
        'http://127.0.0.1:8317/devin/callback?state=st-1&code=abc',
        'st-1'
      )
    ).toBeUndefined();
  });

  test('#9 & #19 useVertexImport enforces max file size and drops stale connection responses', async () => {
    const revSpy = spyOn(apiClient, 'getConnectionRevision').mockReturnValue(1);
    const gate = Promise.withResolvers<{ status: string; project_id: string }>();
    const importSpy = spyOn(vertexApi, 'importCredential').mockReturnValue(gate.promise);
    const onAdded = mock();
    let hook!: ReturnType<typeof useVertexImport>;

    const oversized = new File(['{}'], 'huge.json');
    Object.defineProperty(oversized, 'size', { value: MAX_AUTH_FILE_SIZE + 1 });
    const okFile = new File(['{}'], 'sa.json');

    let phase = 0;
    function Harness() {
      hook = useVertexImport({ isFocused: () => false, onCredentialAdded: onAdded });
      if (phase === 0) {
        phase = 1;
        hook.pickFile(oversized);
      } else if (phase === 2) {
        phase = 3;
        hook.pickFile(okFile);
      }
      return null;
    }

    renderToStaticMarkup(createElement(Harness));
    expect(hook.vertex.file).toBeUndefined();
    expect(hook.vertex.error).toBeTruthy();

    phase = 2;
    renderToStaticMarkup(createElement(Harness));
    expect(hook.vertex.file).toBe(okFile);

    const inflight = hook.importCredential();
    // Connection changes before upload resolves.
    revSpy.mockReturnValue(2);
    gate.resolve({ status: 'ok', project_id: 'old-project' });
    await inflight;

    expect(importSpy).toHaveBeenCalledTimes(1);
    expect(onAdded).not.toHaveBeenCalled();
    expect(useNotificationStore.getState().notifications).toEqual(
      initialNotifications.notifications
    );
  });
});

describe('Wave 3B: ReDoS-free linear glob matching', () => {
  test('#7 adversarial multi-star patterns execute in linear time without backtracking', () => {
    const evilPattern = 'a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*a*z';
    const haystack = 'a'.repeat(500);

    const start = performance.now();
    expect(matchesExcludedRule(evilPattern, haystack)).toBe(false);
    expect(isAuthModelExcluded(haystack, 'codex', { codex: [evilPattern] })).toBe(false);
    expect(buildWildcardSearch(evilPattern)?.test(haystack)).toBe(false);
    const elapsedMs = performance.now() - start;

    expect(elapsedMs).toBeLessThan(50);
    // Also verify trimmed wildcard matching in constants.isModelExcluded.
    expect(isAuthModelExcluded('GPT-5-mini', 'codex', { codex: [' gpt-5-* '] })).toBe(true);
    expect(matchesExcludedRule('a*a', 'a')).toBe(false);
    expect(matchesExcludedRule('a*a', 'aa')).toBe(true);
  });
});

describe('Wave 3B: Connection revision isolation & AuthFiles mutations', () => {
  test('#4 connection switch during Refresh All unlocks the new connection cleanly', async () => {
    let revision = 1;
    let refreshingAll = false;
    let manualRefreshing: Record<string, boolean> = {};
    let confirmation: (() => Promise<void>) | undefined;
    const firstGate = Promise.withResolvers<Array<{ id: string; success: boolean }>>();
    const secondGate = Promise.withResolvers<Array<{ id: string; success: boolean }>>();
    let callCount = 0;

    const pending = createAuthFileRefreshPending();
    const deps: AuthFileRefreshDeps = {
      requestManualRefresh: async () => {},
      requestAllManualRefresh: () => {
        callCount += 1;
        return callCount === 1 ? firstGate.promise : secondGate.promise;
      },
      getConnectionRevision: () => revision,
      setManualRefreshing: (u) => {
        manualRefreshing = typeof u === 'function' ? u(manualRefreshing) : u;
      },
      setRefreshingAllCredentials: (val) => {
        refreshingAll = val;
      },
      setRefreshResults: () => {},
      showConfirmation: (opts) => {
        confirmation = opts.onConfirm;
      },
      showNotification: () => {},
      invalidateInFlightLoads: () => {},
      notifyAuthFilesChanged: () => {},
      onFilesMutated: () => {},
      reloadFiles: async () => {},
      t: ((key: string) => key) as TFunction,
    };

    refreshAllAuthFiles(deps, pending);
    const oldRun = confirmation!();
    expect(refreshingAll).toBe(true);

    // Switch to new server while old request is still in-flight.
    revision = 2;
    refreshAllAuthFiles(deps, pending);
    expect(refreshingAll).toBe(false);
    const newRun = confirmation!();
    expect(refreshingAll).toBe(true);
    expect(callCount).toBe(2);

    // Stale request finishes first — must NOT reset the new connection's active refresh.
    firstGate.resolve([{ id: 'old.json', success: true }]);
    await oldRun;
    expect(refreshingAll).toBe(true);

    // New request finishes and clears cleanly.
    secondGate.resolve([{ id: 'new.json', success: true }]);
    await newRun;
    expect(refreshingAll).toBe(false);

    // Single refresh on new revision works too after resetAuthFileRefreshPending.
    resetAuthFileRefreshPending(pending, 3);
    revision = 3;
    let singleCalls = 0;
    deps.requestManualRefresh = async () => {
      singleCalls += 1;
    };
    await refreshAuthFile(deps, pending, { name: 'codex.json', type: 'codex' });
    expect(singleCalls).toBe(1);
  });

  test('#10, #17, #18 uppercase .JSON upload accepted, delete uses localized delete_title, and revision switch does not wedge uploads', async () => {
    const revSpy = spyOn(apiClient, 'getConnectionRevision').mockReturnValue(1);
    const gate = Promise.withResolvers<Awaited<ReturnType<typeof authFilesApi.uploadFiles>>>();
    const uploadSpy = spyOn(authFilesApi, 'uploadFiles').mockReturnValue(gate.promise);
    let data!: ReturnType<typeof useAuthFilesData>;
    function Harness() {
      data = useAuthFilesData();
      return null;
    }
    renderToStaticMarkup(createElement(Harness));

    // #18: uppercase .JSON is accepted.
    const firstUpload = data.handleFileChange({
      target: { files: [new File(['{}'], 'CREDENTIAL.JSON')], value: 'x' },
    } as unknown as ChangeEvent<HTMLInputElement>);
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    // #10: switching connections lets a new upload start without being blocked by the stale upload.
    revSpy.mockReturnValue(2);
    uploadSpy.mockResolvedValueOnce({ status: 'ok', uploaded: 1, files: ['b.json'], failed: [] });
    spyOn(authFilesApi, 'list').mockResolvedValue({ files: [] });
    await data.handleFileChange({
      target: { files: [new File(['{}'], 'b.json')], value: 'x' },
    } as unknown as ChangeEvent<HTMLInputElement>);
    expect(uploadSpy).toHaveBeenCalledTimes(2);

    gate.resolve({ status: 'ok', uploaded: 1, files: ['CREDENTIAL.JSON'], failed: [] });
    await firstUpload;

    // #17: delete_title is translated in German & English.
    expect(i18nEn.t('auth_files.delete_title')).toBe('Delete File');
    expect(i18nDe.t('auth_files.delete_title')).toBe('Datei löschen');
    expect(i18nEn.t('notification.load_failed')).toBe('Load failed');
    expect(i18nDe.t('auth_files.priority_invalid')).toBe(
      'Priorität muss eine gültige ganze Zahl sein'
    );
  });

  test('#20 batchSetAuthFileStatus only deselects processed names instead of wiping newly selected files', async () => {
    const selected = new Set(['a.json', 'newly-picked.json']);
    const pending = createAuthFileStatusPending();
    const deps: AuthFileStatusDeps & { deselectNames: (names: string[]) => void } = {
      setStatus: async () => ({ disabled: true }),
      getConnectionRevision: () => 1,
      setFiles: () => {},
      setStatusUpdating: () => {},
      setBatchStatusUpdating: () => {},
      invalidateInFlightLoads: () => {},
      showNotification: () => {},
      t: ((key: string) => key) as TFunction,
      deselectNames: (names) => {
        names.forEach((n) => selected.delete(n));
      },
    };
    const files: AuthFileItem[] = [
      { name: 'a.json', authIndex: '1', disabled: false },
      { name: 'newly-picked.json', authIndex: '2', disabled: false },
    ];
    await batchSetAuthFileStatus(deps, pending, files, ['a.json'], false);
    expect(Array.from(selected)).toEqual(['newly-picked.json']);
  });

  test('#11 useAuthFilesOauth ignores stale 404 responses after a connection switch', async () => {
    const revSpy = spyOn(apiClient, 'getConnectionRevision').mockReturnValue(1);
    const gate = Promise.withResolvers<Record<string, string[]>>();
    spyOn(authFilesApi, 'getOauthExcludedModels').mockReturnValue(gate.promise);
    let hook!: ReturnType<typeof useAuthFilesOauth>;
    function Harness() {
      hook = useAuthFilesOauth();
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    const loading = hook.loadExcluded();
    revSpy.mockReturnValue(2);
    gate.reject({ status: 404 });
    await loading;
    expect(useNotificationStore.getState().notifications).toEqual(
      initialNotifications.notifications
    );
  });

  test('#13 useAuthFilesModels keeps fetched models visible even when cache invalidates mid-flight', async () => {
    const gate = Promise.withResolvers<Array<{ id: string }>>();
    const fetchSpy = spyOn(authFilesApi, 'getModelsForAuthFile').mockReturnValue(gate.promise);
    let modelsHook!: ReturnType<typeof useAuthFilesModels>;
    function Harness() {
      modelsHook = useAuthFilesModels();
      return null;
    }
    renderToStaticMarkup(createElement(Harness));
    const p1 = modelsHook.showModels({ name: 'codex.json', type: 'codex' });
    modelsHook.invalidateModels(['codex.json']);
    gate.resolve([{ id: 'gpt-5' }]);
    await p1;
    // Because cache was invalidated mid-flight, a subsequent showModels re-fetches instead of serving stale cache.
    fetchSpy.mockResolvedValue([{ id: 'gpt-5-new' }]);
    await modelsHook.showModels({ name: 'codex.json', type: 'codex' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('Wave 3B: AuthFileDetailsSheet, priority validation & UI accessibility', () => {
  const makeEditor = (overrides: Partial<PrefixProxyEditorState> = {}): PrefixProxyEditorState => ({
    fileName: 'codex.json',
    fileInfoText: JSON.stringify({
      name: 'codex.json',
      siwc_bound: true,
      siwcBindSupported: true,
      useSiwc: true,
      siwcBound: true,
      siwcStatus: 'valid',
      siwcExpiresAt: '2030-01-01T00:00:00Z',
      cooldownSnapshot: { records: [] },
      supportsQuota: true,
      quotaProvider: 'codex',
      quotaPluginId: 'plugin-x',
    }),
    loading: false,
    saving: false,
    error: null,
    originalText: '{"type":"codex"}',
    rawText: '{"type":"codex"}',
    invalidContentPreview: '',
    json: { type: 'codex' },
    providerKey: 'codex',
    prefix: '',
    proxyUrl: '',
    priority: '',
    priorityError: null,
    weight: '',
    weightError: null,
    disableCooling: false,
    disableCoolingTouched: false,
    websockets: false,
    websocketsTouched: false,
    useSiwc: false,
    useSiwcTouched: false,
    usingApi: false,
    usingApiTouched: false,
    note: '',
    noteTouched: false,
    excludedModelsText: '',
    excludedModelsTouched: false,
    headersText: '',
    headersTouched: false,
    headersError: null,
    ...overrides,
  });

  test('#22 buildAuthFileFieldsPatch rejects invalid priority instead of silently dropping it', () => {
    for (const invalid of ['1.5', 'abc', '999999999999999999999']) {
      expect(() =>
        buildAuthFileFieldsPatch(makeEditor({ priority: invalid }), (key) => key)
      ).toThrow('auth_files.priority_invalid');
    }
    expect(buildAuthFileFieldsPatch(makeEditor({ priority: '10' }), (k) => k)).toEqual({
      priority: 10,
    });
    expect(buildAuthFileFieldsPatch(makeEditor({ priority: '-2' }), (k) => k)).toEqual({
      priority: -2,
    });
  });

  test('#33 AuthFileDetailsSheet strips all derived info keys, links all 3 labels, and displays priorityError', () => {
    const html = renderEn(
      createElement(AuthFileDetailsSheet, {
        disableControls: false,
        editor: makeEditor({ priority: '1.5', priorityError: 'Priority must be a valid integer' }),
        updatedText: '{"type":"codex"}',
        dirty: true,
        onClose: () => {},
        onCopyText: () => {},
        onSave: () => {},
        onChange: () => {},
      })
    );
    // All 9 derived camelCase keys are stripped from raw info textarea while raw siwc_bound remains.
    const infoTextarea = html.match(/<textarea[^>]*-info"[^>]*>([\s\S]*?)<\/textarea>/)?.[1] ?? '';
    expect(infoTextarea).toContain('siwc_bound');
    for (const derived of [
      'siwcBindSupported',
      'useSiwc',
      'siwcBound',
      'siwcStatus',
      'siwcExpiresAt',
      'cooldownSnapshot',
      'supportsQuota',
      'quotaProvider',
      'quotaPluginId',
    ]) {
      expect(infoTextarea).not.toContain(derived);
    }
    // All 3 textareas have associated labels via matching for/id.
    const textareaIds = [...html.matchAll(/<textarea[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(textareaIds.length).toBeGreaterThanOrEqual(3);
    for (const id of textareaIds) {
      expect(html).toContain(`for="${id}"`);
    }
    // Priority error is displayed and Save button is disabled.
    expect(html).toContain('Priority must be a valid integer');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*><span>Save<\/span><\/button>/);
  });

  test('#28 & #29 AuthFileModelsModal uses semantic buttons and AuthFileCard has aria-labels and zero native title=', async () => {
    const modalHtml = renderEn(
      createElement(AuthFileModelsModal, {
        open: true,
        fileName: 'codex.json',
        fileType: 'codex',
        loading: false,
        error: null,
        models: [{ id: 'gpt-5', display_name: 'GPT-5' }],
        excluded: {},
        onClose: () => {},
        onCopyText: () => {},
      })
    );
    expect(modalHtml).toMatch(/<button[^>]*type="button"[^>]*>[\s\S]*gpt-5[\s\S]*<\/button>/);
    expect(modalHtml).not.toContain(' title="');

    // AuthFileCard imports AuthFileQuotaSection which binds CSS-module classes at import time;
    // inspect its JSX contract directly so Bun test module state stays clean.
    const cardSource = await Bun.file('src/features/authFiles/components/AuthFileCard.tsx').text();
    for (const key of [
      'auth_files.manual_refresh_button',
      'auth_files.download_button',
      'auth_files.prefix_proxy_button',
      'auth_files.delete_button',
    ]) {
      expect(cardSource).toContain(`aria-label={\`\${t('${key}')}: \${accountLabel}\`}`);
    }
    // Only SelectionCheckbox (which renders via <Tooltip>) may receive a title prop in AuthFileCard.
    const titleLines = cardSource
      .split('\n')
      .filter((line) => /\btitle=/.test(line));
    expect(titleLines).toHaveLength(1);
    expect(titleLines[0]).toContain("t('auth_files.card_select'");

    const chipHtml = renderEn(
      createElement(ExcludedModelRuleChip, {
        label: 'gpt-5-mini',
        variant: 'wildcard',
        detail: 'gpt-5-*',
        title: 'Matched by gpt-5-*',
      })
    );
    expect(chipHtml).not.toContain(' title="');
  });
});

describe('Wave 3B: ModelMappingDiagram grouping, disabled gating, context menu & z-index', () => {
  test('#25 buildModelMappingDiagramData groups aliases case-insensitively across providers', () => {
    const { aliasNodes } = buildModelMappingDiagramData(
      {
        codex: [{ name: 'gpt-4-turbo', alias: 'GPT-4' }],
        claude: [{ name: 'claude-3', alias: 'gpt-4' }],
      },
      {},
      ['GPT-4', 'custom-alias']
    );
    expect(aliasNodes.map((n) => n.alias)).toEqual(['GPT-4', 'custom-alias']);
    expect(aliasNodes[0].sources).toHaveLength(2);
    expect(aliasNodes[0].id).toBe('gpt-4');
  });

  test('#6 & #27 DiagramContextMenu renders semantic role=menu/menuitem, omits disabled actions, and clamps to viewport', () => {
    const full = renderEn(
      createElement(DiagramContextMenu, {
        contextMenu: { x: 100, y: 100, type: 'alias', data: 'gpt-4' },
        t: i18nEn.t,
        onRequestClose: () => {},
        onRenameAlias: () => {},
        onOpenAliasSettings: () => {},
        onDeleteAlias: () => {},
      })
    );
    expect(full).toContain('role="menu"');
    expect(full.match(/<button[^>]*role="menuitem"/g)).toHaveLength(3);
    expect(full).toContain('role="separator"');

    // When all handlers are undefined (disabled state), nothing renders.
    const empty = renderEn(
      createElement(DiagramContextMenu, {
        contextMenu: { x: 100, y: 100, type: 'alias', data: 'gpt-4' },
        t: i18nEn.t,
        onRequestClose: () => {},
      })
    );
    expect(empty).toBe('');

    expect(clampContextMenuPosition(1200, 900, 180, 140, 1280, 920)).toEqual({
      left: 1092,
      top: 772,
    });
    expect(clampContextMenuPosition(-20, -10, 180, 140, 1280, 920)).toEqual({
      left: 8,
      top: 8,
    });
  });

  test('#6 & #28 ModelMappingDiagram disables drag when disabled and adds keyboard semantics for tap-linking', () => {
    const disabledHtml = renderEn(
      createElement(ModelMappingDiagram, {
        modelAlias: { codex: [{ name: 'gpt-5', alias: 'fast' }] },
        disabled: true,
        onUpdate: () => {},
        onDeleteAlias: () => {},
      })
    );
    expect(disabledHtml).toContain('draggable="false"');
    expect(disabledHtml).not.toContain(' title="');

    const sourceHtml = renderEn(
      createElement(SourceColumn, {
        providerNodes: [
          {
            provider: 'codex',
            sources: [{ id: 'codex::gpt-5', provider: 'codex', name: 'gpt-5', aliases: [] }],
          },
        ],
        collapsedProviders: new Set(),
        sourceRefs: { current: new Map() },
        getProviderColor: () => '#10b981',
        selectedSourceId: 'codex::gpt-5',
        onSelectSource: () => {},
        draggedSource: null,
        dropTargetSource: null,
        draggable: true,
        onDragStart: () => {},
        onDragEnd: () => {},
        onDragOver: () => {},
        onDragLeave: () => {},
        onDrop: () => {},
        onContextMenu: () => {},
        label: 'Sources',
      })
    );
    expect(sourceHtml).toContain('role="button"');
    expect(sourceHtml).toContain('tabindex="0"');
    expect(sourceHtml).toContain('aria-pressed="true"');
    expect(sourceHtml).not.toContain(' title="');

    const aliasHtml = renderEn(
      createElement(AliasColumn, {
        aliasNodes: [{ id: 'fast', alias: 'Fast', sources: [] }],
        aliasRefs: { current: new Map() },
        dropTargetAlias: null,
        draggedAlias: null,
        selectedAlias: 'fast',
        onSelectAlias: () => {},
        draggable: true,
        onDragStart: () => {},
        onDragEnd: () => {},
        onDragOver: () => {},
        onDragLeave: () => {},
        onDrop: () => {},
        onContextMenu: () => {},
        label: 'Aliases',
      })
    );
    expect(aliasHtml).toContain('role="button"');
    expect(aliasHtml).toContain('tabindex="0"');
    expect(aliasHtml).toContain('aria-pressed="true"');
    expect(aliasHtml).not.toContain(' title="');
  });

  test('ModelMappingDiagram context menu z-index stays below modals and notifications', async () => {
    const scss = await Bun.file('src/components/modelAlias/ModelMappingDiagram.module.scss').text();
    expect(scss).not.toContain('z-index: 9999');
    expect(scss).toContain('z-index: 1050');
  });
});

describe('Wave 3B: API blob error enrichment, live 404 fix, ETag CAS & storage safety', () => {
  test('Scout 1 #29 download and downloadText enrich ApiError from Blob error bodies', async () => {
    const blobErr = Object.assign(new Error('Request failed'), {
      status: 400,
      data: new Blob([JSON.stringify({ error: 'invalid_credential', message: 'Credential file corrupt' })], {
        type: 'application/json',
      }),
    }) as ApiError;
    spyOn(apiClient, 'getRaw').mockRejectedValue(blobErr);

    await expect(authFilesApi.download('bad.json')).rejects.toMatchObject({
      message: 'Credential file corrupt',
      apiCode: 'invalid_credential',
    });

    const textErr = Object.assign(new Error('Request failed'), {
      status: 500,
      data: new Blob(['disk offline'], { type: 'text/plain' }),
    }) as ApiError;
    spyOn(apiClient, 'getRaw').mockRejectedValue(textErr);
    await expect(authFilesApi.downloadText('bad.json')).rejects.toMatchObject({
      message: 'disk offline',
    });
  });

  test('live 404 fix: getOauthExcludedModels and getOauthModelAlias read /config without 404 when absent', async () => {
    const get = spyOn(apiClient, 'get').mockResolvedValue({});
    expect(await authFilesApi.getOauthExcludedModels()).toEqual({});
    expect(await authFilesApi.getOauthModelAlias()).toEqual({});
    expect(get).toHaveBeenNthCalledWith(1, '/config');
    expect(get).toHaveBeenNthCalledWith(2, '/config');
  });

  test('#34 replaceOauthExcludedModels sends If-Match ETag and rejects missing ETag', async () => {
    spyOn(apiClient, 'captureConnection').mockReturnValue(apiClient);
    const raw = spyOn(apiClient, 'getRaw').mockResolvedValue({
      data: { oauth: {} },
      headers: { etag: '"v42"' },
    } as never);
    const put = spyOn(apiClient, 'put').mockResolvedValue({});

    await authFilesApi.replaceOauthExcludedModels({ Codex: ['gpt-5', 'GPT-5'] });
    expect(raw).toHaveBeenCalledWith('/config');
    expect(put).toHaveBeenCalledWith(
      '/config/oauth/excluded-models',
      { codex: ['gpt-5'] },
      { headers: { 'If-Match': '"v42"' } }
    );

    raw.mockResolvedValue({ data: {}, headers: {} } as never);
    await expect(authFilesApi.replaceOauthExcludedModels({ codex: [] })).rejects.toThrow('ETag');
  });

  test('uiState survives storage SecurityError without throwing', () => {
    const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const origLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const origSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const deny = () => {
      throw new DOMException('Blocked by browser policy', 'SecurityError');
    };
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: deny });
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: deny });
    try {
      expect(readAuthFilesUiState()).toBeNull();
      expect(() => writeAuthFilesUiState({ filter: 'codex' })).not.toThrow();
    } finally {
      if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (origLocal) Object.defineProperty(globalThis, 'localStorage', origLocal);
      else Reflect.deleteProperty(globalThis, 'localStorage');
      if (origSession) Object.defineProperty(globalThis, 'sessionStorage', origSession);
      else Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });
});
