import { supabase } from '@/config/supabase'
import { normalizeZoneInput } from '@/utils/deliveryZones'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { prepareUpload } from '@/utils/imageCompress'

export async function getStore(slug) {
  const { data, error } = await supabase.rpc('get_store', { p_slug: slug })
  if (error) throw error
  return data
}

/**
 * Sube el comprobante ya comprimido a `payment-proofs/{negocio}/{uuid}.{ext}` y devuelve su URL
 * pública (no adivinable). Sirve al cliente anónimo de la tienda y al cajero del Mostrador.
 */
export async function uploadPaymentProof({ businessId, blob, ext = 'webp', type = 'image/webp' }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')
  if (!blob) throw new Error('Falta la foto del comprobante')
  const path = `${businessId}/${crypto.randomUUID()}.${ext}`
  const { error } = await supabase.storage
    .from('payment-proofs')
    .upload(path, blob, { contentType: type, upsert: false })
  if (error) {
    // code 22023 → la tienda muestra este mensaje tal cual (storeOrderErrorMessage).
    throw Object.assign(new Error('No se pudo subir el comprobante. Revisa tu conexión e inténtalo de nuevo.'), { code: '22023' })
  }
  return supabase.storage.from('payment-proofs').getPublicUrl(path).data.publicUrl
}

// Hasta 3 decimales (productos a granel); sin ruido de coma flotante (0.1+0.2).
const toRpcItems = (items) => items.map(({ productId, quantity }) => ({
  product_id: String(productId),
  quantity: String(Number(Number(quantity).toFixed(3))),
}))

/** Total del carrito con un cupón, calculado por el servidor. No crea nada. */
export async function quoteStoreOrder({ slug, items, couponCode }) {
  const { data, error } = await supabase.rpc('quote_store_order', {
    p_slug: slug, p_items: toRpcItems(items), p_coupon_code: couponCode,
  })
  if (error) throw error
  return data
}

export async function submitStoreOrder({
  slug, customerName, customerContact, notes, items,
  deliveryMethod = 'pickup', deliveryAddress = null, deliveryZoneId = null,
  paymentMethod = null, paymentProofUrl = null, payments = null,
  couponCode = null, expectedTotals = null,
}) {
  const { data, error } = await supabase.rpc('submit_public_catalog_order', {
    p_slug: slug,
    p_customer_name: customerName,
    p_customer_contact: customerContact,
    p_notes: notes || null,
    p_source: 'tienda',
    p_delivery_method: deliveryMethod,
    p_delivery_address: deliveryAddress || null,
    p_items: toRpcItems(items),
    p_delivery_zone_id: deliveryZoneId != null ? Number(deliveryZoneId) : null,
    p_payment_method: paymentMethod === 'transfer' ? 'transfer' : null,
    p_payment_proof_url: paymentMethod === 'transfer' ? paymentProofUrl : null,
    // F3b: solo viaja si hay varias monedas con transferencia (sin esto, la RPC de siempre).
    ...(payments ? { p_payments: payments } : {}),
    // Ofertas y cupones: solo viajan si la tienda dice que los admite (get_store.offers_enabled).
    ...(couponCode ? { p_coupon_code: couponCode } : {}),
    ...(expectedTotals ? { p_expected_totals: expectedTotals } : {}),
  })
  if (error) throw error
  return data
}

/**
 * Seguimiento público de un pedido del Sitio Web por su código secreto (sin sesión).
 * Devuelve null si el código no existe. No trae contacto, dirección ni comprobantes.
 */
export async function getStoreOrder(token) {
  const { data, error } = await supabase.rpc('get_store_order', { p_token: token })
  if (error) throw error
  return data ?? null
}

const STORE_SETTINGS_COLUMNS =
  'store_enabled, store_name, store_whatsapp, store_color, store_banner_url, store_tagline, ' +
  'store_address, store_phone, store_email, store_hours, store_instagram, store_facebook, ' +
  'delivery_pickup, delivery_shipping, store_income_accounts, store_transfer_accounts, catalog_slug, catalog_enabled, ' +
  'store_lat, store_lng, store_ticker, store_card_number, store_card_holder, store_card_bank'

