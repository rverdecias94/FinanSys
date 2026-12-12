// Bandeja de ventas del Mostrador que el SERVIDOR rechazó al sincronizar (stock insuficiente…).
// Solo cliente: persiste en localStorage (vía localCache → se limpia al cerrar sesión / cambiar de
// usuario, igual que el resto de cachés locales). Un fallo de RED nunca entra aquí: se reintenta solo.
import { useSyncExternalStore } from 'react'
import { readLocalCache, writeLocalCache } from '@/offline/localCache'

export const POS_FAILED_KEY = 'pos-failed-sales'
const MAX_FAILED = 100 // tope defensivo para no llenar la cuota de localStorage

const listeners = new Set()
let snapshot = null // referencia estable para useSyncExternalStore

function load() {
  const raw = readLocalCache(POS_FAILED_KEY)
  return Array.isArray(raw) ? raw : []
}

function emit(next) {
  snapshot = next
  writeLocalCache(POS_FAILED_KEY, next)
  listeners.forEach((l) => l())
}

export function getFailedPosSales() {
  if (snapshot === null) snapshot = load()
  return snapshot
}

/** Cuenta (y totales) legibles de las variables de una venta en cola. */
function ticketOf(vars) {
  const t = vars?.ticket || {}
  return {
    lines: Array.isArray(t.lines) ? t.lines : [],
    totals: Array.isArray(t.totals) ? t.totals : [],
  }
}

/**
 * Guarda una venta rechazada por el servidor. Idempotente por clientUuid (si ya estaba, se
 * actualiza el motivo). `vars` son las variables COMPLETAS de la mutación, para poder reintentar.
 */
export function addFailedPosSale(vars, reason) {
  const uuid = vars?.clientUuid
  if (!uuid) return null
  const { lines, totals } = ticketOf(vars)
  const entry = {
    clientUuid: uuid,
    reason: reason || 'El servidor rechazó la venta.',
    summary: vars.summary || '',
    lines,
    totals,
    failedAt: new Date().toISOString(),
    vars: { ...vars, offline: true },
  }
  const rest = getFailedPosSales().filter((f) => f.clientUuid !== uuid)
  emit([entry, ...rest].slice(0, MAX_FAILED))
  return entry
}

export function removeFailedPosSale(clientUuid) {
  const cur = getFailedPosSales()
  if (!cur.some((f) => f.clientUuid === clientUuid)) return
  emit(cur.filter((f) => f.clientUuid !== clientUuid))
}

/** Solo para tests / logout: relee de localStorage (simula una recarga de la app). */
export function reloadFailedPosSales() {
  snapshot = load()
  listeners.forEach((l) => l())
}

function subscribe(listener) {
  listeners.add(listener)
  const onStorage = (e) => {
    if (e.key === null || e.key?.endsWith(POS_FAILED_KEY)) reloadFailedPosSales()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useFailedPosSales() {
  return useSyncExternalStore(subscribe, getFailedPosSales, getFailedPosSales)
}
