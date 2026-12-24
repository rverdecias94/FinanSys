// F6 — Revisión de la configuración de cajas. Es AYUDA, no regla: nunca bloquea un cobro.
// Lógica pura: diagnostica a partir de datos ya cargados (accounts, business_settings) y de las
// confirmaciones («Está bien así») guardadas por negocio en business_settings.fx.config_review_ack.
//
// Espeja lo que hace el servidor (private.channel_account / pos_resolve_account / accept_store_order):
//   1) caja del canal  →  2) ajuste por moneda de la tienda (store_income_accounts)  →  3) «Efectivo {moneda}».
// Mostrador sin caja propia cae en 2) o 3): por eso «hereda» la caja de la tienda web.

export const ACK_FX_KEY = 'config_review_ack'
export const CHANNEL_LABEL = { tienda: 'la tienda web', mostrador: 'el Mostrador' }
export const CHANNEL_NAME = { tienda: 'Tienda web', mostrador: 'Mostrador' }

// Dónde se arregla cada cosa (Sitio Web → Ajustes → sección abierta).
export const CAJAS_PATH = '/sitio-web?tab=settings&open=cajas#ajustes-cajas-trigger'
export const SECTIONS_PATH = '/cuenta/monedas#secciones-reporte'

const norm = (s) => String(s || '').trim().toLowerCase()
const asMap = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const idOf = (v) => (v == null || v === '' ? null : String(v))

/** Confirmaciones guardadas → { clave: 'valor' } seguro. */
export function normalizeAcks(fx) {
  const raw = asMap(asMap(fx)[ACK_FX_KEY])
  return Object.fromEntries(
    Object.entries(raw).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]),
  )
}

/** Caja activa de esa moneda con ese id (o null: no existe, está inactiva o es de otra moneda). */
function validAccount(accounts, id, currency) {
  const key = idOf(id)
  if (key == null) return null
  return accounts.find((a) => String(a.id) === key && a.currency_code === currency) || null
}

/**
 * Caja que usará el servidor para cobrar por un canal, tipo (cash|transfer) y moneda.
 * source: 'channel' (caja propia del canal) | 'inherited' (Mostrador usando el ajuste de la tienda)
 *         | 'legacy' (tienda con su ajuste por moneda de siempre) | 'auto' («Efectivo {moneda}») | 'none'.
 */
export function resolveChannelAccount(settings, accounts, channel, kind, currency) {
  const own = validAccount(accounts, asMap(asMap(asMap(settings?.channel_accounts)[channel])[kind])[currency], currency)
  if (own) return { account: own, source: 'channel' }
  if (kind === 'cash') {
    const legacy = validAccount(accounts, asMap(settings?.store_income_accounts)[currency], currency)
    if (legacy) return { account: legacy, source: channel === 'mostrador' ? 'inherited' : 'legacy' }
    const auto = accounts.find((a) => a.currency_code === currency && norm(a.name) === `efectivo ${norm(currency)}`)
    if (auto) return { account: auto, source: 'auto' }
  } else {
    const legacy = validAccount(accounts, asMap(settings?.store_transfer_accounts)[currency], currency)
    if (legacy) return { account: legacy, source: 'legacy' }
  }
  return { account: null, source: 'none' }
}

const alternativesIn = (accounts, currency) => accounts.filter((a) => a.currency_code === currency).length > 1

const hasAnyChannelConfig = (settings) => ['tienda', 'mostrador'].some((ch) => (
  ['cash', 'transfer'].some((kind) => Object.keys(asMap(asMap(asMap(settings?.channel_accounts)[ch])[kind])).length > 0)
))

const acked = (acks, key, value) => acks[key] === String(value)

/**
 * Avisos de la configuración de cajas. Cada uno:
 *  { id, channel?, title, lines[], to, actionLabel, acks: { clave: valor }, currencies[] }
 * Un aviso desaparece cuando TODAS sus confirmaciones coinciden con lo que se resuelve hoy; si la
 * caja resuelta cambia, vuelve a preguntar. Sin nada que revisar devuelve [].
 * Silencio en negocios simples: solo se avisa si en esa moneda hay MÁS DE UNA caja que elegir.
 *
 * @param {object} p
 * @param {object} p.settings        business_settings (channel_accounts, store_income_accounts…)
 * @param {Array}  p.accounts        cajas ACTIVAS {id,name,currency_code,type}
 * @param {string[]} p.currencies    monedas activas del negocio
 * @param {object} p.acks            confirmaciones normalizadas
 * @param {Array}  p.sections        secciones (opcional)
 * @param {object} p.channelSections { tienda:key|null, mostrador:key|null } (opcional)
 * @param {boolean} p.sectionsSupported
 */
