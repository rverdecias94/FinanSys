import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import * as webpush from 'jsr:@negrel/webpush@0.5.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-push-hook-secret',
}

type Body = {
  test?: boolean
  // 'plan_request' = aviso de solicitud de plan/renovación (trigger en plan_change_requests)
  kind?: string | null
  request_id?: string | null
  user_id?: string | null
  email?: string | null
  plan_id?: string | null
  source?: string | null
  // Database webhook / trigger payload
  type?: string
  table?: string
  record?: {
    user_id?: string
    plan_id?: string
    admin_new_user_notified_at?: string | null
  } | null
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function cleanSecret(value: string | undefined | null): string {
  return String(value || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '')
}

function b64UrlToBytes(input: string): Uint8Array {
  const cleaned = cleanSecret(input)
  const padded = cleaned + '='.repeat((4 - (cleaned.length % 4)) % 4)
  const b64 = padded.replace(/-/g, '+').replace(/_/g, '/')
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToB64Url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function vapidKeysFromBase64(publicKey: string, privateKey: string) {
  const pub = b64UrlToBytes(publicKey)
  const priv = b64UrlToBytes(privateKey)
  if (pub.length !== 65 || pub[0] !== 4) {
    throw new Error(
      `VAPID_PUBLIC_KEY inválida (bytes=${pub.length}, first=${pub[0] ?? 'n/a'}). Revisa el secreto en Dashboard (sin comillas).`,
    )
  }
  if (priv.length !== 32) {
    throw new Error(
      `VAPID_PRIVATE_KEY inválida (bytes=${priv.length}, se esperaban 32). Revisa el secreto en Dashboard.`,
    )
  }
  const x = bytesToB64Url(pub.slice(1, 33))
  const y = bytesToB64Url(pub.slice(33, 65))
  const d = bytesToB64Url(priv)

  return await webpush.importVapidKeys({
    publicKey: { kty: 'EC', crv: 'P-256', x, y, ext: true, key_ops: ['verify'] },
    privateKey: { kty: 'EC', crv: 'P-256', x, y, d, ext: true, key_ops: ['sign'] },
  })
}

async function loadVapidKeys() {
  const jwkText = String(Deno.env.get('VAPID_JWK_JSON') || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^['"]/, '')
    .replace(/['"]$/, '')
  if (jwkText) {
    try {
      return await webpush.importVapidKeys(JSON.parse(jwkText))
    } catch (err) {
      throw new Error(
        `VAPID_JWK_JSON inválido: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  const publicKey = cleanSecret(Deno.env.get('VAPID_PUBLIC_KEY'))
  const privateKey = cleanSecret(Deno.env.get('VAPID_PRIVATE_KEY'))
  if (!publicKey || !privateKey) {
    throw new Error('Faltan secretos VAPID (VAPID_JWK_JSON o VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY).')
  }
  return await vapidKeysFromBase64(publicKey, privateKey)
}

function hookSecretOk(req: Request): boolean {
  const expected = cleanSecret(Deno.env.get('PUSH_HOOK_SECRET'))
  if (!expected) return false
  const got = cleanSecret(req.headers.get('x-push-hook-secret'))
  return Boolean(got) && got === expected
}

const PLAN_NAMES: Record<string, string> = {
  free: 'Plan Inicial',
  premium: 'Plan Negocio',
  ultra: 'Plan Élite',
}
const CYCLE_NAMES: Record<string, string> = {
  monthly: 'mensual',
  quarterly: 'trimestral',
  semiannual: 'semestral',
  annual: 'anual',
}

// Envía el payload a todos los dispositivos de los system_admins.
async function pushToAdmins(
  adminClient: ReturnType<typeof createClient>,
  payload: string,
) {
  const { data: admins, error: adminsErr } = await adminClient
    .from('system_admins')
    .select('user_id')
  if (adminsErr) return { error: adminsErr.message }

  const adminIds = (admins || []).map((a: { user_id: string }) => a.user_id).filter(Boolean)
  if (adminIds.length === 0) return { sent: 0, reason: 'no_admins' }

  const { data: subs, error: pushErr } = await adminClient
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, user_id')
    .in('user_id', adminIds)
  if (pushErr) return { error: pushErr.message }
  if (!subs?.length) return { sent: 0, reason: 'no_push_subscriptions' }

  const vapidKeys = await loadVapidKeys()
  const appServer = await webpush.ApplicationServer.new({
    contactInformation: Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@gestia.app',
    vapidKeys,
  })

  let sent = 0
  const failures: Array<{ id: string; error: string }> = []
  for (const row of subs) {
    try {
      const subscriber = appServer.subscribe({
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      })
      await subscriber.pushTextMessage(payload, {
        ttl: 60 * 60 * 12,
        urgency: webpush.Urgency.High,
      })
      sent += 1
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      failures.push({ id: row.id, error: message })
      const gone =
        (err instanceof webpush.PushMessageError && err.isGone()) ||
        /410|gone|unsubscribed/i.test(message)
      if (gone) {
        await adminClient.from('push_subscriptions').delete().eq('id', row.id)
      }
    }
  }
  return { sent, devices: subs.length, failures: failures.length ? failures : undefined }
}

// Aviso de solicitud de plan / renovación (solo desde el trigger de BD).
async function handlePlanRequest(
  adminClient: ReturnType<typeof createClient>,
  requestId: string,
) {
  const { data: req, error: reqErr } = await adminClient
    .from('plan_change_requests')
    .select(
      'id, business_id, requested_plan_id, current_plan_id, billing_cycle, requested_amount, contact_name, contact_email, status, admin_notified_at',
    )
    .eq('id', requestId)
    .maybeSingle()
  if (reqErr) return json({ error: reqErr.message }, 400)
  if (!req) return json({ skipped: true, reason: 'request_not_found' }, 200)
  if (req.status !== 'pending') return json({ skipped: true, reason: 'not_pending' }, 200)
  if (req.admin_notified_at) return json({ skipped: true, reason: 'already_notified' }, 200)

  const { data: marked, error: markErr } = await adminClient
    .from('plan_change_requests')
    .update({ admin_notified_at: new Date().toISOString() })
    .eq('id', requestId)
    .is('admin_notified_at', null)
    .select('id')
  if (markErr) return json({ error: markErr.message }, 400)
  if (!marked?.length) return json({ skipped: true, reason: 'already_notified' }, 200)

  const { data: settings } = await adminClient
    .from('business_settings')
    .select('company')
    .eq('user_id', req.business_id)
    .maybeSingle()
  const company = (settings?.company || {}) as { tradeName?: string; legalName?: string }
  const businessName =
    String(company.tradeName || company.legalName || '').trim() ||
    req.contact_name ||
    req.contact_email ||
    'Un negocio'

  const isRenewal = req.requested_plan_id === req.current_plan_id
  const planName = PLAN_NAMES[req.requested_plan_id] || req.requested_plan_id
  const cycle = CYCLE_NAMES[req.billing_cycle] || req.billing_cycle || ''
  const amount =
    req.requested_amount != null ? ` · ${Number(req.requested_amount).toFixed(2)} USD` : ''

  const payload = JSON.stringify({
    title: isRenewal ? 'Gestia · solicitud de pago' : 'Gestia · solicitud de plan',
    body: `${businessName} ${isRenewal ? 'quiere renovar' : 'solicita'} ${planName}${cycle ? ` (${cycle})` : ''}${amount}`,
    url: '/admin/planes',
    tag: `gestia-admin-plan-request-${req.id}`,
    data: { request_id: req.id, business_id: req.business_id, is_renewal: isRenewal },
  })

  const result = await pushToAdmins(adminClient, payload)
  if ('error' in result && result.error) return json({ error: result.error }, 400)
  return json({ ok: true, kind: 'plan_request', ...result })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ error: 'Supabase env incompleto en la Edge Function' }, 500)
    }

    const authHeader = req.headers.get('Authorization') || ''
    const fromHook = hookSecretOk(req)
    const adminClient = createClient(supabaseUrl, serviceKey)
    const body = (await req.json().catch(() => ({}))) as Body

    let user: { id: string; email?: string | null } | null = null
    if (!fromHook) {
      const userClient = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      })
      const {
        data: { user: authUser },
        error: userError,
      } = await userClient.auth.getUser()
      if (userError || !authUser) {
        return json({ error: 'No autenticado' }, 401)
      }
      user = authUser

      if (body.test === true) {
        const { data: isAdmin, error: adminErr } = await userClient.rpc('is_system_admin')
        if (adminErr) return json({ error: adminErr.message }, 400)
        if (!isAdmin) return json({ error: 'Solo system admin puede enviar pruebas' }, 403)
      }
    }

    if (body.kind === 'plan_request') {
      // Solo el trigger de BD (con secreto) puede pedir este aviso.
      if (!fromHook) return json({ error: 'No autorizado' }, 403)
      if (!body.request_id) return json({ error: 'Falta request_id' }, 400)
      return await handlePlanRequest(adminClient, body.request_id)
    }

    const isTest = body.test === true && !fromHook

    // Payload de trigger/webhook: { type, table, record }
    if (body.record?.user_id && !body.user_id) {
      body.user_id = body.record.user_id
      body.plan_id = body.record.plan_id || body.plan_id
      body.source = body.source || 'db_webhook'
    }

    let targetUserId = body.user_id || user?.id || ''
    let targetEmail = body.email || user?.email || ''
    let planId = body.plan_id || 'free'

    if (!targetUserId) {
      return json({ error: 'Falta user_id' }, 400)
    }

    if (!isTest) {
      if (!fromHook && user) {
        const userClient = createClient(supabaseUrl, anonKey, {
          global: { headers: { Authorization: authHeader } },
        })
        const { data: callerIsAdmin } = await userClient.rpc('is_system_admin')
        if (!callerIsAdmin && targetUserId !== user.id) {
          return json({ error: 'No autorizado' }, 403)
        }
        if (!callerIsAdmin) {
          targetUserId = user.id
          targetEmail = user.email || targetEmail
        }
      }

      const { data: sub, error: subErr } = await adminClient
        .from('subscriptions')
        .select('user_id, plan_id, admin_new_user_notified_at, created_at')
        .eq('user_id', targetUserId)
        .maybeSingle()

      if (subErr) return json({ error: subErr.message }, 400)
      if (!sub) return json({ error: 'Suscripción no encontrada', skipped: true }, 200)
      if (sub.plan_id !== 'free') {
        return json({ skipped: true, reason: 'not_free' }, 200)
      }
      planId = 'free'
      if (sub.admin_new_user_notified_at) {
        return json({ skipped: true, reason: 'already_notified' }, 200)
      }

      const { data: marked, error: markErr } = await adminClient
        .from('subscriptions')
        .update({ admin_new_user_notified_at: new Date().toISOString() })
        .eq('user_id', targetUserId)
        .is('admin_new_user_notified_at', null)
        .select('user_id')
      if (markErr) return json({ error: markErr.message }, 400)
      if (!marked?.length) {
        return json({ skipped: true, reason: 'already_notified' }, 200)
      }

      if (!targetEmail) {
        const { data: authUser } = await adminClient.auth.admin.getUserById(targetUserId)
        targetEmail = authUser?.user?.email || ''
      }
    }

    const title = isTest ? 'Gestia · prueba' : 'Gestia · nuevo usuario'
    const bodyText = isTest
      ? 'Si ves esto, los avisos push del admin funcionan.'
      : `Nuevo usuario free: ${targetEmail || targetUserId}`

    const payload = JSON.stringify({
      title,
      body: bodyText,
      url: '/admin/planes',
      tag: isTest ? 'gestia-admin-test' : 'gestia-admin-new-user',
      data: {
        user_id: targetUserId,
        email: targetEmail,
        plan_id: planId,
        test: isTest,
      },
    })

    const result = await pushToAdmins(adminClient, payload)
    if ('error' in result && result.error) return json({ error: result.error }, 400)

    return json({
      ok: true,
      test: isTest,
      ...result,
      source: fromHook ? 'hook' : body.source || 'client',
      email: targetEmail || null,
    })
  } catch (err) {
    console.error('notify-admin-new-user error', err)
    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})
