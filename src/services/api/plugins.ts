import { apiClient } from './client';
import { getConfigValue, guardConfigConnection } from './configValue';
import { isRecord } from '@/utils/helpers';
import {
  isManagementOAuthProviderKey,
  normalizeManagementOAuthProviderKey,
} from '@/utils/providerKeys';
import type {
  PluginConfigField,
  PluginConfigObject,
  PluginDeleteResult,
  PluginListEntry,
  PluginListResponse,
  PluginMetadata,
  PluginMenu,
  PluginOAuthProviderEntry,
  PluginStoreEntry,
  PluginStoreInstallResult,
  PluginStoreLocale,
  PluginStorePlatform,
  PluginStoreResponse,
  PluginStoreSourceError,
} from '@/types';

const asString = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  return String(value);
};

// The backend escapes every plugin and store string with Go's html.EscapeString. Undo only
// that encoding in one pass: literal entity text must not be decoded twice.
// These remain untrusted strings rendered through React text/attribute props.
const pluginEntryEntities: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&#34;': '"',
  '&#39;': "'",
};
const unescapePluginText = (value: unknown): string =>
  asString(value).replace(/&(?:amp|lt|gt|#34|#39);/g, (entity) => pluginEntryEntities[entity]);
const decodePluginEntryText = (value: unknown): string => unescapePluginText(value).trim();

const asBoolean = (value: unknown): boolean => value === true;

const normalizePluginOAuthProvider = (value: unknown): string | undefined => {
  const provider = normalizeManagementOAuthProviderKey(decodePluginEntryText(value));
  return isManagementOAuthProviderKey(provider) ? provider : undefined;
};

/** 同一插件可声明多个登录入口：按声明顺序去重，逐项做与单数字段相同的归一化。 */
const normalizePluginOAuthProviders = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const providers: string[] = [];
  for (const item of value) {
    const provider = normalizePluginOAuthProvider(item);
    if (provider && !providers.includes(provider)) providers.push(provider);
  }
  return providers;
};

/** 入口级名称与图标，只保留插件真正声明过的 identifier。 */
const normalizePluginOAuthProviderEntries = (
  value: unknown,
  providers: readonly string[]
): PluginOAuthProviderEntry[] => {
  if (!Array.isArray(value) || providers.length === 0) return [];
  const entries: PluginOAuthProviderEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const identifier = normalizePluginOAuthProvider(item.identifier);
    if (!identifier || !providers.includes(identifier)) continue;
    if (entries.some((entry) => entry.identifier === identifier)) continue;
    const name = decodePluginEntryText(item.name);
    const logo = decodePluginEntryText(item.logo);
    entries.push({ identifier, ...(name ? { name } : {}), ...(logo ? { logo } : {}) });
  }
  return entries;
};

const normalizeConfigField = (value: unknown): PluginConfigField | null => {
  if (!isRecord(value)) return null;
  const name = decodePluginEntryText(value.name);
  if (!name) return null;
  const enumValues = Array.isArray(value.enum_values)
    ? value.enum_values.map(unescapePluginText).filter(Boolean)
    : [];
  return {
    name,
    type: decodePluginEntryText(value.type) || 'string',
    enumValues,
    description: decodePluginEntryText(value.description),
  };
};

const normalizeConfigFields = (value: unknown): PluginConfigField[] =>
  Array.isArray(value)
    ? (value.map((item) => normalizeConfigField(item)).filter(Boolean) as PluginConfigField[])
    : [];

const normalizeMetadata = (value: unknown): PluginMetadata | null => {
  if (!isRecord(value)) return null;
  const name = decodePluginEntryText(value.name);
  const version = decodePluginEntryText(value.version);
  const author = decodePluginEntryText(value.author);
  const githubRepository = decodePluginEntryText(value.github_repository);
  const logo = decodePluginEntryText(value.logo);
  const configFields = normalizeConfigFields(value.config_fields);

  if (!name && !version && !author && !githubRepository && !logo && configFields.length === 0) {
    return null;
  }

  return {
    name,
    version,
    author,
    githubRepository,
    logo,
    configFields,
  };
};

