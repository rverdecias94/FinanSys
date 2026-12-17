// F4 — Secciones como ETIQUETA de reporte (no son cajas: no tocan saldos).
// business_settings.sections = [{ key, name, active? }] · channel_sections = { tienda: key|null, mostrador: key|null }
// Categorías «mecánicas» de divisa (mismas que services/finanzas.js FX_CATEGORIES; aquí inline para mantener esto puro).
const FX_CATEGORIES = new Set(['Cambio de moneda', 'Diferencia de cambio', 'Mensajería (de paso)'])
const isFxCategory = (c) => FX_CATEGORIES.has(c)

export const MAX_SECTIONS = 12
export const SECTION_CHANNELS = [
  { key: 'tienda', label: 'Tienda web', hint: 'Pedidos aceptados' },
  { key: 'mostrador', label: 'Mostrador', hint: 'Ventas en caja' },
]
export const NO_SECTION = '__none__'
export const NO_SECTION_LABEL = 'Sin sección'

/** Lista segura desde lo guardado: solo {key,name,active} válidos, sin claves repetidas. */
export function normalizeSections(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const s of raw) {
    const key = typeof s?.key === 'string' ? s.key.trim() : ''
    const name = typeof s?.name === 'string' ? s.name.trim() : ''
    if (!key || !name || seen.has(key)) continue
    seen.add(key)
    out.push(s.active === false ? { key, name, active: false } : { key, name })
  }
  return out.slice(0, MAX_SECTIONS)
}

export const activeSections = (sections) => normalizeSections(sections).filter((s) => s.active !== false)

/** Slug estable: «Cafetería Norte» → «cafeteria-norte» (≤ 40). Con `taken` evita repetidos. */
export function slugifySection(name, taken = []) {
  const base = String(name || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 36) || 'seccion'
  const used = new Set(taken)
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}-${i}`)) i += 1
  return `${base}-${i}`
}

export function addSection(sections, name) {
  const list = normalizeSections(sections)
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40)
  if (!clean) return { error: 'Escribe el nombre de la sección.' }
  if (list.length >= MAX_SECTIONS) return { error: `Máximo ${MAX_SECTIONS} secciones.` }
  if (list.some((s) => s.name.toLowerCase() === clean.toLowerCase())) return { error: 'Ya existe una sección con ese nombre.' }
  return { sections: [...list, { key: slugifySection(clean, list.map((s) => s.key)), name: clean }] }
}

export function renameSection(sections, key, name) {
  const list = normalizeSections(sections)
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40)
  if (!clean) return { error: 'Escribe el nombre de la sección.' }
  if (list.some((s) => s.key !== key && s.name.toLowerCase() === clean.toLowerCase())) return { error: 'Ya existe una sección con ese nombre.' }
  return { sections: list.map((s) => (s.key === key ? { ...s, name: clean } : s)) }
}

/** Quitar: sin movimientos se elimina; con movimientos se desactiva (el historial conserva su nombre). */
export function removeSection(sections, key, hasMovements) {
  const list = normalizeSections(sections)
  return hasMovements
    ? list.map((s) => (s.key === key ? { ...s, active: false } : s))
    : list.filter((s) => s.key !== key)
}

export const reactivateSection = (sections, key) =>
  normalizeSections(sections).map((s) => (s.key === key ? { key: s.key, name: s.name } : s))

/** Canales → sección (solo claves de secciones activas; el resto = null). */
export function normalizeChannelSections(raw, sections) {
  const valid = new Set(activeSections(sections).map((s) => s.key))
  const out = {}
  for (const { key } of SECTION_CHANNELS) {
    const v = raw?.[key]
    out[key] = typeof v === 'string' && valid.has(v) ? v : null
  }
  return out
}

/** Opciones del selector de un movimiento: las activas + la que ya tenía (aunque esté desactivada). */
export function sectionOptions(sections, currentKey) {
  const list = normalizeSections(sections)
  const base = list.filter((s) => s.active !== false)
  if (currentKey && !base.some((s) => s.key === currentKey)) {
    base.push({ key: currentKey, name: sectionName(list, currentKey) })
  }
  return base
}

export function sectionName(sections, key) {
  if (!key) return NO_SECTION_LABEL
  return normalizeSections(sections).find((s) => s.key === key)?.name || key
}

// ── Última sección usada (sugerencia en el modal manual) ──────────────────────
const LAST_KEY = (scope) => `gestia:last-section:${scope || 'x'}`
export function rememberSection(scope, key) {
  try {
    if (key) localStorage.setItem(LAST_KEY(scope), key)
    else localStorage.removeItem(LAST_KEY(scope))
  } catch { /* sin almacenamiento */ }
}
export function suggestSection(sections, scope) {
  try {
    const k = localStorage.getItem(LAST_KEY(scope))
    return k && (sections || []).some((s) => s.key === k && s.active !== false) ? k : ''
  } catch { return '' }
}

// ── Desglose por sección (por moneda, nunca sumando monedas) ───────────────────
const isCounted = (t) =>
  t && (t.type === 'income' || t.type === 'expense')
  && t.status !== 'void'
  && t.details?.source !== 'mostrador_fx'
  && !isFxCategory(t.category)

/**
 * Filas de transacciones → [{ key, name, rows:[{currency, income, expense, net}] }] con las secciones
 * definidas (en su orden; también las desactivadas si tienen movimientos) y «Sin sección» al final.
 * Excluye anuladas y filas mostrador_fx. Redondea a 2 decimales una vez por total.
 */
export function aggregateBySection(transactions, sections) {
  const list = normalizeSections(sections)
  const acc = new Map() // key|'' → Map(currency → {income, expense})
  for (const t of transactions || []) {
    if (!isCounted(t)) continue
    const k = t.section_key || ''
    if (!acc.has(k)) acc.set(k, new Map())
    const byCur = acc.get(k)
    const cur = String(t.currency || '').toUpperCase() || '—'
    const cell = byCur.get(cur) || { income: 0, expense: 0 }
    cell[t.type] += Number(t.amount) || 0
    byCur.set(cur, cell)
  }
  const toRows = (byCur) => [...byCur.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, c]) => ({
      currency,
      income: Math.round(c.income * 100) / 100,
      expense: Math.round(c.expense * 100) / 100,
      net: Math.round((c.income - c.expense) * 100) / 100,
    }))
  const out = []
  const known = new Set(list.map((s) => s.key))
  for (const s of list) {
    if (s.active === false && !acc.has(s.key)) continue
    out.push({ key: s.key, name: s.name, inactive: s.active === false, rows: acc.has(s.key) ? toRows(acc.get(s.key)) : [] })
  }
  // Etiquetas huérfanas (sección borrada fuera de la app): se muestran con su clave.
  for (const [k, byCur] of acc) {
    if (k && !known.has(k)) out.push({ key: k, name: k, inactive: true, rows: toRows(byCur) })
  }
  if (acc.has('')) out.push({ key: '', name: NO_SECTION_LABEL, inactive: false, rows: toRows(acc.get('')) })
  return out
}

/** Filas planas para Excel/PDF: una por sección y moneda. */
export function sectionExportRows(groups) {
  const data = []
  for (const g of groups) {
    for (const r of g.rows) {
      data.push({ Sección: g.name, Moneda: r.currency, Ingresos: r.income, Gastos: r.expense, Neto: r.net })
    }
  }
  return data
}