export function reviewChannelConfig({
  settings = {}, accounts = [], currencies = [], acks = {}, sections = [], channelSections = {}, sectionsSupported = false,
} = {}) {
  const issues = []
  const activeSections = (sections || []).filter((s) => s && s.active !== false)

  // (a) Mostrador cobra en la caja de la tienda web / en una automática.
  const mostrador = []
  for (const cur of currencies) {
    if (!alternativesIn(accounts, cur)) continue
    const r = resolveChannelAccount(settings, accounts, 'mostrador', 'cash', cur)
    if ((r.source === 'inherited' || r.source === 'auto') && r.account) mostrador.push({ cur, ...r })
  }
  const pendingM = mostrador.filter((m) => !acked(acks, `mostrador:cash:${m.cur}`, m.account.id))
  if (pendingM.length) {
    issues.push({
      id: 'mostrador-inherited',
      channel: 'mostrador',
      title: 'El Mostrador no tiene caja propia',
      lines: pendingM.map((m) => `Tus cobros del Mostrador en ${m.cur} entran en ${m.account.name}${
        m.source === 'inherited' ? ', la misma caja de la tienda web' : ' (caja automática)'}.`),
      to: CAJAS_PATH,
      actionLabel: 'Elegir otra caja',
      acks: Object.fromEntries(pendingM.map((m) => [`mostrador:cash:${m.cur}`, String(m.account.id)])),
      currencies: pendingM.map((m) => m.cur),
    })
  }

  // (b) Tienda web sin caja asignada (cae en «Efectivo {moneda}») — solo si ya configuraste cajas por canal.
  if (hasAnyChannelConfig(settings)) {
    const tienda = []
    for (const cur of currencies) {
      if (!alternativesIn(accounts, cur)) continue
      const r = resolveChannelAccount(settings, accounts, 'tienda', 'cash', cur)
      if (r.source === 'auto' && r.account) tienda.push({ cur, ...r })
    }
    const pendingT = tienda.filter((m) => !acked(acks, `tienda:cash:${m.cur}`, m.account.id))
    if (pendingT.length) {
      issues.push({
        id: 'tienda-auto',
        channel: 'tienda',
        title: 'La tienda web usa una caja automática',
        lines: pendingT.map((m) => `Los pedidos aceptados en ${m.cur} entran en ${m.account.name} porque no elegiste caja.`),
        to: CAJAS_PATH,
        actionLabel: 'Elegir caja',
        acks: Object.fromEntries(pendingT.map((m) => [`tienda:cash:${m.cur}`, String(m.account.id)])),
        currencies: pendingT.map((m) => m.cur),
      })
    }
  }

  // (c) Caja elegida para un canal que ya no sirve (inactiva, eliminada o de otra moneda).
  for (const ch of ['tienda', 'mostrador']) {
    const pending = []
    for (const kind of ['cash', 'transfer']) {
      for (const [cur, id] of Object.entries(asMap(asMap(asMap(settings?.channel_accounts)[ch])[kind]))) {
        if (idOf(id) == null || validAccount(accounts, id, cur)) continue
        if (!acked(acks, `invalid:${ch}:${kind}:${cur}`, id)) pending.push({ kind, cur, id: String(id) })
      }
    }
    if (pending.length) {
      issues.push({
        id: `channel-invalid-${ch}`,
        channel: ch,
        title: `La caja elegida para ${CHANNEL_LABEL[ch]} ya no está disponible`,
        lines: pending.map((b) => `${b.kind === 'cash' ? 'Efectivo' : 'Transferencia'} en ${b.cur}: la caja está inactiva, eliminada o es de otra moneda; se usa una automática.`),
        to: CAJAS_PATH,
        actionLabel: 'Elegir caja',
        acks: Object.fromEntries(pending.map((b) => [`invalid:${ch}:${b.kind}:${b.cur}`, b.id])),
        currencies: pending.map((b) => b.cur),
      })
    }
  }

  // (d) Hay secciones pero algún canal no tiene una por defecto (sus ventas salen «Sin sección»).
  if (sectionsSupported && activeSections.length > 0) {
    const keys = new Set(activeSections.map((s) => s.key))
    const missing = ['tienda', 'mostrador'].filter((ch) => !keys.has(channelSections?.[ch]))
    if (missing.length && !acked(acks, 'sections:channels', missing.join(','))) {
      issues.push({
        id: 'sections-channel-missing',
        title: 'Hay secciones, pero falta una por defecto',
        lines: [`${missing.map((c) => CHANNEL_NAME[c]).join(' y ')}: sus ventas saldrán como «Sin sección» en los reportes.`],
        to: SECTIONS_PATH,
        actionLabel: 'Asignar sección',
        acks: { 'sections:channels': missing.join(',') },
        currencies: [],
      })
    }
  }

  return issues
}

/** Aviso del Mostrador al abrirlo (un solo aviso agrupado por canal), o null. */
export const mostradorNotice = (issues) => (issues || []).find((i) => i.id === 'mostrador-inherited') || null

/** Mezcla confirmaciones nuevas en las ya guardadas (para escribir en fx). */
export const mergeAcks = (current, add) => ({ ...(current || {}), ...(add || {}) })
