/* eslint-disable react/prop-types */
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Loader2, UserMinus, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { MoneyList, StatusBadge, WhatsappButton } from '@/components/clientes/CustomerParts'
import { getCustomerDetail } from '@/services/customers'
import { parseCalendarDate } from '@/utils/calendarDate'
import { formatPhoneKey } from '@/utils/phoneCu'
import { folioShortNumber } from '@/utils/posReceipt'
import { formatStoreQty } from '@/utils/storeStock'

const formatDay = (ymd) => parseCalendarDate(ymd)
  ?.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' }) || '—'

function purchaseTitle(p) {
  if (p.source === 'web') return `Sitio Web${p.order_number ? ` · pedido #${p.order_number}` : ''}`
  if (p.source === 'mostrador') return `Mostrador${p.folio ? ` · venta ${folioShortNumber(p.folio)}` : ''}`
  return 'Venta anotada en Finanzas'
}

function Fact({ label, children }) {
  return (
    <div className="min-w-0 rounded-lg border bg-muted/30 p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-semibold">{children}</dd>
    </div>
  )
}

function Section({ title, children }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  )
}

export default function CustomerSheet({ customer, businessId, currency, whatsappUrl, onClose, onSave, onHide }) {
  const detailQuery = useQuery({
    queryKey: ['customers', 'detail', businessId, customer?.key],
    queryFn: () => getCustomerDetail(customer.key),
    enabled: Boolean(customer),
    staleTime: 60_000,
    meta: { silent: true },
  })
  if (!customer) return null

  const detail = detailQuery.data
  const otherNames = (detail?.names || []).filter((n) => n.trim().toLowerCase() !== customer.name.trim().toLowerCase())
  const hasDebt = Object.keys(customer.debt || {}).length > 0

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="md" className="grid-cols-[minmax(0,1fr)]">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="break-words">{customer.name}</DialogTitle>
          <DialogDescription>
            {customer.phone ? formatPhoneKey(customer.phone) : 'Sin teléfono guardado'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2 rounded-lg border p-3">
          <StatusBadge code={customer.status.code} />
          <p className="text-sm">{customer.status.reason}</p>
          {otherNames.length > 0 && (
            <p className="break-words text-xs text-muted-foreground">También aparece como: {otherNames.join(', ')}.</p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-2">
          <Fact label="Total comprado"><MoneyList totals={customer.totals} first={currency} className="flex-col" /></Fact>
          <Fact label="Compras">{customer.purchases}</Fact>
          <Fact label="Primera compra">{formatDay(customer.first)}</Fact>
          <Fact label="Última compra">{formatDay(customer.last)}</Fact>
        </dl>

        {hasDebt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
            <span className="flex flex-wrap items-center gap-x-2">
              Te debe <MoneyList totals={customer.debt} first={currency} itemClassName="text-foreground" />
            </span>
            <Link to="/cuentas" className="font-medium text-foreground underline underline-offset-2">Ver por cobrar</Link>
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row">
          <WhatsappButton url={whatsappUrl} className="w-full sm:flex-1" />
          {!customer.contact_id && (
            <Button type="button" variant="outline" size="sm" className="w-full gap-1.5 sm:flex-1" onClick={() => onSave(customer)}>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Guardar en Contactos
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="w-full gap-1.5 text-muted-foreground sm:flex-1" onClick={() => onHide(customer)}>
            <UserMinus className="h-4 w-4" aria-hidden="true" />
            Quitar de la lista
          </Button>
        </div>

        {detailQuery.isLoading ? (
          <div className="flex h-24 items-center justify-center" role="status" aria-label="Cargando sus compras">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        ) : !detail ? (
          <div className="space-y-2 rounded-md bg-muted/40 px-4 py-4 text-center text-sm text-muted-foreground">
            <p>No se pudieron cargar sus compras.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => detailQuery.refetch()}>Reintentar</Button>
          </div>
        ) : (
          <>
            {detail.top_products.length > 0 && (
              <Section title="Lo que más pide">
                <ul className="divide-y rounded-lg border">
                  {detail.top_products.map((p) => (
                    <li key={p.name} className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm">
                      <span className="min-w-0 break-words">{p.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatStoreQty(p.qty, p)} en {p.purchases === 1 ? '1 compra' : `${p.purchases} compras`}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Section title="Sus compras">
              <ul className="space-y-2">
                {detail.purchases.map((p) => (
                  <li key={p.id} className="rounded-lg border p-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-sm font-medium">{formatDay(p.day)}</span>
                      <MoneyList totals={p.totals} first={currency} className="text-sm" />
                    </div>
                    <p className="text-xs text-muted-foreground">{purchaseTitle(p)}</p>
                    {(p.items.length > 0 || p.description) && (
                      <p className="mt-1 break-words text-sm">
                        {p.items.length > 0
                          ? p.items.map((i) => `${formatStoreQty(i.qty, i)} × ${i.name}`).join(', ')
                          : p.description}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
              {customer.purchases > detail.purchases.length && (
                <p className="text-xs text-muted-foreground">Se muestran las {detail.purchases.length} más recientes.</p>
              )}
            </Section>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