const normalizeMenu = (value: unknown): PluginMenu | null => {
  if (!isRecord(value)) return null;
  const path = decodePluginEntryText(value.path);
  const menu = decodePluginEntryText(value.menu);
  if (!path && !menu) return null;
  return {
    path,
    menu,
    description: decodePluginEntryText(value.description),
  };
};

const normalizeMenus = (value: unknown): PluginMenu[] =>
  Array.isArray(value)
    ? (value.map((item) => normalizeMenu(item)).filter(Boolean) as PluginMenu[])
    : [];

const normalizePluginEntry = (value: unknown): PluginListEntry | null => {
  if (!isRecord(value)) return null;
  const id = decodePluginEntryText(value.id);
  if (!id) return null;

  const metadata = normalizeMetadata(value.metadata);
  const configFields = normalizeConfigFields(value.config_fields);
  const supportsOAuth = asBoolean(value.supports_oauth);
  const oauthProvider = normalizePluginOAuthProvider(value.oauth_provider);
  // 旧后端只发单数 `oauth_provider`，单数字段原样保留，既有消费方行为不变。
  const oauthProviders = normalizePluginOAuthProviders(value.oauth_providers);
  const oauthProviderEntries = normalizePluginOAuthProviderEntries(
    value.oauth_provider_entries,
    oauthProviders
  );
  const quotaProvider = decodePluginEntryText(value.quota_provider).toLowerCase();

  return {
    id,
    path: decodePluginEntryText(value.path),
    configured: asBoolean(value.configured),
    registered: asBoolean(value.registered),
    enabled: value.enabled !== false,
    effectiveEnabled: asBoolean(value.effective_enabled),
    supportsOAuth,
    oauthProvider,
    ...(oauthProviders.length > 0 ? { oauthProviders } : {}),
    ...(oauthProviderEntries.length > 0 ? { oauthProviderEntries } : {}),
    supportsQuota: asBoolean(value.supports_quota),
    ...(quotaProvider ? { quotaProvider } : {}),
    logo: decodePluginEntryText(value.logo) || (metadata?.logo ?? ''),
    configFields: configFields.length > 0 ? configFields : (metadata?.configFields ?? []),
    menus: normalizeMenus(value.menus),
    metadata,
  };
};

const normalizePluginList = (value: unknown): PluginListResponse => {
  const source = isRecord(value) ? value : {};
  const plugins = Array.isArray(source.plugins)
    ? (source.plugins
        .map((item) => normalizePluginEntry(item))
        .filter(Boolean) as PluginListEntry[])
    : [];

  return {
    pluginsEnabled: asBoolean(source.plugins_enabled),
    pluginsDir: decodePluginEntryText(source.plugins_dir) || 'plugins',
    plugins,
  };
};

const normalizePluginConfig = (value: unknown): PluginConfigObject =>
  isRecord(value) ? { ...value } : {};

const normalizeDeleteResult = (value: unknown): PluginDeleteResult => {
  const source = isRecord(value) ? value : {};
  return {
    status: decodePluginEntryText(source.status),
    id: decodePluginEntryText(source.id),
    path: decodePluginEntryText(source.path),
    fileDeleted: asBoolean(source.file_deleted),
    configuredRemoved: asBoolean(source.configured_removed),
    restartRequired: asBoolean(source.restart_required),
  };
};

