-- Métricas de negocios para el super admin (solo conteos y fechas, NUNCA importes ni datos de clientes).
-- Solo ejecutable por un system_admin (misma compuerta que admin_list_businesses).
-- Devuelve: resumen global + una fila por negocio titular (se excluyen superadmins y miembros de equipo).
-- Idempotente (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION public.admin_business_metrics()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET row_security TO 'off'
AS $function$
DECLARE
  v_result json;
  v_since30 timestamptz := now() - interval '30 days';
  v_month_start date := date_trunc('month', now())::date;
BEGIN
  IF NOT public.is_system_admin() THEN
    RAISE EXCEPTION 'Solo un administrador del sistema' USING ERRCODE = 'P0001';
  END IF;

  WITH owners AS (
    SELECT s.user_id AS business_id, u.email, s.plan_id, s.status, s.billing_cycle,
           s.current_period_end, s.created_at,
           public.get_payment_state(s.plan_id, s.status, s.current_period_end) AS payment_state,
           COALESCE((SELECT acc.status FROM public.account_status acc WHERE acc.user_id = s.user_id), 'active') AS account_status
    FROM public.subscriptions s
    LEFT JOIN auth.users u ON u.id = s.user_id
    WHERE NOT EXISTS (SELECT 1 FROM public.system_admins sa WHERE sa.user_id = s.user_id)
      AND NOT EXISTS (SELECT 1 FROM public.team_members m WHERE m.member_id = s.user_id AND m.status = 'active')
  ),
  rows AS (
    SELECT o.*,
      pl.limits AS plan_limits,
      pl.pricing AS plan_pricing,
      (SELECT count(*) FROM public.transactions t WHERE t.user_id = o.business_id) AS tx_total,
      (SELECT count(*) FROM public.transactions t WHERE t.user_id = o.business_id AND t.date::date >= v_month_start) AS tx_month,
      (SELECT count(*) FROM public.transactions t WHERE t.user_id = o.business_id AND t.date::date >= (v_since30)::date) AS tx_30d,
      (SELECT count(*) FROM public.products p WHERE p.user_id = o.business_id AND COALESCE(p.is_prepared,false) = false) AS products,
      (SELECT count(*) FROM public.products p WHERE p.user_id = o.business_id AND COALESCE(p.is_prepared,false) = true) AS prepared_products,
      (SELECT count(*) FROM public.movements m WHERE m.user_id = o.business_id AND m.created_at >= v_since30) AS movements_30d,
      (SELECT count(*) FROM public.sale_items si WHERE si.user_id = o.business_id AND si.created_at >= v_since30) AS sales_30d,
      (SELECT count(*) FROM public.catalog_orders co WHERE co.business_id = o.business_id AND co.created_at >= v_since30) AS orders_30d,
      (SELECT count(*) FROM public.catalog_orders co WHERE co.business_id = o.business_id AND co.status = 'accepted' AND co.created_at >= v_since30) AS orders_accepted_30d,
      (SELECT count(*) FROM public.team_members tm WHERE tm.owner_id = o.business_id AND tm.status = 'active') AS members,
      COALESCE((SELECT bs.store_enabled FROM public.business_settings bs WHERE bs.user_id = o.business_id), false) AS store_enabled,
      GREATEST(
        (SELECT max(a.created_at) FROM public.audit_logs a WHERE COALESCE(a.business_id, a.user_id) = o.business_id),
        (SELECT max(m.created_at) FROM public.movements m WHERE m.user_id = o.business_id),
        (SELECT max(si.created_at) FROM public.sale_items si WHERE si.user_id = o.business_id),
        (SELECT max(co.updated_at) FROM public.catalog_orders co WHERE co.business_id = o.business_id),
        (SELECT max(p.updated_at) FROM public.products p WHERE p.user_id = o.business_id),
        (SELECT max(t.date)::timestamptz FROM public.transactions t WHERE t.user_id = o.business_id)
      ) AS last_activity,
      (SELECT max(pp.paid_at) FROM public.payments pp WHERE pp.business_id = o.business_id AND pp.status = 'paid') AS last_paid_at,
      (SELECT count(*) FROM public.plan_change_requests r WHERE r.business_id = o.business_id AND r.status = 'pending') AS pending_requests
    FROM owners o
    LEFT JOIN public.plans pl ON pl.id = o.plan_id
  )
  SELECT json_build_object(
    'generated_at', now(),
    'businesses', COALESCE((
      SELECT json_agg(json_build_object(
        'business_id', r.business_id,
        'email', r.email,
        'plan_id', r.plan_id,
        'status', r.status,
        'billing_cycle', r.billing_cycle,
        'payment_state', r.payment_state,
        'account_status', r.account_status,
        'created_at', r.created_at,
        'current_period_end', r.current_period_end,
        'last_activity', r.last_activity,
        'last_paid_at', r.last_paid_at,
        'tx_total', r.tx_total,
        'tx_month', r.tx_month,
        'tx_30d', r.tx_30d,
        'tx_limit', NULLIF((r.plan_limits->>'monthly_transactions')::int, 0),
        'products', r.products,
        'products_limit', NULLIF((r.plan_limits->>'products')::int, 0),
        'prepared_products', r.prepared_products,
        'movements_30d', r.movements_30d,
        'sales_30d', r.sales_30d,
        'orders_30d', r.orders_30d,
        'orders_accepted_30d', r.orders_accepted_30d,
        'members', r.members,
        'store_enabled', r.store_enabled,
        'pending_requests', r.pending_requests,
        'monthly_usd', CASE
            WHEN r.plan_id IN ('premium','ultra') AND r.account_status = 'active' AND r.status = 'active'
              THEN CASE WHEN r.billing_cycle = 'annual'
                        THEN COALESCE((r.plan_pricing->>'annual')::numeric / 12, 0)
                        ELSE COALESCE((r.plan_pricing->>'monthly')::numeric, 0) END
            ELSE 0 END
      ) ORDER BY r.created_at DESC) FROM rows r
    ), '[]'::json),
    'signups_by_week', COALESCE((
      SELECT json_agg(json_build_object('week', w.week, 'count', w.n) ORDER BY w.week)
      FROM (
        SELECT date_trunc('week', created_at)::date AS week, count(*) AS n
        FROM owners WHERE created_at >= now() - interval '8 weeks' GROUP BY 1
      ) w
    ), '[]'::json),
    'requests_pending', (SELECT count(*) FROM public.plan_change_requests WHERE status = 'pending')
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_business_metrics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_business_metrics() TO authenticated;

NOTIFY pgrst, 'reload schema';
