import { useCallback, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import PropTypes from 'prop-types'
import { Bell, Check, Copy, ExternalLink, Store } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import {
  getCatalogSettings,
  listCatalogOrders,
  saveCatalogSettings,
  setCatalogOrderStatus,
} from '@/services/publicCatalog'
import { createTransaction } from '@/services/finanzas'
import { supabase } from '@/config/supabase'
import { formatCatalogPrice, isValidCatalogSlug, slugifyCatalogName } from '@/utils/publicCatalog'
import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'

const supportsNotifications = typeof Notification !== 'undefined'

const ORDER_STATUS = {
  pending: { label: 'Pendiente', variant: 'outline' },
  accepted: { label: 'Aceptada', variant: 'secondary' },
  rejected: { label: 'No aceptada', variant: 'destructive' },
}

export function PublicCatalogSettingsSection({ isOwner, businessId, suggestedName = '' }) {
  const queryClient = useQueryClient()
  const settingsKey = ['public-catalog-settings', businessId]
  const ordersKey = ['catalog-orders', businessId]
  const [enabled, setEnabled] = useState(false)
  const [slug, setSlug] = useState('')
  const [notifPermission, setNotifPermission] = useState(
    supportsNotifications ? Notification.permission : 'denied'
  )

  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => getCatalogSettings(businessId),
    enabled: Boolean(isOwner && businessId),
  })

  const ordersQuery = useQuery({
    queryKey: ordersKey,
    queryFn: () => listCatalogOrders(businessId),
    enabled: Boolean(isOwner && businessId),
  })

  useEffect(() => {
    if (!settingsQuery.data) return
    setEnabled(settingsQuery.data.catalog_enabled === true)
    setSlug(settingsQuery.data.catalog_slug || '')
  }, [settingsQuery.data])

  const savedEnabled = settingsQuery.data?.catalog_enabled === true
  const savedSlug = settingsQuery.data?.catalog_slug || ''
  const isDirty = enabled !== savedEnabled || slug !== savedSlug
  const slugIsValid = slug === '' || isValidCatalogSlug(slug)
  const pageUrl = useMemo(
    () => savedEnabled && savedSlug ? `${window.location.origin}/catalogo/${savedSlug}` : '',
    [savedEnabled, savedSlug],
  )

  // Realtime: detecta nuevas solicitudes sin recargar la página
  useEffect(() => {
    if (!isOwner || !businessId || !savedEnabled) return
    const channel = supabase
      .channel(`catalog-orders-${businessId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'catalog_orders', filter: `business_id=eq.${businessId}` },
        (payload) => {
          queryClient.invalidateQueries({ queryKey: ['catalog-orders', businessId] })
          const name = payload.new?.customer_name || 'Un cliente'
          if (supportsNotifications && Notification.permission === 'granted') {
            new Notification('Nueva solicitud de catálogo', { body: `${name} quiere hacer un pedido` })
          } else {
            notify.info('Nueva solicitud recibida', { description: name })
          }
        }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [isOwner, businessId, savedEnabled, queryClient])

  const requestNotifPermission = useCallback(async () => {
    if (!supportsNotifications) return
    const perm = await Notification.requestPermission()
    setNotifPermission(perm)
    if (perm === 'granted') notify.success('Notificaciones del navegador activadas')
  }, [])

  const saveMutation = useMutation({
    mutationFn: () => saveCatalogSettings({
      businessId,
      enabled,
      slug: slug.trim().toLowerCase(),
    }),
    onSuccess: (data) => {
      queryClient.setQueryData(settingsKey, data)
      notify.success(data.catalog_enabled ? 'Catálogo publicado' : 'Catálogo actualizado')
    },
    onError: (error) => {
      if (error?.code === '23505') {
        notify.error('Ese enlace ya está en uso', { description: 'Prueba con otro nombre para el catálogo.' })
        return
      }
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }) => setCatalogOrderStatus(orderId, status),
    onSuccess: async (_, { orderId, status }) => {
      if (status === 'accepted') {
        const orders = queryClient.getQueryData(ordersKey) || []
        const order = orders.find((o) => o.id === orderId)
        if (order?.items?.length) {
          const byCurrency = {}
          for (const item of order.items) {
            const total = Number(item.unit_price) * Number(item.quantity)
            byCurrency[item.currency] = (byCurrency[item.currency] || 0) + total
          }
          const today = new Date().toISOString().slice(0, 10)
          for (const [currency, amount] of Object.entries(byCurrency)) {
            try {
              await createTransaction({
                date: today,
                amount,
                currency,
                category: 'Ventas',
                description: `Venta por catálogo: ${order.customer_name}`,
                type: 'income',
                status: 'paid',
                payment_method: 'Efectivo',
              }, businessId, businessId)
            } catch (err) {
              notify.error('Solicitud aceptada, pero no se pudo registrar en Finanzas', {
                description: getSupabaseErrorMessage(err),
              })
            }
          }
          notify.success('Solicitud aceptada · Venta registrada en Finanzas')
        } else {
          notify.success('Solicitud aceptada')
        }
      } else {
        notify.success('Solicitud marcada como no aceptada')
      }
      queryClient.invalidateQueries({ queryKey: ordersKey })
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  if (!isOwner) return null

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl)
      notify.success('Enlace copiado')
    } catch {
      notify.error('No se pudo copiar el enlace', { description: 'Selecciona y copia la dirección mostrada.' })
    }
  }

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Store className="h-5 w-5" aria-hidden="true" />
            Catálogo público
          </CardTitle>
          <CardDescription>
            Comparte productos, precios y existencias orientativas. Cada pedido llega como solicitud manual.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="catalog-enabled">Publicar catálogo</Label>
              <p className="text-sm text-muted-foreground">
                El público podrá ver solo productos habilitados para la venta.
              </p>
            </div>
            <Switch
              id="catalog-enabled"
              checked={enabled}
              disabled={settingsQuery.isLoading || settingsQuery.isError}
              onCheckedChange={(checked) => {
                if (checked && !slug) setSlug(slugifyCatalogName(suggestedName))
                setEnabled(checked)
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="catalog-slug">Enlace del catálogo</Label>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <div className="min-w-0 flex-1">
                <Input
                  id="catalog-slug"
                  value={slug}
                  maxLength={50}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="nombre-de-tu-negocio"
                  onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                  aria-invalid={!slugIsValid}
                  disabled={settingsQuery.isLoading || settingsQuery.isError}
                />
              </div>
              <Button
                onClick={() => saveMutation.mutate()}
                loading={saveMutation.isPending}
                disabled={
                  settingsQuery.isLoading
                  || settingsQuery.isError
                  || saveMutation.isPending
                  || !isDirty
                  || !slugIsValid
                  || (enabled && !slug)
                }
              >
                Guardar catálogo
              </Button>
            </div>
            {settingsQuery.isError && (
              <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
                <p className="text-sm text-destructive">No se pudo cargar la configuración del catálogo.</p>
                <Button variant="outline" size="sm" onClick={() => settingsQuery.refetch()}>
                  Reintentar
                </Button>
              </div>
            )}
            {!slugIsValid && (
              <p className="text-sm text-destructive">
                Usa letras minúsculas, números y guiones; no empieces ni termines con guion.
              </p>
            )}
            {pageUrl && (
              <div className="flex min-w-0 flex-col gap-2 rounded-md bg-muted/40 p-3 sm:flex-row sm:items-center sm:justify-between">
                <a
                  className="min-w-0 break-all text-sm font-medium text-primary underline-offset-4 hover:underline"
                  href={pageUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {pageUrl}
                </a>
                <div className="flex shrink-0 gap-2">
                  <Button variant="outline" size="sm" onClick={copyLink}>
                    <Copy className="mr-2 h-4 w-4" aria-hidden="true" />
                    Copiar
                  </Button>
                  <Button variant="outline" size="icon" asChild aria-label="Abrir catálogo público">
                    <a href={pageUrl} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-4 w-4" aria-hidden="true" />
                    </a>
                  </Button>
                </div>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Aceptar una solicitud registra automáticamente la venta en Finanzas. No descuenta stock ni genera cobro.
            </p>
          </div>

          {savedEnabled && supportsNotifications && notifPermission !== 'granted' && (
            <div className="flex items-start justify-between gap-4 rounded-md border border-dashed p-3">
              <div className="min-w-0 space-y-0.5">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Notificaciones del navegador
                </p>
                <p className="text-xs text-muted-foreground">
                  {notifPermission === 'denied'
                    ? 'Bloqueadas en este navegador. Actívalas desde la configuración del sitio.'
                    : 'Recibe una alerta cuando llegue una solicitud, aunque esta pestaña no esté activa.'}
                </p>
              </div>
              {notifPermission !== 'denied' && (
                <Button size="sm" variant="outline" className="shrink-0" onClick={requestNotifPermission}>
                  Activar
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>Solicitudes recibidas</CardTitle>
            <Badge variant="outline">Últimas 50</Badge>
          </div>
          <CardDescription>
            Al aceptar se crea automáticamente un ingreso en Finanzas. No modifica existencias ni genera cobro.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {ordersQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando solicitudes…</p>
          ) : ordersQuery.isError ? (
            <div className="space-y-2">
              <p className="text-sm text-destructive">No se pudieron cargar las solicitudes.</p>
              <Button variant="outline" size="sm" onClick={() => ordersQuery.refetch()}>
                Reintentar
              </Button>
            </div>
          ) : ordersQuery.data?.length ? (
            <div className="divide-y">
              {ordersQuery.data.map((order) => {
                const status = ORDER_STATUS[order.status] || ORDER_STATUS.pending
                const isPending = statusMutation.isPending
                return (
                  <article key={order.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="break-words font-medium">{order.customer_name}</h3>
                        <p className="break-all text-sm text-muted-foreground">{order.customer_contact}</p>
                        <p className="text-xs text-muted-foreground">
                          {new Date(order.created_at).toLocaleString('es-CU')}
                        </p>
                      </div>
                      <Badge variant={status.variant}>{status.label}</Badge>
                    </div>

                    <ul className="space-y-1 text-sm">
                      {order.items.map((item, index) => (
                        <li key={`${order.id}-${index}`} className="flex flex-wrap justify-between gap-x-3">
                          <span className="min-w-0 break-words">
                            {item.quantity} {Number(item.quantity) === 1
                              ? stockUnitShort(item.stock_unit)
                              : stockUnitPlural(item.stock_unit)} · {item.product_name}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatCatalogPrice(item.unit_price * item.quantity, item.currency)}
                          </span>
                        </li>
                      ))}
                    </ul>

                    {order.notes && (
                      <p className="whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-sm">
                        {order.notes}
                      </p>
                    )}

                    {order.status === 'pending' && (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          size="sm"
                          className="sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id
                            && statusMutation.variables?.status === 'accepted'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'accepted' })}
                        >
                          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                          Aceptar solicitud
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id
                            && statusMutation.variables?.status === 'rejected'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'rejected' })}
                        >
                          No aceptar
                        </Button>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Aún no hay solicitudes. Cuando alguien envíe un pedido, aparecerá aquí.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

PublicCatalogSettingsSection.propTypes = {
  isOwner: PropTypes.bool.isRequired,
  businessId: PropTypes.string,
  suggestedName: PropTypes.string,
}
