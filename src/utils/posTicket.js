// Lógica pura del ticket del mostrador (Fase 2). Sin Supabase ni React:
// el estado del ticket es `{ [productId]: cantidad }` (molde del carrito de la tienda).

import { isMeasureUnit, stockUnitShort } from '@/utils/stockUnit'

// Productos a granel (kg, lb, litro): se venden por peso/volumen con hasta 3 decimales.
export const isMeasureProduct = (product) => isMeasureUnit(product?.stock_unit)

// Cantidad de una línea ajustada a su unidad: decimales (3) en medidas, entero en el resto.
function normalizeQty(product, qty) {
  const n = Number(qty) || 0
  return isMeasureProduct(product) ? Math.round(n * 1000) / 1000 : Math.floor(n)
}

// Cantidad máxima vendible de un producto = su stock disponible (≥ 0): entero, o con
// 3 decimales (hacia abajo) si se cuenta en kg, lb o litro.
export function maxQty(product) {
  const stock = Number(product?.stock)
  if (!Number.isFinite(stock) || stock <= 0) return 0
  return isMeasureProduct(product) ? Math.floor(stock * 1000 + 1e-9) / 1000 : Math.floor(stock)
}

// Cantidad para mostrar: «3» o, en medidas, «2.5 kg» (hasta 3 decimales, sin ceros de más).
export function formatQty(quantity, product) {
  const n = Number(quantity) || 0
  if (!isMeasureProduct(product)) return String(n)
  return `${Number(n.toFixed(3))} ${stockUnitShort(product.stock_unit)}`
}

// Cantidad de una línea del ticket/comprobante (lleva su `stock_unit`).
export const formatLineQty = (line) => formatQty(line?.quantity, line)

// «Artículos» del ticket: unidades sueltas suman su cantidad; una línea a granel cuenta 1.
export function ticketItemCount(lines) {
  return lines.reduce((n, l) => n + (isMeasureProduct(l) ? 1 : l.quantity), 0)
}

// Fija la cantidad de un producto en el ticket, acotada a [0, stock]. 0 = quitar la línea.
export function setLineQty(cart, product, qty) {
  const next = { ...cart }
  const clamped = Math.min(maxQty(product), Math.max(0, normalizeQty(product, qty)))
  if (clamped <= 0) delete next[product.id]
  else next[product.id] = clamped
  return next
}

// Líneas del ticket (producto + cantidad + importe) en el orden en que se añadieron.
// Los productos que ya no existen o se agotaron se descartan.
export function buildLines(cart, products) {
  const byId = new Map(products.map((p) => [String(p.id), p]))
  return Object.entries(cart)
    .map(([id, quantity]) => {
      const product = byId.get(String(id))
      if (!product) return null
      const qty = Math.min(quantity, maxQty(product))
      if (qty <= 0) return null
      const unitPrice = Number(product.unit_price) || 0
      return {
        product,
        productId: product.id,
        name: product.name,
        currency: product.currency || 'USD',
        stock_unit: product.stock_unit,
        unit_price: unitPrice,
        quantity: qty,
        amount: unitPrice * qty,
      }
    })
    .filter(Boolean)
}

// Subtotales por moneda (nunca se mezclan CUP/USD): [{ currency, amount }].
export function totalsByCurrency(lines) {
  const by = {}
  for (const l of lines) by[l.currency] = (by[l.currency] || 0) + l.amount
  // Como el servidor: suma cantidad × precio por moneda y redondea el total una vez (2 decimales).
  return Object.entries(by).map(([currency, amount]) => ({
    currency, amount: Math.round((amount + Number.EPSILON) * 100) / 100,
  }))
}

const norm = (v) => String(v ?? '').trim().toLowerCase()