// Cajas por canal (F2, migración 20270102). Si la columna no existe se omite (la UI vuelve a la
// configuración por moneda de siempre). `null` = aún no se sabe; se aprende en la primera lectura.
let channelColumnSupported = null
const storeColumns = () => (channelColumnSupported === false
  ? STORE_SETTINGS_COLUMNS
  : `${STORE_SETTINGS_COLUMNS}, channel_accounts`)
const isMissingChannelColumn = (error) => (
  error?.code === '42703' || error?.code === 'PGRST204' || /channel_accounts/.test(error?.message || '')
)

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

// F5·B — Guarda el cierre del turno con el arqueo del efectivo por moneda. El servidor recalcula el
// esperado; `opening`/`counted` son { MON: importe }. Idempotente por `clientUuid`. No crea movimientos.
export async function closePosShift({ date, since = null, all = false, opening, counted, note = null, clientUuid }) {
  const { data, error } = await supabase.rpc('pos_close_shift', {
    p_date: date,
    p_since: since,
    p_all: all,
    p_opening: opening || {},
    p_counted: counted || {},
    p_note: note,
    p_client_uuid: clientUuid,
  })
  if (error) throw error
  return data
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

// F5·A — Mensajería «de paso» de un pedido de tienda con envío (dinero que pasa por la caja: ni
// ingreso ni gasto). Una entrada (cobrado al cliente) y una salida (pagado al mensajero) por pedido;
// repetir la acción devuelve lo ya registrado (`idempotent: true`).
export async function registerOrderCourierIn({ orderId, amount, accountId, localDate = todayLocalIso() }) {
  const { data, error } = await supabase.rpc('register_order_courier_in', {
    p_order_id: orderId, p_amount: amount, p_account_id: accountId, p_local_date: localDate,
  })
  if (error) throw error
  return data
}

export async function payOrderCourier({ orderId, amount, accountId, localDate = todayLocalIso() }) {
  const { data, error } = await supabase.rpc('pay_order_courier', {
    p_order_id: orderId, p_amount: amount, p_account_id: accountId, p_local_date: localDate,
  })
  if (error) throw error
  return data
}

// Movimientos de mensajería ya registrados de un pedido (solo el titular los lee por RLS).
export async function listOrderCourierMoves(orderId) {
  const { data, error } = await supabase
    .from('transactions')
    .select('id, type, amount, currency, account_id')
    .eq('category', 'Mensajería (de paso)')
    .eq('details->>catalog_order_id', orderId)
  if (error) throw error
  return data || []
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
  let { data, error } = await supabase
    .from('business_settings')
    .select(storeColumns())
    .eq('user_id', businessId)
    .maybeSingle()

  if (error && channelColumnSupported !== false && isMissingChannelColumn(error)) {
    channelColumnSupported = false
    ;({ data, error } = await supabase
      .from('business_settings')
      .select(storeColumns())
      .eq('user_id', businessId)
      .maybeSingle())
  } else if (!error) {
    channelColumnSupported = true
  }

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
    store_transfer_accounts: {},
    catalog_slug: '',
    catalog_enabled: false,
    store_lat: null,
    store_lng: null,
    store_ticker: '',
    store_card_number: null,
    store_card_holder: '',
    store_card_bank: '',
    ...(channelColumnSupported !== false && { channel_accounts: {} }),
  }
}

