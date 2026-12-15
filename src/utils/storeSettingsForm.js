import { isValidCatalogSlug } from '@/utils/publicCatalog'

// Formulario de Sitio Web agrupado por SECCIÓN. Cada sección se guarda sola con su
// botón «Guardar cambios»: manda sus campos del formulario y, del resto, lo ya guardado.
export const SECTION_FIELDS = {
  basico: ['storeName', 'slug', 'whatsapp'], // paso 1 del asistente
  datos: ['storeName', 'slug', 'whatsapp', 'tagline', 'address', 'phone', 'email', 'hours', 'instagram', 'facebook'],
  entrega: ['deliveryPickup', 'deliveryShipping'],
  cajas: ['incomeAccounts'],
  avanzado: ['color', 'ticker', 'locationInput'],
}

export function parseCoords(input) {
  if (!input?.trim()) return null
  const direct = input.match(/(-?\d+\.?\d+)\s*[,\s]\s*(-?\d+\.?\d+)/)
  if (direct) {
    const lat = parseFloat(direct[1])
    const lng = parseFloat(direct[2])
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng }
  }
  const urlMatch = input.match(/@(-?\d+\.?\d+),(-?\d+\.?\d+)/)
  if (urlMatch) return { lat: parseFloat(urlMatch[1]), lng: parseFloat(urlMatch[2]) }
  return null
}

export function mapEmbedUrl(lat, lng) {
  const d = 0.01
  return (
    `https://www.openstreetmap.org/export/embed.html` +
    `?bbox=${(lng - d).toFixed(5)},${(lat - d).toFixed(5)},${(lng + d).toFixed(5)},${(lat + d).toFixed(5)}` +
    `&layer=mapnik&marker=${lat},${lng}`
  )
}

export function formFromSettings(s = {}) {
  const hasCoords = s.store_lat != null && s.store_lng != null
  return {
    storeName: s.store_name || '',
    slug: s.catalog_slug || '',
    whatsapp: s.store_whatsapp || '',
    tagline: s.store_tagline || '',
    address: s.store_address || '',
    phone: s.store_phone || '',
    email: s.store_email || '',
    hours: s.store_hours || '',
    instagram: s.store_instagram || '',
    facebook: s.store_facebook || '',
    color: s.store_color || '#006c4e',
    ticker: s.store_ticker || '',
    deliveryPickup: s.delivery_pickup ?? true,
    deliveryShipping: s.delivery_shipping ?? false,
    incomeAccounts: s.store_income_accounts || {},
    locationInput: hasCoords ? `${Number(s.store_lat).toFixed(6)}, ${Number(s.store_lng).toFixed(6)}` : '',
  }
}

// { moneda: id } → solo entradas con caja (números), ordenado, para comparar.
export function normalizeAccounts(obj) {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(obj || {})
        .filter(([, id]) => id != null && id !== '')
        .map(([c, id]) => [c, Number(id)])
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  )
}

const coordsKey = (c) => (c ? `${c.lat.toFixed(6)},${c.lng.toFixed(6)}` : '')

function savedCoords(settings) {
  return settings?.store_lat != null && settings?.store_lng != null
    ? { lat: Number(settings.store_lat), lng: Number(settings.store_lng) }
    : null
}

function fieldChanged(key, form, settings) {
  if (key === 'incomeAccounts') {
    return normalizeAccounts(form.incomeAccounts) !== normalizeAccounts(settings?.store_income_accounts)
  }
  if (key === 'locationInput') {
    if (!form.locationInput.trim()) return Boolean(savedCoords(settings))
    const parsed = parseCoords(form.locationInput)
    return !parsed || coordsKey(parsed) !== coordsKey(savedCoords(settings))
  }
  return form[key] !== formFromSettings(settings)[key]
}

export const sectionDirty = (section, form, settings) =>
  SECTION_FIELDS[section].some((key) => fieldChanged(key, form, settings))

export function sectionError(section, form, settings) {
  const fields = SECTION_FIELDS[section]
  if (fields.includes('slug')) {
    if (form.slug !== '' && !isValidCatalogSlug(form.slug)) return 'slug'
    if (settings?.store_enabled && !form.slug) return 'slug-required'
  }
  if (section === 'entrega' && !form.deliveryPickup && !form.deliveryShipping) return 'delivery'
  if (section === 'avanzado' && form.locationInput.trim() && !parseCoords(form.locationInput)) return 'coords'
  return null
}

// Argumentos de saveStoreSettings: lo del formulario en los campos de la sección y
// lo ya guardado en el resto (guardar una sección nunca arrastra cambios de otra).
export function buildSettingsPayload(section, form, settings, businessId) {
  const saved = formFromSettings(settings)
  const merged = { ...saved }
  for (const key of SECTION_FIELDS[section]) merged[key] = form[key]
  return {
    businessId,
    published: Boolean(settings?.store_enabled),
    slug: merged.slug, storeName: merged.storeName, whatsapp: merged.whatsapp,
    color: merged.color, tagline: merged.tagline, address: merged.address,
    phone: merged.phone, email: merged.email, hours: merged.hours,
    instagram: merged.instagram, facebook: merged.facebook,
    deliveryPickup: merged.deliveryPickup, deliveryShipping: merged.deliveryShipping,
    incomeAccounts: merged.incomeAccounts, ticker: merged.ticker,
  }
}

// ¿Hay que escribir algo en `business_settings` (aparte de la ubicación)?
export const sectionHasSettingsChange = (section, form, settings) =>
  SECTION_FIELDS[section].some((key) => key !== 'locationInput' && fieldChanged(key, form, settings))

export const sectionHasLocationChange = (section, form, settings) =>
  SECTION_FIELDS[section].includes('locationInput') && fieldChanged('locationInput', form, settings)
