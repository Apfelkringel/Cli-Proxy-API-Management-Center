const MODAL_LOCK_CLASS = 'modal-open';

let activeLockCount = 0;

const snapshot = {
  scrollY: 0,
  contentScrollTop: 0,
  contentEl: null as HTMLElement | null,
  routeKey: '',
  bodyPosition: '',
  bodyTop: '',
  bodyLeft: '',
  bodyRight: '',
  bodyWidth: '',
  bodyOverflow: '',
  htmlOverflow: '',
};

const currentRouteKey = (): string => {
  if (typeof window === 'undefined' || !window.location) return '';
  return `${window.location.pathname}${window.location.hash}`;
};

const resolveContentScrollContainer = (): HTMLElement | null => {
  if (typeof document === 'undefined') return null;
  const contentEl = document.querySelector('.content');
  return contentEl instanceof HTMLElement ? contentEl : null;
};

export function lockScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount === 0) {
    const body = document.body;
    const html = document.documentElement;
    const contentEl = resolveContentScrollContainer();

    snapshot.scrollY = window.scrollY || window.pageYOffset || html.scrollTop || 0;
    snapshot.contentEl = contentEl;
    snapshot.contentScrollTop = contentEl?.scrollTop ?? 0;
    snapshot.routeKey = currentRouteKey();
    snapshot.bodyPosition = body.style.position;
    snapshot.bodyTop = body.style.top;
    snapshot.bodyLeft = body.style.left;
    snapshot.bodyRight = body.style.right;
    snapshot.bodyWidth = body.style.width;
    snapshot.bodyOverflow = body.style.overflow;
    snapshot.htmlOverflow = html.style.overflow;

    body.classList.add(MODAL_LOCK_CLASS);
    html.classList.add(MODAL_LOCK_CLASS);

    body.style.position = 'fixed';
    body.style.top = `-${snapshot.scrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    html.style.overflow = 'hidden';
  }
  activeLockCount += 1;
}

export function unlockScroll(): void {
  if (typeof document === 'undefined') return;
  activeLockCount = Math.max(0, activeLockCount - 1);
  if (activeLockCount === 0) {
    const body = document.body;
    const html = document.documentElement;
    const scrollY = snapshot.scrollY;
    const contentScrollTop = snapshot.contentScrollTop;
    const contentEl = snapshot.contentEl;
    const sameRoute = !snapshot.routeKey || snapshot.routeKey === currentRouteKey();

    body.classList.remove(MODAL_LOCK_CLASS);
    html.classList.remove(MODAL_LOCK_CLASS);

    body.style.position = snapshot.bodyPosition;
    body.style.top = snapshot.bodyTop;
    body.style.left = snapshot.bodyLeft;
    body.style.right = snapshot.bodyRight;
    body.style.width = snapshot.bodyWidth;
    body.style.overflow = snapshot.bodyOverflow;
    html.style.overflow = snapshot.htmlOverflow;

    if (sameRoute) {
      if (contentEl && contentEl.isConnected) {
        contentEl.scrollTo({ top: contentScrollTop, left: 0, behavior: 'auto' });
      }
      window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' });
    }

    snapshot.scrollY = 0;
    snapshot.contentScrollTop = 0;
    snapshot.contentEl = null;
    snapshot.routeKey = '';
  }
}

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export const isElementTabbable = (element: HTMLElement): boolean => {
  if (element.hasAttribute('disabled') || element.tabIndex === -1) return false;
  if (element.closest('[hidden], [inert]')) return false;

  // Exclude descendants inside closed <details>, while keeping the direct <summary> tabbable.
  let ancestor = element.parentElement;
  while (ancestor) {
    if (ancestor.tagName === 'DETAILS' && !(ancestor as HTMLDetailsElement).open) {
      const summary = element.closest('summary');
      if (!summary || summary.parentElement !== ancestor) return false;
    }
    ancestor = ancestor.parentElement;
  }

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }

  return true;
};

export const getTabbableElements = (container: HTMLElement | null): HTMLElement[] => {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementTabbable
  );
};