export async function saveStoreSettings({
  businessId, published, slug, storeName, whatsapp, color, tagline,
  address, phone, email, hours, instagram, facebook,
  deliveryPickup, deliveryShipping, incomeAccounts, transferAccounts, channelAccounts, ticker,
  cardNumber, cardHolder, cardBank,
}) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')

  const clean = (v) => (v?.trim() ? v.trim() : null)
  const cleanSlug = slug?.trim() ? slug.trim().toLowerCase() : null

  // { moneda: accountId } — solo entradas con una caja elegida.
  const toAccountMap = (obj) => Object.fromEntries(
    Object.entries(obj || {})
      .filter(([, id]) => id != null && id !== '')
      .map(([currency, id]) => [currency, Number(id)]),
  )
  const cleanAccounts = toAccountMap(incomeAccounts)
  const cleanTransferAccounts = toAccountMap(transferAccounts)
  // { canal: { cash: {moneda: id}, transfer: {moneda: id} } } — solo canales/tipos con alguna caja.
  const cleanChannels = Object.fromEntries(
    ['tienda', 'mostrador']
      .map((ch) => [ch, Object.fromEntries(
        ['cash', 'transfer']
          .map((kind) => [kind, toAccountMap(channelAccounts?.[ch]?.[kind])])
          .filter(([, map]) => Object.keys(map).length > 0),
      )])
      .filter(([, kinds]) => Object.keys(kinds).length > 0),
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
      ...(transferAccounts !== undefined && { store_transfer_accounts: cleanTransferAccounts }),
      ...(channelAccounts !== undefined && channelColumnSupported !== false && { channel_accounts: cleanChannels }),
      store_ticker: clean(ticker),
      // undefined = no tocar (p. ej. plan sin Elite): se omite del upsert.
      ...(cardNumber !== undefined && {
        store_card_number: String(cardNumber || '').replace(/\D/g, '') || null,
        store_card_holder: clean(cardHolder),
        store_card_bank: clean(cardBank),
      }),
    }, { onConflict: 'user_id' })
    .select(storeColumns())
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
    .select(storeColumns())
    .single()
  if (error) throw error
  return data
}

/**
 * Al cambiar una foto, la anterior pudo guardarse con otra extensión (`.jpg` → `.webp`) y
 * quedaría ocupando espacio sin usarse. Mejor esfuerzo: si falla, la foto nueva ya está puesta.
 */
async function removeOtherFormats(bucket, base, ext) {
  const paths = ['jpg', 'jpeg', 'png', 'webp'].filter((e) => e !== ext).map((e) => `${base}.${e}`)
  try {
    await supabase.storage.from(bucket).remove(paths)
  } catch {
    // sin efecto para el usuario
  }
}

export async function uploadStoreBanner({ businessId, file }) {
  const { blob, ext, type } = await prepareUpload(file, 'banner')
  const base = `${businessId}/banner`
  const path = `${base}.${ext}`
  const { error } = await supabase.storage
    .from('store-banners')
    .upload(path, blob, { upsert: true, contentType: type })
  if (error) throw error

  const { data } = supabase.storage.from('store-banners').getPublicUrl(path)
  const url = `${data.publicUrl}?t=${Date.now()}`

  const { error: updateError } = await supabase
    .from('business_settings')
    .update({ store_banner_url: url })
    .eq('user_id', businessId)
  if (updateError) throw updateError

  await removeOtherFormats('store-banners', base, ext)
  return url
}

export async function uploadProductImage({ businessId, productId, file }) {
  const { blob, ext, type } = await prepareUpload(file, 'product')
  const base = `${businessId}/${productId}`
  const path = `${base}.${ext}`
  const { error } = await supabase.storage
    .from('product-images')
    .upload(path, blob, { upsert: true, contentType: type })
  if (error) throw error

  const { data } = supabase.storage.from('product-images').getPublicUrl(path)
  const url = `${data.publicUrl}?t=${Date.now()}`

  const { error: updateError } = await supabase
    .from('products')
    .update({ image_url: url })
    .eq('id', productId)
  if (updateError) throw updateError

  await removeOtherFormats('product-images', base, ext)
  return url
}

const ORDER_COLUMNS = 'id, order_number, customer_name, customer_contact, notes, status, source, created_at, delivery_method, delivery_address, delivery_zone_label, shipping_fee, shipping_currency, payment_method, payment_proof_url'