/** 与后端 NormalizePluginLocales 一致：丢弃无法归一化或全空的 locale 块。 */
const normalizeStoreLocales = (value: unknown): Record<string, PluginStoreLocale> | undefined => {
  if (!isRecord(value)) return undefined;
  const locales: Record<string, PluginStoreLocale> = {};
  for (const [rawKey, rawLocale] of Object.entries(value)) {
    const key = decodePluginEntryText(rawKey);
    const locale = isRecord(rawLocale) ? rawLocale : {};
    const tags = Array.isArray(locale.tags)
      ? locale.tags.map((item) => decodePluginEntryText(item)).filter(Boolean)
      : [];
    const name = decodePluginEntryText(locale.name);
    const description = decodePluginEntryText(locale.description);
    const author = decodePluginEntryText(locale.author);
    const homepage = decodePluginEntryText(locale.homepage);
    const license = decodePluginEntryText(locale.license);
    const normalized: PluginStoreLocale = {
      ...(name ? { name } : {}),
      ...(description ? { description } : {}),
      ...(author ? { author } : {}),
      ...(homepage ? { homepage } : {}),
      ...(license ? { license } : {}),
      ...(tags.length > 0 ? { tags } : {}),
    };
    if (key && Object.keys(normalized).length > 0) locales[key] = normalized;
  }
  return Object.keys(locales).length > 0 ? locales : undefined;
};

const normalizeStoreEntry = (value: unknown): PluginStoreEntry | null => {
  if (!isRecord(value)) return null;
  const id = decodePluginEntryText(value.id);
  if (!id) return null;
  const sourceId = decodePluginEntryText(value.source_id);
  const storeId = decodePluginEntryText(value.store_id) || (sourceId ? `${sourceId}/${id}` : id);

  const tags = Array.isArray(value.tags)
    ? value.tags.map((item) => decodePluginEntryText(item)).filter(Boolean)
    : [];
  const locales = normalizeStoreLocales(value.locales);
  const platforms = Array.isArray(value.platforms)
    ? (value.platforms
        .map((item): PluginStorePlatform | null => {
          if (!isRecord(item)) return null;
          const goos = decodePluginEntryText(item.goos);
          const goarch = decodePluginEntryText(item.goarch);
          return goos || goarch ? { goos, goarch } : null;
        })
        .filter(Boolean) as PluginStorePlatform[])
    : [];

  return {
    storeId,
    sourceId,
    sourceName: decodePluginEntryText(value.source_name),
    sourceUrl: decodePluginEntryText(value.source_url),
    id,
    name: decodePluginEntryText(value.name),
    description: decodePluginEntryText(value.description),
    author: decodePluginEntryText(value.author),
    version: decodePluginEntryText(value.version),
    repository: decodePluginEntryText(value.repository),
    installType: decodePluginEntryText(value.install_type),
    authRequired: asBoolean(value.auth_required),
    authConfigured: asBoolean(value.auth_configured),
    platforms,
    logo: decodePluginEntryText(value.logo),
    homepage: decodePluginEntryText(value.homepage),
    license: decodePluginEntryText(value.license),
    tags,
    ...(locales ? { locales } : {}),
    installed: asBoolean(value.installed),
    installedVersion: decodePluginEntryText(value.installed_version),
    path: decodePluginEntryText(value.path),
    configured: asBoolean(value.configured),
    registered: asBoolean(value.registered),
    enabled: asBoolean(value.enabled),
    effectiveEnabled: asBoolean(value.effective_enabled),
    updateAvailable: asBoolean(value.update_available),
  };
};

const normalizeStoreSourceError = (value: unknown): PluginStoreSourceError | null => {
  if (!isRecord(value)) return null;
  const sourceId = decodePluginEntryText(value.source_id);
  const sourceUrl = decodePluginEntryText(value.source_url);
  const message = decodePluginEntryText(value.message);
  if (!sourceId && !sourceUrl && !message) return null;
  return {
    sourceId,
    sourceName: decodePluginEntryText(value.source_name),
    sourceUrl,
    message,
  };
};

const normalizeStoreList = (value: unknown): PluginStoreResponse => {
  const source = isRecord(value) ? value : {};
  const plugins = Array.isArray(source.plugins)
    ? (source.plugins
        .map((item) => normalizeStoreEntry(item))
        .filter(Boolean) as PluginStoreEntry[])
    : [];
  const sourceErrors = Array.isArray(source.source_errors)
    ? (source.source_errors
        .map((item) => normalizeStoreSourceError(item))
        .filter(Boolean) as PluginStoreSourceError[])
    : [];

  return {
    pluginsEnabled: asBoolean(source.plugins_enabled),
    pluginsDir: decodePluginEntryText(source.plugins_dir) || 'plugins',
    sourceErrors,
    plugins,
  };
};

