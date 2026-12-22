// Tasas de El Toque (CUP por 1 unidad de cada moneda), con caché diaria compartida.
// Flujo: usuario autenticado -> ¿hay fila de hoy en eltoque_rates_cache? sí: se devuelve
// sin tocar la API; no: se pide a El Toque, se guarda y se devuelve.
// Secreto requerido: ELTOQUE_API_KEY (la clave nunca llega al navegador).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

// Código de El Toque -> código de moneda de la app.
const CODE_MAP: Record<string, string> = {
  USD: 'USD',
  ECU: 'EUR',
  MLC: 'MLC',
  USDT_TRC20: 'USDT',
  BTC: 'BTC',
  TRX: 'TRX',
}

function cubaToday(): string {
  // en-CA => YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Havana' }).format(new Date())
}

function pad(n: unknown) {
  return String(n ?? 0).padStart(2, '0')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const url = Deno.env.get('SUPABASE_URL')!
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!

  // Solo usuarios con sesión.
  const authHeader = req.headers.get('Authorization') || ''
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } })
  const { data: userData, error: userErr } = await userClient.auth.getUser()
  if (userErr || !userData?.user) return json({ error: 'No autorizado' }, 401)

  const admin = createClient(url, serviceKey)
  const today = cubaToday()

  const { data: cached } = await admin
    .from('eltoque_rates_cache')
    .select('day, rates, source_date, source_time, fetched_at')
    .eq('day', today)
    .maybeSingle()

  if (cached) {
    return json({ ok: true, source: 'cache', day: cached.day, rates: cached.rates,
      source_date: cached.source_date, source_time: cached.source_time, fetched_at: cached.fetched_at })
  }

  const apiKey = (Deno.env.get('ELTOQUE_API_KEY') || '').trim()
  let failure = apiKey ? '' : 'Falta configurar ELTOQUE_API_KEY'

  if (apiKey) {
    try {
      const res = await fetch('https://tasas.eltoque.com/v1/trmi', {
        headers: { Authorization: `Bearer ${apiKey}`, accept: '*/*' },
        signal: AbortSignal.timeout(15000),
      })
      if (!res.ok) throw new Error(`El Toque respondió ${res.status}`)
      const body = await res.json()
      const rates: Record<string, number> = {}
      for (const [k, v] of Object.entries(body?.tasas || {})) {
        const code = CODE_MAP[k]
        const n = Number(v)
        if (code && Number.isFinite(n) && n > 0) rates[code] = n
      }
      if (Object.keys(rates).length === 0) throw new Error('Respuesta sin tasas')

      const row = {
        day: today,
        rates,
        source_date: body?.date ?? null,
        source_time: `${pad(body?.hour)}:${pad(body?.minutes)}:${pad(body?.seconds)}`,
        fetched_at: new Date().toISOString(),
      }
      const { error: upErr } = await admin.from('eltoque_rates_cache').upsert(row, { onConflict: 'day' })
      if (upErr) console.error('cache upsert', upErr.message)
      return json({ ok: true, source: 'api', ...row })
    } catch (e) {
      failure = e instanceof Error ? e.message : 'Error consultando El Toque'
      console.error('eltoque', failure)
    }
  }

  // Sin API: la última tasa guardada (de un día anterior) como respaldo, marcada como vieja.
  const { data: last } = await admin
    .from('eltoque_rates_cache')
    .select('day, rates, source_date, source_time, fetched_at')
    .order('day', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (last) {
    return json({ ok: true, source: 'stale', stale: true, error: failure, ...last })
  }
  return json({ ok: false, error: failure || 'No hay tasas disponibles' }, 502)
})
