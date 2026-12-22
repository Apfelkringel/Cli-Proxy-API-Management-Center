import { useEffect, useState } from 'react';
import { BRAND_LOGO } from '@/brand';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import { watchLimits, type AlertMemory, type LimitAlert, type WatchedAccount } from './alerts';

const MEMORY_KEY = 'overview.limitAlertMemory';

const readMemory = (): AlertMemory => {
  try {
    return JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}') as AlertMemory;
  } catch {
    return {};
  }
};

const writeMemory = (memory: AlertMemory) => {
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Then an event may be announced again after a reload.
  }
};

/** Browsers offer notifications on localhost and over HTTPS only. */
const isSupported = () => typeof Notification !== 'undefined' && window.isSecureContext;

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
    if (wanted && permission === 'granted') {
      setWanted(false);
      return 'off';
    }
    const answer = await Notification.requestPermission();
    setPermission(answer);
    setWanted(answer === 'granted');
    // What changed while it was off is old news.
    writeMemory({});
    return answer === 'granted' ? 'on' : 'blocked';
  };

  return { supported: isSupported(), enabled: wanted && permission === 'granted', toggle };
}

/** Announces changes while enabled. The accounts are compared on every render. */
export function useLimitAlerts(
  accounts: WatchedAccount[],
  now: number,
  enabled: boolean,
  textOf: (alert: LimitAlert) => string
) {
  useEffect(() => {
    if (!enabled) return;
    const before = readMemory();
    const { memory, alerts } = watchLimits(before, accounts, now);
    if (JSON.stringify(memory) !== JSON.stringify(before)) writeMemory(memory);
    alerts.forEach((alert) => notify(alert, textOf(alert)));
  });
}
