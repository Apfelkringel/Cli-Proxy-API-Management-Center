import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type PropsWithChildren,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { prefersReducedMotion } from '@/hooks/motion';
import { IconX } from '../icons';
import { isTopOverlay, pushOverlay, removeOverlay } from '../dialogStack';
import { getTabbableElements, lockScroll, unlockScroll } from '../scrollLock';
import styles from './Sheet.module.scss';

export type SheetSize = 'md' | 'lg' | 'xl';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  size?: SheetSize;
  eyebrow?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  closeDisabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** Reset body scroll and initial focus when navigating within an open sheet. */
  viewKey?: string;
  /**
   * If provided, called before starting the close animation when the user
   * triggers a close (Escape, overlay click, or close button). Return false
   * (or a Promise that resolves to false) to keep the sheet open.
   */
  confirmClose?: () => boolean | Promise<boolean>;
}

const CLOSE_ANIMATION_DURATION = 280;
const BASE_SHEET_Z_INDEX = 2000;
const SIZE_CLASS: Record<SheetSize, string> = {
  md: styles.sizeMd,
  lg: styles.sizeLg,
  xl: styles.sizeXl,
};

export function Sheet({
  open,
  onClose,
  size = 'md',
  eyebrow,
  title,
  description,
  footer,
  closeDisabled = false,
  className,
  ariaLabel,
  viewKey,
  confirmClose,
  children,
}: PropsWithChildren<SheetProps>) {
  const { t } = useTranslation();
  const titleId = useId();
  const descId = useId();
  const overlayId = useId();
  const [isVisible, setIsVisible] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [stackDepth, setStackDepth] = useState(0);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  const confirmCloseRef = useRef(confirmClose);
  const confirmingRef = useRef(false);
  const prevOpenRef = useRef(open);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    confirmCloseRef.current = confirmClose;
  }, [confirmClose]);

  const restoreFocus = useCallback(() => {
    const previous = previouslyFocusedRef.current;
    previouslyFocusedRef.current = null;
    if (previous && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
  }, []);

  const getFocusableElements = useCallback(() => getTabbableElements(sheetRef.current), []);

  const startClose = useCallback((notifyParent: boolean) => {
    if (closeTimerRef.current !== null) return;
    const duration = prefersReducedMotion() ? 0 : CLOSE_ANIMATION_DURATION;
    if (duration === 0) {
      setIsVisible(false);
      setIsClosing(false);
      if (notifyParent) {
        onCloseRef.current();
      }
      return;
    }
    setIsClosing(true);
    closeTimerRef.current = window.setTimeout(() => {
      setIsVisible(false);
      setIsClosing(false);
      closeTimerRef.current = null;
      if (notifyParent) {
        onCloseRef.current();
      }
    }, duration);
  }, []);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    let cancelled = false;

    if (open && !wasOpen) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      queueMicrotask(() => {
        if (cancelled) return;
        setIsVisible(true);
        setIsClosing(false);
      });
    } else if (!open && wasOpen && isVisible) {
      queueMicrotask(() => {
        if (cancelled) return;
        startClose(false);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [open, isVisible, startClose]);

  const handleClose = useCallback(async () => {
    if (closeDisabled || isClosing || confirmingRef.current) return;
    const confirmFn = confirmCloseRef.current;
    if (confirmFn) {
      confirmingRef.current = true;
      try {
        const ok = await confirmFn();
        if (ok === false) return;
      } catch {
        return;
      } finally {
        confirmingRef.current = false;
      }
    }
    startClose(true);
  }, [closeDisabled, isClosing, startClose]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      restoreFocus();
    };
  }, [restoreFocus]);

  const activeOverlay = open && !isClosing;

  useEffect(() => {
    if (!activeOverlay) return;
    const depth = pushOverlay(overlayId);
    setStackDepth(depth);
    return () => removeOverlay(overlayId);
  }, [activeOverlay, overlayId]);

  const shouldLockScroll = open || isVisible;

  useEffect(() => {
    if (!shouldLockScroll) return;
    lockScroll();
    return () => unlockScroll();
  }, [shouldLockScroll]);

  useLayoutEffect(() => {
    if (open && !previouslyFocusedRef.current && document.activeElement instanceof HTMLElement) {
      previouslyFocusedRef.current = document.activeElement;
    }
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    const first = getFocusableElements()[0];
    (first ?? sheetRef.current)?.focus({ preventScroll: true });
  }, [getFocusableElements, open, viewKey]);

  useEffect(() => {
    if (open || isVisible) return;
    restoreFocus();
  }, [isVisible, open, restoreFocus]);

  useEffect(() => {
    if (!activeOverlay) return;
    const handleKey = (event: KeyboardEvent) => {
      if (!isTopOverlay(overlayId)) return;

      if (event.key === 'Escape') {
        if (event.defaultPrevented || closeDisabled) return;
        event.preventDefault();
        void handleClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = getFocusableElements();
      if (focusables.length === 0) {
        event.preventDefault();
        sheetRef.current?.focus();
        return;
      }
      const firstEl = focusables[0];
      const lastEl = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const insideSheet = active !== null && sheetRef.current?.contains(active);
      if (!insideSheet) {
        event.preventDefault();
        (event.shiftKey ? lastEl : firstEl).focus();
        return;
      }
      if (event.shiftKey) {
        if (active === firstEl || active === sheetRef.current) {
          event.preventDefault();
          lastEl.focus();
        }
        return;
      }
      if (active === lastEl) {
        event.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [activeOverlay, closeDisabled, getFocusableElements, handleClose, overlayId]);

  if (!open && !isVisible) return null;

  const stateClass = isClosing ? styles.exiting : styles.entering;
  const overlayCls = `${styles.overlay} ${stateClass}`.trim();
  const contentCls = [styles.content, SIZE_CLASS[size], stateClass, className]
    .filter(Boolean)
    .join(' ');

  const content = (
    <div
      className={overlayCls}
      style={{ zIndex: BASE_SHEET_Z_INDEX + stackDepth * 2 }}
      inert={isClosing || undefined}
      role="presentation"
      onMouseDown={(e) => {
        if (closeDisabled || isClosing) return;
        if (e.target === e.currentTarget) void handleClose();
      }}
    >
      <div
        ref={sheetRef}
        className={contentCls}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        aria-label={!title && ariaLabel ? ariaLabel : undefined}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={styles.closeBtn}
          onClick={closeDisabled ? undefined : () => void handleClose()}
          disabled={closeDisabled}
          aria-label={t('common.close')}
        >
          <IconX size={16} />
        </button>
        {(eyebrow || title || description) && (
          <div className={styles.header}>
            {eyebrow ? <div className={styles.eyebrow}>{eyebrow}</div> : null}
            {title ? (
              <h2 id={titleId} className={styles.title}>
                {title}
              </h2>
            ) : null}
            {description ? (
              <p id={descId} className={styles.description}>
                {description}
              </p>
            ) : null}
          </div>
        )}
        <div ref={bodyRef} className={styles.body}>
          {children}
        </div>
        {footer ? <div className={styles.footer}>{footer}</div> : null}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return content;
  return createPortal(content, document.body);
}
