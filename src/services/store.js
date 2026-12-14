import { supabase } from '@/config/supabase'
import { normalizeZoneInput } from '@/utils/deliveryZones'
import { todayLocalIso } from '@/utils/dailyFxReminder'

export async function getStore(slug) {
  const { data, error } = await supabase.rpc('get_store', { p_slug: slug })
  if (error) throw error
  return data
}

export async function submitStoreOrder({
  slug, customerName, customerContact, notes, items,
  deliveryMethod = 'pickup', deliveryAddress = null, deliveryZoneId = null,
}) {
  const { data, error } = await supabase.rpc('submit_public_catalog_order', {
    p_slug: slug,
    p_customer_name: customerName,
    p_customer_contact: customerContact,
    p_notes: notes || null,
    p_source: 'tienda',
    p_delivery_method: deliveryMethod,
    p_delivery_address: deliveryAddress || null,
    p_items: items.map(({ productId, quantity }) => ({
      product_id: String(productId),
      // Hasta 3 decimales (productos a granel); sin ruido de coma flotante (0.1+0.2).
      quantity: String(Number(Number(quantity).toFixed(3))),
    })),
    p_delivery_zone_id: deliveryZoneId != null ? Number(deliveryZoneId) : null,
  })
  if (error) throw error
  return data
}

const STORE_SETTINGS_COLUMNS =
  'store_enabled, store_name, store_whatsapp, store_color, store_banner_url, store_tagline, ' +
  'store_address, store_phone, store_email, store_hours, store_instagram, store_facebook, ' +
  'delivery_pickup, delivery_shipping, store_income_accounts, catalog_slug, catalog_enabled, ' +
  'store_lat, store_lng, store_ticker'

// Aceptar un pedido = venta real (ingreso + stock + COGS), atómico e idempotente.
// Pasa la fecha local del titular (como las transacciones manuales) para que la
// fecha del movimiento refleje el día en que se aceptó, no el instante UTC de now().
export async function acceptStoreOrder(orderId) {
  const { data, error } = await supabase.rpc('accept_store_order', {
    p_order_id: orderId,
    p_local_date: todayLocalIso(),
  })
  if (error) throw error
  return data
}

// Venta directa de mostrador (POS): ingreso por moneda + stock + COGS, cobrada, atómica e
// idempotente por `clientUuid` (se genera al abrir el cobro y se reutiliza en los reintentos).
export async function registerCounterSale({ payload, items, overrides, clientUuid }) {
  const { data, error } = await supabase.rpc('register_counter_sale', {
    p_payload: payload,
    p_items: items,
    p_account_overrides: overrides || {},
    p_client_uuid: clientUuid,
  })
  if (error) throw error
  return data
}

// Contexto del POS (catálogo a la venta + cajas + caja de ingresos): lectura acotada por
// pos.use. Un Cajero no tiene SELECT sobre products/accounts, por eso va por RPC.
// `date` (YYYY-MM-DD local) fija el día de las tasas: devuelve fx.cup_per_unit (CUP por 1 unidad)
// y fx.missing (monedas activas sin tasa de ese día). El Cajero no lee exchange_rates por RLS.
export async function getPosContext(date = null) {
  const { data, error } = await supabase.rpc('pos_get_context', { p_date: date })
  if (error) throw error
  return data || {
    products: [], accounts: [], income_accounts: {}, business_name: null,
    fx: { date, currencies: [], cup_per_unit: {}, missing: [] },
  }
}

// Cierre de turno (solo lectura): totales por caja/moneda y últimas ventas del día.
// `since` = instante ISO de inicio del turno (opcional); `all` = todo el mostrador
// (la RPC solo lo respeta con finanzas.view; si no, devuelve solo las ventas propias).
export async function getPosShiftReport({ date, since = null, all = false }) {
  const { data, error } = await supabase.rpc('pos_shift_report', {
    p_date: date,
    p_since: since,
    p_all: all,
  })
  if (error) throw error
  return data || { scope: 'mine', date, totals: [], sales: [] }
}

