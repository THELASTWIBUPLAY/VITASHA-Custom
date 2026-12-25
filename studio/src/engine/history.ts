export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  lastCoalesceKey?: string;
  lastPushAt?: number;
}

const DEFAULT_MAX_HISTORY = 50;
const COALESCE_WINDOW_MS = 450;

export function createHistory<T>(initialPresent: T): HistoryState<T> {
  return {
    past: [],
    present: initialPresent,
    future: [],
  };
}

export function pushHistory<T>(
  state: HistoryState<T>,
  nextPresent: T,
  options: { coalesceKey?: string; now?: number; maxHistory?: number } = {}
): HistoryState<T> {
  if (Object.is(nextPresent, state.present)) {
    return state;
  }

  const now = options.now ?? Date.now();
  const maxHistory = options.maxHistory ?? DEFAULT_MAX_HISTORY;
  const canCoalesce =
    Boolean(options.coalesceKey) &&
    options.coalesceKey === state.lastCoalesceKey &&
    state.lastPushAt !== undefined &&
    now - state.lastPushAt <= COALESCE_WINDOW_MS &&
    state.past.length > 0;

  if (canCoalesce) {
    return {
      past: state.past,
      present: nextPresent,
      future: [],
      lastCoalesceKey: options.coalesceKey,
      lastPushAt: now,
    };
  }

  const nextPast = [...state.past, state.present];
  if (nextPast.length > maxHistory) {
    nextPast.splice(0, nextPast.length - maxHistory);
  }

  return {
    past: nextPast,
    present: nextPresent,
    future: [],
    lastCoalesceKey: options.coalesceKey,
    lastPushAt: now,
  };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1]!;
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const next = state.future[0]!;
  return {
    past: [...state.past, state.present],
    present: next,
    future: state.future.slice(1),
  };
}
