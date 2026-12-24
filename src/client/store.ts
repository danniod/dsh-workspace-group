/** Lightweight external store (useSyncExternalStore) shared by all slot components. */
import { useSyncExternalStore } from 'react'
import type { GroupSpacesSnapshot } from '../contract'
import * as api from './api'
import { describeError } from './util'

export type DialogState =
  | { kind: 'none' }
  | { kind: 'create-group' }
  | { kind: 'import'; firstRun: boolean }
  | { kind: 'move-group'; groupId: string }
  | { kind: 'create-workspace'; groupId: string }
  | { kind: 'remove'; ids: string[] }
  | { kind: 'delete'; ids: string[] }

export type ToastTone = 'success' | 'error' | 'info'

export interface ToastItem {
  id: string
  tone: ToastTone
  text: string
}

export interface UiState {
  snapshot: GroupSpacesSnapshot | null
  loading: boolean
  error: string | null
  selected: Set<string>
  search: string
  showArchived: boolean
  panelOpen: boolean
  dialog: DialogState
  /** Non-null while an exclusive async mutation is running (its key). */
  pending: string | null
  toasts: ToastItem[]
}

let state: UiState = {
  snapshot: null,
  loading: false,
  error: null,
  selected: new Set<string>(),
  search: '',
  showArchived: false,
  panelOpen: false,
  dialog: { kind: 'none' },
  pending: null,
  toasts: [],
}

const listeners = new Set<() => void>()

export function getState(): UiState {
  return state
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

function shallowPatch(patch: Partial<UiState>): Partial<UiState> {
  const changed: Partial<UiState> = {}
  for (const key of Object.keys(patch) as Array<keyof UiState>) {
    if (!Object.is(state[key], patch[key])) {
      ;(changed as Record<string, unknown>)[key] = patch[key]
    }
  }
  return changed
}

export function setState(patch: Partial<UiState> | ((current: UiState) => Partial<UiState>)): void {
  const partial = typeof patch === 'function' ? patch(state) : patch
  const changed = shallowPatch(partial)
  if (Object.keys(changed).length === 0) return
  state = { ...state, ...changed }
  emit()
}

export function useUiState(): UiState {
  return useSyncExternalStore(subscribe, getState, getState)
}

/**
 * Narrow subscription to the group-space snapshot only: panel search, toasts
 * and other UiState churn keep the same snapshot reference and do not
 * re-render subscribers such as the sidebar workspace browser.
 */
export function useGroupSpacesSnapshot(): GroupSpacesSnapshot | null {
  return useSyncExternalStore(subscribe, () => state.snapshot, () => state.snapshot)
}

/* ------------------------------------------------------------------ */
/* Snapshot refresh                                                    */
/* ------------------------------------------------------------------ */

let refreshSeq = 0

/** Fetch the latest snapshot; the newest request wins, stale responses are dropped. */
export async function refresh(): Promise<void> {
  const seq = ++refreshSeq
  if (!state.loading) setState({ loading: true })
  try {
    const snapshot = await api.getSnapshot()
    if (seq !== refreshSeq) return
    setState({ snapshot, loading: false, error: null })
  } catch (error) {
    if (seq !== refreshSeq) return
    setState({ loading: false, error: describeError(error) })
  }
}

/* ------------------------------------------------------------------ */
/* Exclusive async tracking                                            */
/* ------------------------------------------------------------------ */

export type PendingResult<T> = { ran: true; value: T } | { ran: false }

/**
 * Run fn only when no other exclusive operation is pending. Buttons stay disabled
 * while pending is non-null so double-submits are blocked both by state and UI.
 */
export async function withPending<T>(key: string, fn: () => Promise<T>): Promise<PendingResult<T>> {
  if (state.pending !== null) return { ran: false }
  setState({ pending: key })
  try {
    return { ran: true, value: await fn() }
  } finally {
    if (state.pending === key) setState({ pending: null })
  }
}

/* ------------------------------------------------------------------ */
/* Panel / selection / dialog state                                    */
/* ------------------------------------------------------------------ */

export function openPanel(): void {
  if (state.panelOpen) {
    void refresh()
    return
  }
  setState({ panelOpen: true, dialog: { kind: 'none' } })
  void refresh()
}

export function closePanel(): void {
  setState({ panelOpen: false, dialog: { kind: 'none' }, selected: new Set<string>() })
}

export function setDialog(dialog: DialogState): void {
  setState({ dialog })
}

export function closeDialog(): void {
  if (state.dialog.kind === 'none') return
  setState({ dialog: { kind: 'none' } })
}

export function setSearch(search: string): void {
  setState({ search })
}

export function setShowArchived(showArchived: boolean): void {
  setState({ showArchived })
}

export function toggleSelected(id: string, checked: boolean): void {
  const next = new Set(state.selected)
  if (checked) next.add(id)
  else next.delete(id)
  setState({ selected: next })
}

export function selectMany(ids: string[], checked: boolean): void {
  const next = new Set(state.selected)
  for (const id of ids) {
    if (checked) next.add(id)
    else next.delete(id)
  }
  setState({ selected: next })
}

export function clearSelection(): void {
  if (state.selected.size === 0) return
  setState({ selected: new Set<string>() })
}

export function pruneSelection(visibleIds: string[]): void {
  if (state.selected.size === 0) return
  const visible = new Set(visibleIds)
  const next = new Set<string>()
  let changed = false
  for (const id of state.selected) {
    if (visible.has(id)) next.add(id)
    else changed = true
  }
  if (changed) setState({ selected: next })
}

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

let toastSeq = 0
const toastTimers = new Map<string, ReturnType<typeof setTimeout>>()

export function dismissToast(id: string): void {
  const timer = toastTimers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    toastTimers.delete(id)
  }
  if (!state.toasts.some((toast) => toast.id === id)) return
  setState({ toasts: state.toasts.filter((toast) => toast.id !== id) })
}

export function pushToast(tone: ToastTone, text: string): void {
  const id = 'wg-toast-' + String(++toastSeq)
  const next = [...state.toasts, { id, tone, text }]
  while (next.length > 4) {
    const dropped = next.shift()
    if (dropped !== undefined) {
      const timer = toastTimers.get(dropped.id)
      if (timer !== undefined) clearTimeout(timer)
      toastTimers.delete(dropped.id)
    }
  }
  setState({ toasts: next })
  const timer = setTimeout(() => dismissToast(id), tone === 'error' ? 6000 : 4000)
  toastTimers.set(id, timer)
}