// Rechazar un pedido: solo cambia el estado, sin tocar Finanzas ni stock.
export async function rejectStoreOrder(orderId) {
  const { data, error } = await supabase.rpc('set_catalog_order_status', {
    p_order_id: orderId,
    p_status: 'rejected',
  })
  if (error) throw error
  return data
}

// Cajas activas del negocio, para elegir dónde cae el ingreso de la tienda.
export async function listStoreAccounts(businessId) {
  const { data, error } = await supabase
    .from('accounts')
    .select('id, name, currency_code, type')
    .eq('user_id', businessId)
    .eq('is_active', true)
    .order('currency_code')
    .order('name')
  if (error) throw error
  return data || []
}

export async function getStoreSettings(businessId) {
  const { data, error } = await supabase
    .from('business_settings')
    .select(STORE_SETTINGS_COLUMNS)
    .eq('user_id', businessId)
    .maybeSingle()

  if (error) throw error
  return data || {
    store_enabled: false,
    store_name: '',
    store_whatsapp: '',
    store_color: '#006c4e',
    store_banner_url: null,
    store_tagline: '',
    store_address: '',
    store_phone: '',
    store_email: '',
    store_hours: '',
    store_instagram: '',
    store_facebook: '',
    delivery_pickup: true,
    delivery_shipping: false,
    store_income_accounts: {},
    catalog_slug: '',
    catalog_enabled: false,
    store_lat: null,
    store_lng: null,
    store_ticker: '',
  }
}

export async function saveStoreSettings({
  businessId, published, slug, storeName, whatsapp, color, tagline,
  address, phone, email, hours, instagram, facebook,
  deliveryPickup, deliveryShipping, incomeAccounts, ticker,
}) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')

  const clean = (v) => (v?.trim() ? v.trim() : null)
  const cleanSlug = slug?.trim() ? slug.trim().toLowerCase() : null

  // { moneda: accountId } — solo entradas con una caja elegida.
  const cleanAccounts = Object.fromEntries(
    Object.entries(incomeAccounts || {})
      .filter(([, id]) => id != null && id !== '')
      .map(([currency, id]) => [currency, Number(id)]),
  )

  // "Publicar tienda" unifica ambos flags: /tienda exige catalog_enabled + store_enabled.
  const { data, error } = await supabase
    .from('business_settings')
    .upsert({
      user_id: businessId,
      catalog_slug: cleanSlug,
      catalog_enabled: Boolean(published),
      store_enabled: Boolean(published),
      store_name: clean(storeName),
      store_whatsapp: clean(whatsapp),
      store_color: color || '#006c4e',
      store_tagline: clean(tagline),
      store_address: clean(address),
      store_phone: clean(phone),
      store_email: clean(email),
      store_hours: clean(hours),
      store_instagram: clean(instagram),
      store_facebook: clean(facebook),
      delivery_pickup: Boolean(deliveryPickup),
      delivery_shipping: Boolean(deliveryShipping),
      store_income_accounts: cleanAccounts,
      store_ticker: clean(ticker),
    }, { onConflict: 'user_id' })
    .select(STORE_SETTINGS_COLUMNS)
    .single()

  if (error) throw error
  return data
}

/**
 * Publica u oculta la tienda SIN tocar el resto del formulario (guardado automático del
 * interruptor «Publicar tienda»). Exige un enlace ya guardado: sin él la tienda no tendría URL.
 */
export async function saveStorePublished({ businessId, published }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')
  const { data, error } = await supabase
    .from('business_settings')
    .upsert({
      user_id: businessId,
      catalog_enabled: Boolean(published),
      store_enabled: Boolean(published),
    }, { onConflict: 'user_id' })
    .select(STORE_SETTINGS_COLUMNS)
    .single()
  if (error) throw error
  return data
}

export async function uploadStoreBanner({ businessId, file }) {
  const ext = file.name.split('.').pop().toLowerCase()
  const path = `${businessId}/banner.${ext}`
  const { error } = await supabase.storage
    .from('store-banners')
    .upload(path, file, { upsert: true, contentType: file.type })
  if (error) throw error

  const { data } = supabase.storage.from('store-banners').getPublicUrl(path)
  const url = `${data.publicUrl}?t=${Date.now()}`

  const { error: updateError } = await supabase
    .from('business_settings')
    .update({ store_banner_url: url })
    .eq('user_id', businessId)
  if (updateError) throw updateError

  return url
}

