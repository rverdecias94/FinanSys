export function slugifyCatalogName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50)
    .replace(/-$/g, '')
}

export function isValidCatalogSlug(value) {
  return typeof value === 'string'
    && value.length <= 50
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
}

export function summarizeCatalogCart(products, cart) {
  const lines = products
    .filter((product) => Number(cart[product.id]) > 0)
    .map((product) => ({
      ...product,
      quantity: Number(cart[product.id]),
    }))
  const totals = lines.reduce((result, line) => {
    result[line.currency] = (result[line.currency] || 0) + line.unit_price * line.quantity
    return result
  }, {})

  return {
    lines,
    itemCount: lines.reduce((count, line) => count + line.quantity, 0),
    productCount: lines.length,
    totals: Object.entries(totals).map(([currency, amount]) => ({ currency, amount })),
  }
}

export function formatCatalogPrice(amount, currency) {
  const code = String(currency || 'USD').toUpperCase()
  const value = Number(amount)
  if (!Number.isFinite(value)) return `— ${code}`

  try {
    return new Intl.NumberFormat('es-CU', {
      style: 'currency',
      currency: code,
      currencyDisplay: 'code',
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    return `${new Intl.NumberFormat('es-CU', { maximumFractionDigits: 2 }).format(value)} ${code}`
  }
}