// Resuelve el texto de un lector de código de barras a UN producto, o null.
// Prioridad: barcode/sku exactos → nombre exacto → único producto cuyo nombre lo contiene.
export function findProductByCode(products, code) {
  const term = norm(code)
  if (!term) return null
  const byCode = products.filter((p) => norm(p.barcode) === term || norm(p.sku) === term)
  if (byCode.length === 1) return byCode[0]
  if (byCode.length > 1) return null
  const byName = products.filter((p) => norm(p.name) === term)
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) return null
  const partial = products.filter((p) => norm(p.name).includes(term))
  return partial.length === 1 ? partial[0] : null
}

// Caja por defecto de una moneda: la configurada para la tienda (si sigue activa y es de esa
// moneda) → «Efectivo {moneda}» → null (el posteo de la Fase 3 resolverá la automática).
export function defaultAccountId(currency, accounts, incomeAccounts) {
  const inCurrency = accounts.filter((a) => a.currency_code === currency)
  const configured = incomeAccounts?.[currency]
  if (configured != null && configured !== '') {
    const hit = inCurrency.find((a) => String(a.id) === String(configured))
    if (hit) return hit.id
  }
  const cash = inCurrency.find((a) => norm(a.name) === `efectivo ${norm(currency)}`)
  return cash ? cash.id : null
}

/* ── Cobro (Fase 3) ───────────────────────────────────────────────────── */

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100

// Texto de un importe tecleado («1 200,50», «20.5») → número ≥ 0, o null si está vacío/inválido.
export function parseAmount(text) {
  const raw = String(text ?? '').trim().replace(/\s/g, '')
  if (!raw) return null
  const normalized = raw.includes(',') && !raw.includes('.') ? raw.replace(',', '.') : raw.replace(/,/g, '')
  const n = Number(normalized)
  return Number.isFinite(n) && n >= 0 ? n : null
}

// Cambio (vuelto) de una moneda. Importe vacío = pago exacto.
// → { received, change, short, valid }
export function changeFor(total, receivedText) {
  const amount = round2(total)
  const typed = parseAmount(receivedText)
  if (String(receivedText ?? '').trim() !== '' && typed === null) {
    return { received: null, change: 0, short: 0, valid: false }
  }
  const received = typed === null ? amount : round2(typed)
  const short = Math.max(0, round2(amount - received))
  return { received, change: Math.max(0, round2(received - amount)), short, valid: short === 0 }
}

// Argumentos de la RPC register_counter_sale a partir del ticket y del cobro.
// `received` solo viaja en efectivo; `accountOverride` solo con las cajas elegidas a mano.
export function buildCounterSaleArgs({
  lines, customer, note, method, label, received, accountOverride, localDate, clientUuid, cross,
  proofUrl, payments, changeCurrency,
}) {
  const overrides = {}
  for (const [currency, id] of Object.entries(accountOverride || {})) {
    if (id !== '' && id != null) overrides[currency] = String(id)
  }
  const payload = {
    payment_method: method === 'other' ? 'other' : 'cash',
    local_date: localDate,
  }
  if (method === 'other' && label?.trim()) payload.payment_label = label.trim()
  // Transferencia: el servidor exige el comprobante (payment_kind) y lo adjunta a la transacción.
  if (method === 'other' && proofUrl) {
    payload.payment_kind = 'transfer'
    payload.payment_proof_url = proofUrl
  }
  if (customer?.id != null) payload.contact_id = customer.id
  if (note?.trim()) payload.note = note.trim()
  if (method !== 'other' && received && Object.keys(received).length) payload.received = received
  // Cobro en otra moneda (solo efectivo): el servidor convierte con la tasa del día y devuelve en CUP.
  if (method !== 'other' && cross?.currency && cross.tendered > 0) {
    payload.pay_currency = cross.currency
    payload.pay_tendered = cross.tendered
    delete payload.received
  }
  // Cobros múltiples (F3a): sustituye al método único. Cada cobro lleva su moneda, método y
  // (si es transferencia) su comprobante; el servidor reparte y devuelve el vuelto.
  if (Array.isArray(payments) && payments.length > 0) {
    for (const k of ['payment_method', 'payment_label', 'payment_kind', 'payment_proof_url', 'received', 'pay_currency', 'pay_tendered']) delete payload[k]
    payload.payments = payments.map((p) => {
      const out = { method: p.method === 'transfer' ? 'transfer' : 'cash', currency: p.currency, amount: round2(p.amount) }
      if (out.method === 'transfer' && p.proofUrl) out.proof_url = p.proofUrl
      return out
    })
    if (changeCurrency) payload.change_currency = changeCurrency
  }
  return {
    payload,
    items: lines.map((l) => ({
      product_id: l.productId,
      quantity: l.quantity,
      unit_price: l.unit_price,
    })),
    overrides,
    clientUuid,
  }
}

