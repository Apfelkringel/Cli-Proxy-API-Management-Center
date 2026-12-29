import type { PluginListEntry, PluginMenu, PluginStoreEntry } from '@/types';
import { normalizeApiBase } from '@/utils/connection';
import { sanitizeHttpUrl } from '@/utils/safeUrl';

export const PLUGIN_RESOURCES_REFRESH_EVENT = 'plugin-resources-refresh';

export const notifyPluginResourcesChanged = () => {
  window.dispatchEvent(new Event(PLUGIN_RESOURCES_REFRESH_EVENT));
};

export interface PluginResourceEntry {
  pluginID: string;
  pluginTitle: string;
  pluginLogo: string;
  menuIndex: number;
  menu: PluginMenu;
  label: string;
  description: string;
  route: string;
}

export const getPluginTitle = (plugin: PluginListEntry) =>
  plugin.metadata?.name.trim() || plugin.id;

export const buildPluginResourceRoute = (pluginID: string, menuIndex: number) =>
  `/plugin-pages/${encodeURIComponent(pluginID)}/${menuIndex}`;

// Browsers read backslashes as slashes and drop tabs/newlines, so both can turn a
// seemingly relative path into a protocol-relative one.
const UNSAFE_URL_CHARS = /[\s\p{Cc}\\]/u;
const RASTER_DATA_IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;

/** A plugin page loaded into the iframe: http(s) or a path on the management server. */
export const resolvePluginPageURL = (value: string, apiBase: string): string => {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return sanitizeHttpUrl(trimmed);
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || UNSAFE_URL_CHARS.test(trimmed)) {
    return '';
  }
  return `${normalizeApiBase(apiBase)}${trimmed}`;
};

/** A plugin image: everything a page may be, plus inline raster data. */
export const resolvePluginAssetURL = (value: string, apiBase: string): string => {
  const trimmed = value.trim();
  return RASTER_DATA_IMAGE.test(trimmed) ? trimmed : resolvePluginPageURL(trimmed, apiBase);
};

// Registry entries usually carry an "owner/repo" slug rather than a full URL.
// The result is used as a link target, so it is always http(s) or empty.
export const buildRepositoryURL = (repository: string): string => {
  const trimmed = repository.trim();
  if (/^https?:\/\//i.test(trimmed)) return sanitizeHttpUrl(trimmed);
  // Any other scheme (javascript:, data:, ...) or a protocol-relative value is not a slug.
  if (!trimmed || trimmed.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return '';
  return `https://github.com/${trimmed.replace(/^\/+/, '').replace(/^github\.com\//i, '')}`;
};

const OFFICIAL_PLUGIN_REPO_OWNER = 'router-for-me';
export const DEFAULT_PLUGIN_STORE_SOURCE_ID = 'official';
const DEFAULT_PLUGIN_STORE_SOURCE_NAME = 'official';

// Normalize an "owner/repo" slug or repository URL to a bare "owner/repo".
export const getPluginRepositorySlug = (repository: string): string => {
  const trimmed = repository.trim();
  if (!trimmed) return '';
  const withoutHost = /^https?:\/\/[^/]+\/(.+)$/i.exec(trimmed)?.[1] ?? trimmed;
  const [owner = '', repo = ''] = withoutHost.replace(/^\/+/, '').split('/');
  if (!owner) return '';
  return repo ? `${owner}/${repo.replace(/\.git$/i, '')}` : owner;
};

// A repository is official only when it is exactly github.com/router-for-me/<repo>.
// Dot segments and backslashes are refused outright: URL parsing would rewrite them,
// and the installer may not rewrite them the same way.
export const isOfficialRepository = (repository: string): boolean => {
  if (/(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)|\\/i.test(repository.trim())) return false;
  const href = buildRepositoryURL(repository);
  if (!href) return false;
  const url = new URL(href);
  if (url.protocol !== 'https:' || url.host !== 'github.com') return false;
  if (url.username || url.password || url.search || url.hash) return false;
  const [owner, repo, ...rest] = url.pathname.replace(/^\/|\/$/g, '').split('/');
  return (
    rest.length === 0 &&
    owner.toLowerCase() === OFFICIAL_PLUGIN_REPO_OWNER &&
    /^[A-Za-z0-9._-]{1,100}$/.test(repo ?? '')
  );
};

// Both the backend-assigned source identity and repository must be official.
// A third-party registry can copy repository metadata, so repository alone is
// insufficient to bypass the third-party installation gate.
export const isOfficialPlugin = (entry: PluginStoreEntry): boolean =>
  entry.sourceId.trim().toLowerCase() === DEFAULT_PLUGIN_STORE_SOURCE_ID &&
  isOfficialRepository(entry.repository);

export const isDefaultPluginStoreSource = (
  entry: Pick<PluginStoreEntry, 'sourceId' | 'sourceName'>
): boolean =>
  entry.sourceId.trim().toLowerCase() === DEFAULT_PLUGIN_STORE_SOURCE_ID ||
  entry.sourceName.trim().toLowerCase() === DEFAULT_PLUGIN_STORE_SOURCE_NAME;

// The string a user must retype to confirm a risky install: the repo slug when
// available (most faithful to the source), otherwise the plugin id.
export const getPluginConfirmToken = (entry: PluginStoreEntry): string =>
  getPluginRepositorySlug(entry.repository) || entry.id;

export const collectPluginResourceEntries = (plugins: PluginListEntry[]): PluginResourceEntry[] =>
  plugins.flatMap((plugin) => {
    if (!plugin.effectiveEnabled) return [];

    const pluginTitle = getPluginTitle(plugin);
    const pluginLogo = plugin.logo || plugin.metadata?.logo || '';

    return plugin.menus
      .map((menu, menuIndex): PluginResourceEntry | null => {
        const path = menu.path.trim();
        if (!path) return null;

        const menuLabel = menu.menu.trim();
        return {
          pluginID: plugin.id,
          pluginTitle,
          pluginLogo,
          menuIndex,
          menu: { ...menu, path },
          label: menuLabel || pluginTitle,
          description: menu.description.trim() || pluginTitle,
          route: buildPluginResourceRoute(plugin.id, menuIndex),
        };
      })
      .filter((entry): entry is PluginResourceEntry => Boolean(entry));
  });