const normalizeInstallResult = (value: unknown): PluginStoreInstallResult => {
  const source = isRecord(value) ? value : {};
  return {
    status: decodePluginEntryText(source.status),
    sourceId: decodePluginEntryText(source.source_id),
    sourceName: decodePluginEntryText(source.source_name),
    sourceUrl: decodePluginEntryText(source.source_url),
    id: decodePluginEntryText(source.id),
    version: decodePluginEntryText(source.version),
    installType: decodePluginEntryText(source.install_type),
    path: decodePluginEntryText(source.path),
    pluginsEnabled: asBoolean(source.plugins_enabled),
    restartRequired: asBoolean(source.restart_required),
  };
};

const PLUGIN_INSTALL_TIMEOUT_MS = 300_000;

export interface PluginStoreInstallOptions {
  sourceId?: string;
  version?: string;
}

export const pluginsApi = {
  async list(): Promise<PluginListResponse> {
    const data = await apiClient.get('/plugins');
    return normalizePluginList(data);
  },

  updateEnabled: (id: string, enabled: boolean) =>
    apiClient.put(`/config/plugins/configs/${encodeURIComponent(id)}/enabled`, enabled),

  async deletePlugin(id: string): Promise<PluginDeleteResult> {
    const data = await apiClient.delete(`/plugins/${encodeURIComponent(id)}`);
    return normalizeDeleteResult(data);
  },

  async getConfig(id: string): Promise<PluginConfigObject> {
    const data = await getConfigValue(`/config/plugins/configs/${encodeURIComponent(id)}`, {});
    return normalizePluginConfig(data);
  },

  async patchConfig(id: string, changes: PluginConfigObject) {
    // Form fields are complete values: clearing removes a field and editing an
    // object replaces that object. A v8 PATCH would instead retain nulls and
    // recursively merge objects, so merge touched fields into the latest object
    // and replace only this plugin instance (never the complete config tree).
    const assertConnection = guardConfigConnection();
    // A missing instance returns 404 without an ETag, so read it and the version
    // from the same root snapshot.
    const client = apiClient.captureConnection();
    const { data, headers } = await client.getRaw('/config');
    assertConnection();
    const etag: unknown = headers.etag;
    if (typeof etag !== 'string' || !etag.trim()) throw new Error('Missing config ETag');
    const section: unknown = isRecord(data) && isRecord(data.plugins) ? data.plugins.configs : null;
    const next = normalizePluginConfig(isRecord(section) ? section[id] : null);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    return client.put(`/config/plugins/configs/${encodeURIComponent(id)}`, next, {
      headers: { 'If-Match': etag },
    });
  },
};

export const pluginStoreApi = {
  async list(): Promise<PluginStoreResponse> {
    const data = await apiClient.get('/plugins/store');
    return normalizeStoreList(data);
  },

  async install(
    id: string,
    options: PluginStoreInstallOptions = {}
  ): Promise<PluginStoreInstallResult> {
    const path = `/plugins/store/${encodeURIComponent(id)}/install`;
    const params = new URLSearchParams();
    const sourceId = options.sourceId?.trim();
    const version = options.version?.trim();
    if (sourceId) params.set('source', sourceId);
    if (version) params.set('version', version);
    // URLSearchParams.size is missing before Chrome 113 and Safari 17.
    const query = params.toString();
    // The server downloads the plugin inside this request; aborting it aborts the install.
    const data = await apiClient.post(
      query ? `${path}?${query}` : path,
      version ? { version } : undefined,
      { timeout: PLUGIN_INSTALL_TIMEOUT_MS }
    );
    return normalizeInstallResult(data);
  },
};