/* ── Cobro en otra moneda (Fase 5) ────────────────────────────────────── */

// `rates` = fx.cup_per_unit de pos_get_context: { CUP: 1, USD: 970, MLC: 557.14 } (CUP por 1 unidad).
export function cupPerUnit(currency, rates) {
  const r = Number(rates?.[String(currency || '').toUpperCase()])
  return Number.isFinite(r) && r > 0 ? r : null
}

// ¿Hay que convertir? Sí si alguna moneda del ticket difiere de la de pago.
export function isCrossPayment(totals, payCurrency) {
  return Boolean(payCurrency) && totals.some((t) => t.currency !== payCurrency)
}

// Total del ticket en CUP (cada moneda a su tasa del día); null si falta alguna tasa.
export function ticketTotalCup(totals, rates) {
  let sum = 0
  for (const { currency, amount } of totals) {
    const rate = cupPerUnit(currency, rates)
    if (rate === null) return null
    sum += round2(amount) * rate
  }
  return round2(sum)
}

// Importe mínimo (a céntimos) en la moneda de pago que cubre el total en CUP.
export function exactTender(totalCup, payRate) {
  if (!(payRate > 0) || totalCup === null) return null
  return Math.ceil((totalCup / payRate) * 100 - 1e-9) / 100
}

// Cálculo del cobro en otra moneda. El vuelto SIEMPRE se devuelve en CUP.
// → { rate, totalCup, tendered, tenderedCup, changeCup, shortCup, valid, error }
export function crossPayment({ totals, rates, payCurrency, tenderedText }) {
  const rate = cupPerUnit(payCurrency, rates)
  const totalCup = ticketTotalCup(totals, rates)
  if (rate === null || totalCup === null) {
    return { rate, totalCup, tendered: null, tenderedCup: 0, changeCup: 0, shortCup: 0, valid: false, error: 'rate' }
  }
  const typed = parseAmount(tenderedText)
  if (typed === null || typed <= 0) {
    return { rate, totalCup, tendered: null, tenderedCup: 0, changeCup: 0, shortCup: 0, valid: false, error: 'amount' }
  }
  const tendered = round2(typed)
  const tenderedCup = round2(tendered * rate)
  const shortCup = Math.max(0, round2(totalCup - tenderedCup))
  return {
    rate, totalCup, tendered, tenderedCup,
    changeCup: Math.max(0, round2(tenderedCup - totalCup)),
    shortCup,
    valid: shortCup === 0,
    error: shortCup === 0 ? null : 'short',
  }
}

/* ── Cobros múltiples (F3a) ───────────────────────────────────────────── */

