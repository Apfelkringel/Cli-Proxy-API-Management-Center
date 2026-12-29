import type { OAuthModelAliasEntry } from '@/types';
import type { AliasNode, AuthFileModelItem, ProviderNode, SourceNode } from './ModelMappingDiagramTypes';

const VIEWPORT_MARGIN_PX = 8;

export function buildModelMappingDiagramData(
  modelAlias: Record<string, OAuthModelAliasEntry[]>,
  allProviderModels: Record<string, AuthFileModelItem[]> = {},
  extraAliases: readonly string[] = []
): { aliasNodes: AliasNode[]; providerNodes: ProviderNode[] } {
  const sourceMap = new Map<
    string,
    { provider: string; name: string; aliases: Map<string, { alias: string; fork: boolean }> }
  >();
  // Group aliases case-insensitively while keeping the first seen spelling for display.
  const aliasDisplayByKey = new Map<string, string>();

  const registerAlias = (rawAlias: string): { key: string; display: string } | null => {
    const trimmed = rawAlias.trim();
    if (!trimmed) return null;
    const key = trimmed.toLowerCase();
    const existing = aliasDisplayByKey.get(key);
    if (existing) return { key, display: existing };
    aliasDisplayByKey.set(key, trimmed);
    return { key, display: trimmed };
  };

  Object.entries(modelAlias).forEach(([provider, mappings]) => {
    (mappings ?? []).forEach((m) => {
      const name = (m?.name || '').trim();
      const resolved = registerAlias(m?.alias || '');
      if (!name || !resolved) return;

      const pk = `${provider.toLowerCase()}::${name.toLowerCase()}`;
      if (!sourceMap.has(pk)) {
        sourceMap.set(pk, { provider, name, aliases: new Map() });
      }
      sourceMap.get(pk)!.aliases.set(resolved.key, {
        alias: resolved.display,
        fork: m?.fork === true,
      });
    });
  });

  Object.entries(allProviderModels).forEach(([provider, models]) => {
    (models ?? []).forEach((m) => {
      const name = (m.id || '').trim();
      if (!name) return;
      const pk = `${provider.toLowerCase()}::${name.toLowerCase()}`;
      if (sourceMap.has(pk)) return;
      sourceMap.set(pk, { provider, name, aliases: new Map() });
    });
  });

  const sources: SourceNode[] = Array.from(sourceMap.entries())
    .map(([id, v]) => ({
      id,
      provider: v.provider,
      name: v.name,
      aliases: Array.from(v.aliases.values()),
    }))
    .sort((a, b) => {
      if (a.provider !== b.provider) return a.provider.localeCompare(b.provider);
      return a.name.localeCompare(b.name);
    });

  extraAliases.forEach((alias) => {
    registerAlias(alias);
  });

  const aliasNodes: AliasNode[] = Array.from(aliasDisplayByKey.entries())
    .map(([aliasKey, alias]) => ({
      id: aliasKey,
      alias,
      sources: sources.filter((s) =>
        s.aliases.some((entry) => entry.alias.toLowerCase() === aliasKey)
      ),
    }))
    .sort((a, b) => {
      if (b.sources.length !== a.sources.length) return b.sources.length - a.sources.length;
      return a.alias.localeCompare(b.alias);
    });

  const providerMap = new Map<string, SourceNode[]>();
  sources.forEach((s) => {
    if (!providerMap.has(s.provider)) providerMap.set(s.provider, []);
    providerMap.get(s.provider)!.push(s);
  });
  const providerNodes: ProviderNode[] = Array.from(providerMap.entries())
    .map(([provider, providerSources]) => ({ provider, sources: providerSources }))
    .sort((a, b) => a.provider.localeCompare(b.provider));

  return { aliasNodes, providerNodes };
}

export function clampContextMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = VIEWPORT_MARGIN_PX
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewportWidth - menuWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - menuHeight - margin);
  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}