// Cobros por moneda (F3b, migración 20270104). Sin la columna se lee como antes.
let paymentsColumnSupported = null
const isMissingPaymentsColumn = (error) => (
  error?.code === '42703' || error?.code === 'PGRST204' || /payments/.test(error?.message || '')
)

function fetchStoreOrders(businessId, columns) {
  return supabase
    .from('catalog_orders')
    .select(columns)
    .eq('business_id', businessId)
    .eq('source', 'tienda')
    .order('created_at', { ascending: false })
    .limit(200)
}

// Seguimiento de pedidos (migración 20270110). Sin la columna, el panel no ofrece el enlace.
let trackingColumnSupported = null
const isMissingTrackingColumn = (error) => (
  (error?.code === '42703' || error?.code === 'PGRST204') && /tracking_token/.test(error?.message || '')
)

// Ofertas y cupones (migración 20270122): sin las columnas se lee como antes.
const ITEM_COLUMNS = 'order_id, product_name, quantity, unit_price, currency, stock_unit'
let discountColumnsSupported = null

async function fetchOrderItems(orderIds) {
  const read = (columns) => supabase.from('catalog_order_items').select(columns).in('order_id', orderIds).order('id')
  if (discountColumnsSupported !== false) {
    const { data, error } = await read(`${ITEM_COLUMNS}, list_price, discount`)
    if (!error) {
      discountColumnsSupported = true
      return data || []
    }
    if (error.code !== '42703' && error.code !== 'PGRST204') throw error
    discountColumnsSupported = false
  }
  const { data, error } = await read(ITEM_COLUMNS)
  if (error) throw error
  return data || []
}

/** Código del cupón de los pedidos que lo usaron: { [orderId]: código }. */
async function fetchOrderCoupons(items) {
  const ids = [...new Set(items.filter((i) => Number(i.discount) > 0).map((i) => i.order_id))]
  if (!ids.length) return {}
  const { data, error } = await supabase.from('catalog_orders').select('id, coupon_code').in('id', ids)
  if (error) throw error
  return Object.fromEntries((data || []).map((o) => [o.id, o.coupon_code]))
}

export async function listStoreOrders(businessId) {
  const baseColumns = () => (trackingColumnSupported === false ? ORDER_COLUMNS : `${ORDER_COLUMNS}, tracking_token`)
  let { data: orders, error } = await fetchStoreOrders(
    businessId, paymentsColumnSupported === false ? baseColumns() : `${baseColumns()}, payments`)
  if (error && trackingColumnSupported !== false && isMissingTrackingColumn(error)) {
    trackingColumnSupported = false
    ;({ data: orders, error } = await fetchStoreOrders(
      businessId, paymentsColumnSupported === false ? baseColumns() : `${baseColumns()}, payments`))
  } else if (!error && trackingColumnSupported === null) {
    trackingColumnSupported = true
  }
  if (error && paymentsColumnSupported !== false && isMissingPaymentsColumn(error)) {
    paymentsColumnSupported = false
    ;({ data: orders, error } = await fetchStoreOrders(businessId, baseColumns()))
  } else if (!error && paymentsColumnSupported === null) {
    paymentsColumnSupported = true
  }

  if (error) throw error
  if (!orders?.length) return []

  const items = await fetchOrderItems(orders.map((o) => o.id))
  const coupons = await fetchOrderCoupons(items)

  const itemsByOrder = (items || []).reduce((acc, item) => {
    acc[item.order_id] ||= []
    acc[item.order_id].push(item)
    return acc
  }, {})

  return orders.map((order) => ({
    ...order,
    ...(coupons[order.id] && { coupon_code: coupons[order.id] }),
    items: itemsByOrder[order.id] || [],
  }))
}

/** Pedidos web sin resolver (p. ej. los que quedaron al dejar el plan Élite). Solo el titular. */
export async function countPendingStoreOrders(businessId) {
  const { count, error } = await supabase
    .from('catalog_orders')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('source', 'tienda')
    .eq('status', 'pending')
  if (error) throw error
  return count || 0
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