// Espejo en cliente de private.allocate_sale_payments (la fuente de verdad es el servidor):
//  · cada cobro cubre primero la deuda de su misma moneda; la transferencia no puede pasarse;
//  · el efectivo sobrante cubre el resto de monedas a la tasa de hoy; lo que queda es el vuelto,
//    en `changeCurrency` (por defecto la del sobrante si es única y no hubo conversión, si no CUP).
// `payments` = [{ method: 'cash'|'transfer', currency, amountText, hasProof }].
// → { valid, error, remaining, shortCup, change: {currency, amount}|null, covered }
//   error: 'amount' | 'proof' | 'transfer_excess' | 'rate' | 'short' | null
export function allocatePayments({ totals, payments, rates, changeCurrency }) {
  const rem = {}
  for (const { currency, amount } of totals) rem[currency] = round2(amount)
  const base = { valid: false, error: null, remaining: { ...rem }, shortCup: 0, change: null, covered: false }
  if (!payments?.length) return { ...base, error: 'amount' }

  const rows = payments.map((p) => ({ ...p, amount: round2(parseAmount(p.amountText) ?? 0) }))
  if (rows.some((r) => !(r.amount > 0))) return { ...base, error: 'amount' }
  const ordered = [...rows].sort((a, b) => Number(b.method === 'transfer') - Number(a.method === 'transfer'))

  const left = {}
  let proofMissing = false
  for (const r of ordered) {
    const debt = rem[r.currency] || 0
    if (r.method === 'transfer') {
      if (!r.hasProof) proofMissing = true
      if (r.amount > debt) return { ...base, remaining: { ...rem }, error: 'transfer_excess', errorCurrency: r.currency }
      rem[r.currency] = round2(debt - r.amount)
    } else {
      const applied = Math.min(r.amount, debt)
      rem[r.currency] = round2(debt - applied)
      if (r.amount > applied) left[r.currency] = round2((left[r.currency] || 0) + r.amount - applied)
    }
  }

  const owed = Object.entries(rem).filter(([, v]) => v > 0)
  const credits = Object.entries(left).filter(([, v]) => v > 0)
  const result = { ...base, remaining: { ...rem } }
  let crossed = false
  let changeCup = 0

  if (owed.length) {
    if (!credits.length) return { ...result, error: 'short' }
    let lt = 0
    let dt = 0
    for (const [cur, v] of credits) { const r = cupPerUnit(cur, rates); if (r === null) return { ...result, error: 'rate' }; lt += round2(v * r) }
    for (const [cur, v] of owed) { const r = cupPerUnit(cur, rates); if (r === null) return { ...result, error: 'rate' }; dt += round2(v * r) }
    if (round2(lt - dt) < 0) return { ...result, error: 'short', shortCup: round2(dt - lt) }
    crossed = true
    changeCup = round2(lt - dt)
  }

  if (credits.length) {
    const cur = String(changeCurrency || '').toUpperCase()
      || (!crossed && credits.length === 1 ? credits[0][0] : 'CUP')
    let amount
    if (!crossed && credits.length === 1 && credits[0][0] === cur) {
      amount = credits[0][1]
    } else {
      if (!crossed) {
        for (const [c, v] of credits) { const r = cupPerUnit(c, rates); if (r === null) return { ...result, error: 'rate' }; changeCup += round2(v * r) }
      }
      const rate = cupPerUnit(cur, rates)
      if (rate === null) return { ...result, error: 'rate' }
      amount = round2(changeCup / rate)
    }
    if (amount > 0) result.change = { currency: cur, amount: round2(amount) }
  }

  result.remaining = Object.fromEntries(Object.keys(rem).map((k) => [k, 0]))
  result.covered = true
  if (proofMissing) return { ...result, error: 'proof' }
  return { ...result, valid: true }
}

// Atajos de teclado del Mostrador (escritorio). Devuelve la acción o null; no toca el DOM.
// F2 / Ctrl+Enter = cobrar · F3 = buscar producto · F4 = campo de escaneo.
// Son teclas sin carácter imprimible (o con Ctrl), así que no chocan con escribir en un campo
// ni con la pistola lectora, que solo teclea caracteres y Enter.
export function posShortcut(e) {
  if (!e || e.altKey || e.metaKey) return null
  if (e.key === 'F2' && !e.ctrlKey && !e.shiftKey) return 'checkout'
  if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey) return 'checkout'
  if (e.key === 'F3' && !e.ctrlKey && !e.shiftKey) return 'search'
  if (e.key === 'F4' && !e.ctrlKey && !e.shiftKey) return 'scan'
  return null
}
