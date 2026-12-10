// Lógica pura del ticket del mostrador (Fase 2). Sin Supabase ni React:
// el estado del ticket es `{ [productId]: cantidad }` (molde del carrito de la tienda).

// Cantidad máxima vendible de un producto = su stock disponible (entero, ≥ 0).
export function maxQty(product) {
  const stock = Math.floor(Number(product?.stock))
  return Number.isFinite(stock) && stock > 0 ? stock : 0
}

// Fija la cantidad de un producto en el ticket, acotada a [0, stock]. 0 = quitar la línea.
export function setLineQty(cart, product, qty) {
  const next = { ...cart }
  const clamped = Math.min(maxQty(product), Math.max(0, Math.floor(Number(qty) || 0)))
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
  return Object.entries(by).map(([currency, amount]) => ({ currency, amount }))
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
