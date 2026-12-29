import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction, UIEvent } from 'react';
import type { LogState } from '../model/logTypes';

const INITIAL_DISPLAY_LINES = 100;
const LOAD_MORE_LINES = 200;
const LOAD_MORE_THRESHOLD_PX = 72;

type LogAnchor = { id: number; offset: number };
type LogRow = LogAnchor & { bottom: number };

/**
 * Binary search for the first visible row whose bottom lies strictly below `containerTop`.
 * Assumes rows are ordered monotonically from top to bottom (O(log N) layout reads).
 */
export const findFirstVisibleRowIndex = (
  containerTop: number,
  rowCount: number,
  getRowBottom: (index: number) => number
): number => {
  if (rowCount <= 0) return -1;
  let low = 0;
  let high = rowCount - 1;
  let answer = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (getRowBottom(mid) > containerTop) {
      answer = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return answer;
};

/** Binary search for a row index by strictly ascending stream ID in O(log N). */
export const findRowIndexById = (
  rowCount: number,
  targetId: number,
  getRowId: (index: number) => number | null
): number => {
  if (rowCount <= 0) return -1;
  let low = 0;
  let high = rowCount - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const id = getRowId(mid);
    if (id === null) return -1;
    if (id === targetId) return mid;
    if (id < targetId) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
};

/** Count rows with ascending stream ID > lastSeenId in O(log N). */
export const countPendingRowsById = (
  rowCount: number,
  lastSeenId: number | null,
  getRowId: (index: number) => number | null
): number => {
  if (lastSeenId === null || rowCount <= 0) return 0;
  const lastId = getRowId(rowCount - 1);
  if (lastId === null || lastId <= lastSeenId) return 0;
  let low = 0;
  let high = rowCount - 1;
  let firstNew = rowCount;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const id = getRowId(mid);
    if (id === null) return 0;
    if (id > lastSeenId) {
      firstNew = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return rowCount - firstNew;
};

// IDs belong to the original stream, not to positions in a filtered buffer.
export const findVisibleLogAnchor = (rows: readonly LogRow[]): LogAnchor | null => {
  const index = findFirstVisibleRowIndex(0, rows.length, (i) => rows[i].bottom);
  return index >= 0 ? { id: rows[index].id, offset: rows[index].offset } : null;
};

export const getLogAnchorAdjustment = (
  anchor: LogAnchor,
  rows: readonly LogRow[]
): number | null => {
  const row = rows.find((entry) => entry.id === anchor.id);
  return row ? row.offset - anchor.offset : null;
};

export const countPendingLogLines = (ids: readonly number[], lastSeenId: number | null) =>
  lastSeenId === null ? 0 : ids.filter((id) => id > lastSeenId).length;

const parseRowId = (element: Element | undefined): number | null => {
  if (!(element instanceof HTMLElement)) return null;
  const value = element.dataset.logId;
  if (!value?.trim()) return null;
  const id = Number(value);
  return Number.isFinite(id) ? id : null;
};

/** Resolve the direct parent element holding `[data-log-id]` rows in O(1). */
const getRowContainer = (node: HTMLDivElement): Element | null => {
  const last = node.lastElementChild;
  if (!last) return null;
  if (last.hasAttribute('data-log-id')) return node;
  if (last.firstElementChild?.hasAttribute('data-log-id')) return last;
  return null;
};

const readNewestLogId = (node: HTMLDivElement): number | null => {
  const container = getRowContainer(node);
  if (!container || container.children.length === 0) return null;
  return parseRowId(container.children[container.children.length - 1]);
};

const readVisibleAnchor = (node: HTMLDivElement): LogAnchor | null => {
  const container = getRowContainer(node);
  if (!container) return null;
  const rows = container.children;
  const rowCount = rows.length;
  if (rowCount === 0) return null;

  const containerTop = node.getBoundingClientRect().top + node.clientTop;
  const firstVisible = findFirstVisibleRowIndex(containerTop, rowCount, (index) =>
    rows[index].getBoundingClientRect().bottom
  );
  if (firstVisible < 0) return null;

  const row = rows[firstVisible];
  const id = parseRowId(row);
  if (id === null) return null;
  return { id, offset: row.getBoundingClientRect().top - containerTop };
};

const readAnchorAdjustment = (node: HTMLDivElement, anchor: LogAnchor): number | null => {
  const container = getRowContainer(node);
  if (!container) return null;
  const rows = container.children;
  const index = findRowIndexById(rows.length, anchor.id, (i) => parseRowId(rows[i]));
  if (index < 0) return null;
  const containerTop = node.getBoundingClientRect().top + node.clientTop;
  const offset = rows[index].getBoundingClientRect().top - containerTop;
  return offset - anchor.offset;
};

const readPendingCount = (node: HTMLDivElement, lastSeenId: number | null): number => {
  const container = getRowContainer(node);
  if (!container) return 0;
  const rows = container.children;
  return countPendingRowsById(rows.length, lastSeenId, (i) => parseRowId(rows[i]));
};

export const isNearBottom = (node: HTMLDivElement | null) => {
  if (!node) return true;
  return node.scrollHeight - node.scrollTop - node.clientHeight <= 24;
};

interface UseLogScrollerOptions {
  logState: LogState;
  setLogState: Dispatch<SetStateAction<LogState>>;
  bufferStart?: number;
  active?: boolean;
  loading: boolean;
  isSearching: boolean;
  filteredLineCount: number;
  hasStructuredFilters: boolean;
  showRawLogs: boolean;
  wrapLogs?: boolean;
}

interface UseLogScrollerReturn {
  logViewerRef: RefObject<HTMLDivElement | null>;
  canLoadMore: boolean;
  handleLogScroll: (e: UIEvent<HTMLDivElement>) => void;
  scrollToBottom: () => void;
  requestScrollToBottom: () => void;
  isFollowing: boolean;
  resumeFollowing: () => void;
  pendingLines: number;
  historyEvicted: boolean;
}

export function useLogScroller(options: UseLogScrollerOptions): UseLogScrollerReturn {
  const {
    logState,
    setLogState,
    bufferStart = 0,
    active = true,
    loading,
    isSearching,
    filteredLineCount,
    hasStructuredFilters,
    showRawLogs,
    wrapLogs = false,
  } = options;

  const logViewerRef = useRef<HTMLDivElement | null>(null);
  const [isFollowing, setIsFollowing] = useState(true);
  const [pendingLines, setPendingLines] = useState(0);
  const [historyEvicted, setHistoryEvicted] = useState(false);
  const followingRef = useRef(true);
  const anchorRef = useRef<LogAnchor | null>(null);
  const lastScrollTopRef = useRef(0);
  const newestIdRef = useRef<number | null>(null);
  const previousBufferStartRef = useRef(bufferStart);
  const pendingScrollToBottomRef = useRef(false);
  const pendingPrependScrollRef = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
  const canLoadMore = logState.visibleFrom > 0;

  const resumeFollowing = useCallback(() => {
    followingRef.current = true;
    setIsFollowing(true);
    setPendingLines(0);
    setHistoryEvicted(false);
    anchorRef.current = null;
    pendingPrependScrollRef.current = null;
    pendingScrollToBottomRef.current = true;
    setLogState((prev) => {
      const visibleFrom = Math.max(prev.buffer.length - INITIAL_DISPLAY_LINES, 0);
      return prev.visibleFrom === visibleFrom ? prev : { ...prev, visibleFrom };
    });
    const node = logViewerRef.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
      lastScrollTopRef.current = node.scrollTop;
    }
  }, [setLogState]);

  // A data arrival may finish in a closure from an older render. Only request
  // scrolling here; resizing the window belongs to the explicit resume action.
  const requestScrollToBottom = useCallback(() => {
    followingRef.current = true;
    setIsFollowing(true);
    setPendingLines(0);
    pendingScrollToBottomRef.current = true;
    anchorRef.current = null;
  }, []);

  const prependVisibleLines = useCallback(() => {
    const node = logViewerRef.current;
    if (!node || pendingPrependScrollRef.current || !canLoadMore) return;
    anchorRef.current = readVisibleAnchor(node);
    // Retain the height fallback for existing callers without data-log-id rows.
    pendingPrependScrollRef.current = {
      scrollHeight: node.scrollHeight,
      scrollTop: node.scrollTop,
    };
    setLogState((prev) => ({
      ...prev,
      visibleFrom: Math.max(prev.visibleFrom - LOAD_MORE_LINES, 0),
    }));
  }, [canLoadMore, setLogState]);

  const handleLogScroll = useCallback(
    (e: UIEvent<HTMLDivElement>) => {
      const node = e.currentTarget;
      const movedUp = node.scrollTop < lastScrollTopRef.current;
      if (movedUp && followingRef.current) {
        pendingScrollToBottomRef.current = false;
        followingRef.current = false;
        setIsFollowing(false);
        newestIdRef.current = readNewestLogId(node);
      }
      // Reaching the bottom while browsing does not discard the expanded history;
      // the explicit resume action is what restores the 100-line live window.
      lastScrollTopRef.current = node.scrollTop;
      anchorRef.current = readVisibleAnchor(node);
      if (!followingRef.current && node.scrollTop <= LOAD_MORE_THRESHOLD_PX) {
        prependVisibleLines();
      }
    },
    [prependVisibleLines]
  );

  useLayoutEffect(() => {
    const node = logViewerRef.current;
    const reset = bufferStart < previousBufferStartRef.current || logState.buffer.length === 0;
    previousBufferStartRef.current = bufferStart;
    if (reset) {
      anchorRef.current = null;
      newestIdRef.current = null;
      pendingPrependScrollRef.current = null;
      followingRef.current = true;
      setIsFollowing(true);
      setPendingLines(0);
      setHistoryEvicted(false);
    }
    if (!active || !node) return;
    const newestId = readNewestLogId(node);
    const prepend = pendingPrependScrollRef.current;
    if (followingRef.current || pendingScrollToBottomRef.current) {
      if (!loading) {
        node.scrollTop = node.scrollHeight;
        pendingScrollToBottomRef.current = false;
      }
      newestIdRef.current = newestId;
    } else {
      const anchor = anchorRef.current;
      if (anchor) {
        const adjustment = readAnchorAdjustment(node, anchor);
        if (adjustment !== null) {
          node.scrollTop += adjustment;
        } else {
          setHistoryEvicted(true);
        }
      } else if (prepend) {
        node.scrollTop = prepend.scrollTop + node.scrollHeight - prepend.scrollHeight;
      }
      const added = readPendingCount(node, newestIdRef.current);
      if (added > 0) setPendingLines((count) => count + added);
      if (newestId !== null) {
        newestIdRef.current = Math.max(newestIdRef.current ?? newestId, newestId);
      }
    }
    pendingPrependScrollRef.current = null;
    lastScrollTopRef.current = node.scrollTop;
    anchorRef.current = readVisibleAnchor(node);
  }, [
    active,
    bufferStart,
    loading,
    logState.buffer,
    logState.visibleFrom,
    showRawLogs,
    wrapLogs,
    isFollowing,
  ]);

  const tryAutoLoadMoreUntilScrollable = useCallback(() => {
    const node = logViewerRef.current;
    if (!active || !node || loading || !canLoadMore || pendingPrependScrollRef.current) return;
    if (node.scrollHeight > node.clientHeight + 1) return;
    prependVisibleLines();
  }, [active, canLoadMore, loading, prependVisibleLines]);

  useEffect(() => {
    if (!active || loading) return;
    const raf = window.requestAnimationFrame(tryAutoLoadMoreUntilScrollable);
    return () => window.cancelAnimationFrame(raf);
  }, [
    active,
    filteredLineCount,
    hasStructuredFilters,
    isSearching,
    loading,
    logState.visibleFrom,
    showRawLogs,
    tryAutoLoadMoreUntilScrollable,
  ]);

  useEffect(() => {
    let raf: number | null = null;
    const onResize = () => {
      if (raf !== null) window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(() => {
        raf = null;
        tryAutoLoadMoreUntilScrollable();
      });
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      if (raf !== null) window.cancelAnimationFrame(raf);
    };
  }, [tryAutoLoadMoreUntilScrollable]);

  return {
    logViewerRef,
    canLoadMore,
    handleLogScroll,
    scrollToBottom: resumeFollowing,
    requestScrollToBottom,
    isFollowing,
    resumeFollowing,
    pendingLines,
    historyEvicted,
  };
}
