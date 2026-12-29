import { apiClient, pluginsApi, pluginStoreApi } from '@/services/api';
import type {
  PluginListEntry,
  PluginListResponse,
  PluginStoreEntry,
  PluginStoreResponse,
} from '@/types';

const PLUGIN_STATE_TIMEOUT_MS = 15_000;
const PLUGIN_STATE_INTERVAL_MS = 500;

/** A mutation's hold on the server it started on and the page that started it. */
export interface PluginSession {
  signal?: AbortSignal;
  /** The panel now talks to another server (or session): drop every result. */
  connectionChanged: () => boolean;
}

export const capturePluginSession = (signal?: AbortSignal): PluginSession => {
  const revision = apiClient.getConnectionRevision();
  return { signal, connectionChanged: () => revision !== apiClient.getConnectionRevision() };
};

const assertPolling = ({ signal, connectionChanged }: PluginSession) => {
  if (signal?.aborted || connectionChanged()) {
    throw new DOMException('Plugin polling was cancelled.', 'AbortError');
  }
};

/** Resolves after `ms`, or immediately once the signal aborts. */
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });

export interface PluginStateWaitResult {
  response: PluginListResponse;
  plugin: PluginListEntry | null;
  timedOut: boolean;
}

export interface PluginStoreStateWaitResult {
  response: PluginStoreResponse;
  plugin: PluginStoreEntry | null;
  timedOut: boolean;
}

export async function waitForPluginState(
  id: string,
  predicate: (plugin: PluginListEntry, response: PluginListResponse) => boolean,
  session: PluginSession,
  timeoutMs = PLUGIN_STATE_TIMEOUT_MS,
  intervalMs = PLUGIN_STATE_INTERVAL_MS
): Promise<PluginStateWaitResult> {
  const deadline = Date.now() + timeoutMs;
  assertPolling(session);
  let latest = await pluginsApi.list();

  for (;;) {
    assertPolling(session);
    const plugin = latest.plugins.find((item) => item.id === id) ?? null;
    if (plugin && predicate(plugin, latest)) {
      return { response: latest, plugin, timedOut: false };
    }
    if (Date.now() >= deadline) {
      return { response: latest, plugin, timedOut: true };
    }
    await wait(Math.min(intervalMs, Math.max(0, deadline - Date.now())), session.signal);
    assertPolling(session);
    latest = await pluginsApi.list();
  }
}

export async function waitForPluginStoreState(
  id: string,
  sourceId: string,
  predicate: (plugin: PluginStoreEntry, response: PluginStoreResponse) => boolean,
  session: PluginSession,
  timeoutMs = PLUGIN_STATE_TIMEOUT_MS,
  intervalMs = PLUGIN_STATE_INTERVAL_MS
): Promise<PluginStoreStateWaitResult> {
  const deadline = Date.now() + timeoutMs;
  assertPolling(session);
  let latest = await pluginStoreApi.list();

  for (;;) {
    assertPolling(session);
    const plugin =
      latest.plugins.find((item) => item.id === id && (!sourceId || item.sourceId === sourceId)) ??
      null;
    if (plugin && predicate(plugin, latest)) {
      return { response: latest, plugin, timedOut: false };
    }
    if (Date.now() >= deadline) {
      return { response: latest, plugin, timedOut: true };
    }
    await wait(Math.min(intervalMs, Math.max(0, deadline - Date.now())), session.signal);
    assertPolling(session);
    latest = await pluginStoreApi.list();
  }
}