export async function uploadProductImage({ businessId, productId, file }) {
  const ext = file.name.split('.').pop().toLowerCase()
  const path = `${businessId}/${productId}.${ext}`
  const { error } = await supabase.storage
    .from('product-images')
    .upload(path, file, { upsert: true, contentType: file.type })
  if (error) throw error

  const { data } = supabase.storage.from('product-images').getPublicUrl(path)
  const url = `${data.publicUrl}?t=${Date.now()}`

  const { error: updateError } = await supabase
    .from('products')
    .update({ image_url: url })
    .eq('id', productId)
  if (updateError) throw updateError

  return url
}

export async function listStoreOrders(businessId) {
  const { data: orders, error } = await supabase
    .from('catalog_orders')
    .select('id, order_number, customer_name, customer_contact, notes, status, source, created_at, delivery_method, delivery_address, delivery_zone_label, shipping_fee, shipping_currency')
    .eq('business_id', businessId)
    .eq('source', 'tienda')
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) throw error
  if (!orders?.length) return []

  const { data: items, error: itemsError } = await supabase
    .from('catalog_order_items')
    .select('order_id, product_name, quantity, unit_price, currency, stock_unit')
    .in('order_id', orders.map((o) => o.id))
    .order('id')

  if (itemsError) throw itemsError

  const itemsByOrder = (items || []).reduce((acc, item) => {
    acc[item.order_id] ||= []
    acc[item.order_id].push(item)
    return acc
  }, {})

  return orders.map((order) => ({ ...order, items: itemsByOrder[order.id] || [] }))
}

// ── Zonas de entrega del negocio (gestionadas por el dueño) ──────────────
export async function listStoreZones(businessId) {
  const { data, error } = await supabase
    .from('delivery_zones')
    .select('id, municipio, zona, fee, currency, active')
    .eq('user_id', businessId)
    .order('municipio', { ascending: true })
    .order('zona', { ascending: true })
  if (error) throw error
  return data || []
}

export async function saveStoreZone({ businessId, id, municipio, zona, fee, currency, active = true }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')
  const clean = normalizeZoneInput({ municipio, zona, fee, currency })

  if (id) {
    // Editar una zona existente (permite cambiar cualquier campo, incl. municipio/zona).
    const { data, error } = await supabase
      .from('delivery_zones')
      .update({ ...clean, active: Boolean(active) })
      .eq('id', id)
      .eq('user_id', businessId)
      .select('id, municipio, zona, fee, currency, active')
      .single()
    if (error) throw error
    return data
  }

  // Alta: upsert por (user_id, municipio, zona) → re-añadir un par existente lo reactiva/actualiza.
  const { data, error } = await supabase
    .from('delivery_zones')
    .upsert(
      { user_id: businessId, ...clean, active: Boolean(active) },
      { onConflict: 'user_id,municipio,zona' },
    )
    .select('id, municipio, zona, fee, currency, active')
    .single()
  if (error) throw error
  return data
}

export async function deleteStoreZone(id) {
  const { error } = await supabase.from('delivery_zones').delete().eq('id', id)
  if (error) throw error
}

export async function deleteStoreZonesByMunicipio(businessId, municipio) {
  const { error } = await supabase
    .from('delivery_zones')
    .delete()
    .eq('user_id', businessId)
    .eq('municipio', municipio)
  if (error) throw error
}

export async function toggleStoreZonesMunicipio(businessId, municipio, active) {
  const { error } = await supabase
    .from('delivery_zones')
    .update({ active: Boolean(active) })
    .eq('user_id', businessId)
    .eq('municipio', municipio)
  if (error) throw error
}

export async function saveStoreLocation({ businessId, lat, lng }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')
  const { data, error } = await supabase
    .from('business_settings')
    .upsert({
      user_id: businessId,
      store_lat: lat ?? null,
      store_lng: lng ?? null,
    }, { onConflict: 'user_id' })
    .select('store_lat, store_lng')
    .single()
  if (error) throw error
  return data
}
