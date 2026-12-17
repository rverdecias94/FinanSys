import { isValidCatalogSlug } from '@/utils/publicCatalog'
import { isValidLocalPhone, localDigits, toStoredPhone } from '@/utils/phoneCu'

// Formulario de Sitio Web agrupado por SECCIÓN. Cada sección se guarda sola con su
// botón «Guardar cambios»: manda sus campos del formulario y, del resto, lo ya guardado.
export const SECTION_FIELDS = {
  basico: ['storeName', 'slug', 'whatsapp'], // paso 1 del asistente
  datos: ['storeName', 'slug', 'whatsapp', 'tagline', 'address', 'phone', 'email', 'hours', 'instagram', 'facebook'],
  entrega: ['deliveryPickup', 'deliveryShipping'],
  cajas: ['incomeAccounts', 'transferAccounts', 'channelAccounts'],
  cobros: ['cardNumber', 'cardHolder', 'cardBank'],
  avanzado: ['color', 'ticker', 'locationInput'],
}

// Canales de cobro (F2). Sin la migración `channel_accounts` el ajuste vuelve a ser solo por moneda.
export const CHANNELS = ['tienda', 'mostrador']
export const supportsChannels = (settings) => settings?.channel_accounts !== undefined

const chanMap = (settings, channel, kind) => {
  const m = settings?.channel_accounts?.[channel]?.[kind]
  return m && typeof m === 'object' ? m : {}
}

// Lo que se edita por canal. Tienda web parte de lo ya vigente (su canal, o la configuración
// por moneda de siempre); Mostrador vacío = «igual que la tienda web».
export function channelFormFromSettings(s = {}) {
  return {
    tienda: {
      cash: { ...(s.store_income_accounts || {}), ...chanMap(s, 'tienda', 'cash') },
      transfer: { ...(s.store_transfer_accounts || {}), ...chanMap(s, 'tienda', 'transfer') },
    },
    mostrador: {
      cash: { ...chanMap(s, 'mostrador', 'cash') },
      transfer: { ...chanMap(s, 'mostrador', 'transfer') },
    },
  }
}

// Tarjeta: se guarda solo con dígitos (16); se muestra en grupos de 4.
export const cardDigits = (v) => String(v || '').replace(/\D/g, '').slice(0, 16)
export const isValidCardNumber = (v) => /^[0-9]{16}$/.test(cardDigits(v))
export const formatCardNumber = (v) => cardDigits(v).replace(/(.{4})/g, '$1 ').trim()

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
    whatsapp: localDigits(s.store_whatsapp),
    tagline: s.store_tagline || '',
    address: s.store_address || '',
    phone: localDigits(s.store_phone),
    email: s.store_email || '',
    hours: s.store_hours || '',
    instagram: s.store_instagram || '',
    facebook: s.store_facebook || '',
    color: s.store_color || '#006c4e',
    ticker: s.store_ticker || '',
    deliveryPickup: s.delivery_pickup ?? true,
    deliveryShipping: s.delivery_shipping ?? false,
    incomeAccounts: s.store_income_accounts || {},
    transferAccounts: s.store_transfer_accounts || {},
    channelAccounts: channelFormFromSettings(s),
    cardNumber: s.store_card_number || '',
    cardHolder: s.store_card_holder || '',
    cardBank: s.store_card_bank || '',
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
  // Con canales, la tienda web se edita en `channelAccounts` (y arrastra el ajuste por moneda).
  if (key === 'channelAccounts') {
    if (!supportsChannels(settings)) return false
    const saved = channelFormFromSettings(settings)
    return CHANNELS.some((ch) => ['cash', 'transfer'].some((kind) => (
      normalizeAccounts(form.channelAccounts?.[ch]?.[kind]) !== normalizeAccounts(saved[ch][kind])
    )))
  }
  if ((key === 'incomeAccounts' || key === 'transferAccounts') && supportsChannels(settings)) return false
  if (key === 'incomeAccounts') {
    return normalizeAccounts(form.incomeAccounts) !== normalizeAccounts(settings?.store_income_accounts)
  }
  if (key === 'transferAccounts') {
    return normalizeAccounts(form.transferAccounts) !== normalizeAccounts(settings?.store_transfer_accounts)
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
  if (fields.includes('whatsapp') && form.whatsapp && !isValidLocalPhone(form.whatsapp)) return 'whatsapp'
  if (fields.includes('phone') && form.phone && !isValidLocalPhone(form.phone)) return 'phone'
  if (section === 'cobros') {
    if (form.cardNumber && !isValidCardNumber(form.cardNumber)) return 'card'
    if (form.cardNumber && !form.cardHolder.trim()) return 'card-holder'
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
  // Con canales: la tienda web también fija el ajuste por moneda (base de Mostrador «igual que
  // la tienda»). Otras secciones no tocan cajas: mandan lo guardado tal cual.
  const withChannels = supportsChannels(settings) && SECTION_FIELDS[section].includes('channelAccounts')
  return {
    businessId,
    published: Boolean(settings?.store_enabled),
    slug: merged.slug, storeName: merged.storeName, whatsapp: toStoredPhone(merged.whatsapp),
    color: merged.color, tagline: merged.tagline, address: merged.address,
    phone: toStoredPhone(merged.phone), email: merged.email, hours: merged.hours,
    instagram: merged.instagram, facebook: merged.facebook,
    deliveryPickup: merged.deliveryPickup, deliveryShipping: merged.deliveryShipping,
    incomeAccounts: withChannels ? merged.channelAccounts.tienda.cash : merged.incomeAccounts,
    transferAccounts: withChannels ? merged.channelAccounts.tienda.transfer : merged.transferAccounts,
    ...(withChannels && { channelAccounts: merged.channelAccounts }),
    ticker: merged.ticker,
    cardNumber: merged.cardNumber, cardHolder: merged.cardHolder, cardBank: merged.cardBank,
  }
}

// ¿Hay que escribir algo en `business_settings` (aparte de la ubicación)?
export const sectionHasSettingsChange = (section, form, settings) =>
  SECTION_FIELDS[section].some((key) => key !== 'locationInput' && fieldChanged(key, form, settings))

export const sectionHasLocationChange = (section, form, settings) =>
  SECTION_FIELDS[section].includes('locationInput') && fieldChanged('locationInput', form, settings)
