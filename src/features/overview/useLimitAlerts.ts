import { useEffect, useRef, useState } from 'react';
import { BRAND_LOGO } from '@/brand';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { optionalLocalStorage } from '@/services/storage/optionalLocalStorage';
import { isRecord } from '@/utils/helpers';
import { watchLimits, type AlertMemory, type LimitAlert, type WatchedAccount } from './alerts';

const MEMORY_KEY = 'overview.limitAlertMemory';
const VALID_MEMORY_VALUES = new Set<AlertMemory[string]>(['ok', 'low', 'empty', 'announced']);

/** Parse stored alert memory safely, rejecting malformed or non-object JSON values. */
export function parseAlertMemory(raw: string | null): AlertMemory {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const valid: AlertMemory = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && VALID_MEMORY_VALUES.has(value as AlertMemory[string])) {
        valid[key] = value as AlertMemory[string];
      }
    }
    return valid;
  } catch {
    return {};
  }
}

const readMemory = (): AlertMemory => parseAlertMemory(optionalLocalStorage.getItem(MEMORY_KEY));

const writeMemory = (memory: AlertMemory) => {
  optionalLocalStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
};

/** Browsers offer notifications on localhost and over HTTPS only. */
const isSupported = () =>
  typeof Notification !== 'undefined' && typeof window !== 'undefined' && window.isSecureContext;

const notify = ({ id }: LimitAlert, title: string) => {
  try {
    const notification = new Notification(title, { tag: id, icon: BRAND_LOGO });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // Chrome on Android has the class but refuses to construct it.
  }
};

/** Whether the user wants to be told, and the switch for it. */
export function useAlertSwitch() {
  const [wanted, setWanted] = useLocalStorage('overview.limitAlerts', false);
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    isSupported() ? Notification.permission : 'denied'
  );

  /** Resolves to the new state; "blocked" when the browser does not allow it. */
  const toggle = async (): Promise<'on' | 'off' | 'blocked'> => {
    if (!isSupported()) {
      setPermission('denied');
      setWanted(false);
      return 'blocked';
    }
    if (wanted && permission === 'granted') {
      setWanted(false);
      return 'off';
    }
    let answer: NotificationPermission;
    try {
      answer = await Notification.requestPermission();
    } catch {
      answer = 'denied';
    }
    setPermission(answer);
    setWanted(answer === 'granted');
    // What changed while it was off is old news.
    writeMemory({});
    return answer === 'granted' ? 'on' : 'blocked';
  };

  return { supported: isSupported(), enabled: wanted && permission === 'granted', toggle };
}

/** Announces changes while enabled. */
export function useLimitAlerts(
  accounts: WatchedAccount[],
  now: number,
  enabled: boolean,
  textOf: (alert: LimitAlert) => string
) {
  const textOfRef = useRef(textOf);
  useEffect(() => {
    textOfRef.current = textOf;
  }, [textOf]);

  useEffect(() => {
    if (!enabled) return;
    const before = readMemory();
    const { memory, alerts } = watchLimits(before, accounts, now);
    if (JSON.stringify(memory) !== JSON.stringify(before)) writeMemory(memory);
    alerts.forEach((alert) => notify(alert, textOfRef.current(alert)));
  }, [accounts, enabled, now]);
}
