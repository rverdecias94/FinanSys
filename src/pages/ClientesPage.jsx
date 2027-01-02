/* eslint-disable react/prop-types */
import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Crown, Loader2, Search, UserRoundCheck, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'
import { ContactModal } from '@/components/contactos/ContactModal'
import CustomerSheet from '@/components/clientes/CustomerSheet'
import LoyaltyTab from '@/components/clientes/LoyaltyTab'
import { MoneyList, StatusBadge, WhatsappButton } from '@/components/clientes/CustomerParts'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { createContact } from '@/services/contacts'
import { customersErrorKind, getCustomers, hideCustomer } from '@/services/customers'
import { notify } from '@/services/notifications'
import { isNetworkError } from '@/offline/isNetworkError'
import { serializeContactPayload } from '@/offline/mutationDefaults'
import { currenciesOf, customerWhatsappUrl, filterCustomers, lastSeenText } from '@/utils/customers'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { cn } from '@/lib/utils'

const FILTERS = [
  { key: 'all', label: 'Todos' },
  { key: 'lost', label: 'Dejaron de venir' },
  { key: 'new', label: 'Nuevos' },
]

const EMPTY_MESSAGE = {
  all: 'No hay clientes que coincidan con la búsqueda.',
  lost: 'Nadie ha dejado de venir. ¡Buena señal!',
  new: 'No hay clientes nuevos en los últimos 30 días.',
}

function ClientesUpsell() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <Crown className="h-10 w-10 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-2xl font-bold tracking-tight">Clientes: plan Élite</h2>
      <p className="mt-3 max-w-md text-muted-foreground">
        Mira quién te compra más, quién dejó de venir y escríbele por WhatsApp.
        Tus contactos siguen disponibles en Contactos con cualquier plan.
      </p>
      <Button className="mt-6" asChild>
        <a href="/cuenta/plan">Ver planes</a>
      </Button>
    </div>
  )
}

function Notice({ icon: Icon, children, onRetry }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-md bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">
      {Icon && <Icon className="h-6 w-6" aria-hidden="true" />}
      <p className="max-w-sm">{children}</p>
      {onRetry && <Button type="button" variant="outline" size="sm" onClick={onRetry}>Reintentar</Button>}
    </div>
  )
}

/** Clientes (Élite, solo titular): la lista se arma sola con las compras de la web, el Mostrador y Finanzas. */
export default function ClientesPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription, loading: planLoading } = useSubscription()
  const queryClient = useQueryClient()
  const isElite = subscription?.plan_id === 'ultra'
  const today = todayLocalIso()

  const [tab, setTab] = useState('list')
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [chosenCurrency, setCurrency] = useState(null)
  const [openKey, setOpenKey] = useState(null)
  const [toSave, setToSave] = useState(null)
  const [toHide, setToHide] = useState(null)

  const query = useQuery({
    queryKey: ['customers', 'summary', businessId],
    queryFn: getCustomers,
    enabled: Boolean(businessId && isOwner && isElite),
    staleTime: 60_000,
    refetchOnMount: 'always',
    retry: false,
    meta: { silent: true },
  })

  const customers = useMemo(() => query.data?.customers || [], [query.data])
  const businessName = query.data?.business_name || ''
  const currencies = useMemo(() => currenciesOf(customers), [customers])
  const currency = currencies.includes(chosenCurrency) ? chosenCurrency : currencies[0]
  const classified = useMemo(() => filterCustomers(customers, { currency, today }), [customers, currency, today])
  const rows = useMemo(
    () => filterCustomers(customers, { filter, currency, search, today }),
    [customers, filter, currency, search, today],
  )
  const countOf = (code) => classified.filter((c) => c.status.code === code).length
  const selected = classified.find((c) => c.key === openKey) || null

  // Estable entre renders: ContactModal reinicia el formulario si cambia el objeto.
  const contactDraft = useMemo(
    () => (toSave ? { name: toSave.name, kind: 'cliente', phone: toSave.phone ? `+${toSave.phone}` : '' } : null),
    [toSave],
  )

  const whatsappUrl = useCallback(
    (c) => customerWhatsappUrl(c, { businessName, lost: c.status.code === 'lost' }),
    [businessName],
  )

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['customers'] })
    queryClient.invalidateQueries({ queryKey: ['contacts'] })
  }
  const saveMutation = useMutation({
    mutationFn: (raw) => createContact(serializeContactPayload(raw), businessId, businessId),
    // createContact ya avisa de sus errores, salvo los de red.
    meta: { silentError: true },
    onSuccess: () => { setToSave(null); refresh() },
    onError: (e) => { if (isNetworkError(e)) notify.error('Sin conexión: no se pudo guardar el contacto.') },
  })
  const hideMutation = useMutation({
    mutationFn: (customer) => hideCustomer({ customer, businessId }),
    onSuccess: () => {
      notify.success('Ya no aparece en Clientes. Sus ventas no se tocaron.')
      setToHide(null)
      setOpenKey(null)
      refresh()
    },
  })

  // La lista ya está en memoria: ResponsiveListing solo rebana.
  const listQueryFn = useCallback(
    ({ page, pageSize }) => Promise.resolve({ data: rows.slice((page - 1) * pageSize, page * pageSize), count: rows.length }),
    [rows],
  )

  const renderItem = useCallback((c) => (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
      <button
        type="button"
        onClick={() => setOpenKey(c.key)}
        className="min-w-0 flex-1 space-y-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Ver la ficha de ${c.name}`}
      >
        <span className="flex min-w-0 items-start justify-between gap-2 sm:justify-start">
          <span className="min-w-0 break-words font-semibold">{c.name}</span>
          <StatusBadge code={c.status.code} />
        </span>
        <MoneyList totals={c.totals} first={currency} />
        <span className="block text-xs text-muted-foreground">
          {c.purchases === 1 ? '1 compra' : `${c.purchases} compras`} · última {lastSeenText(c.status.days)}
        </span>
      </button>
      <WhatsappButton url={whatsappUrl(c)} className="w-full sm:w-auto sm:shrink-0" />
    </div>
  ), [currency, whatsappUrl])

  if (!isOwner) {
    return (
      <div className="flex h-64 items-center justify-center px-4 text-center">
        <p className="text-muted-foreground">Solo el propietario puede ver los clientes del negocio.</p>
      </div>
    )
  }
  if (planLoading && !subscription) return null
  const errorKind = query.isError ? customersErrorKind(query.error) : null
  if (!isElite || errorKind === 'denied') return <ClientesUpsell />

  const unassigned = Number(query.data?.unassigned) || 0

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <UserRoundCheck className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Clientes
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Quién te compra más y quién dejó de venir. La lista se llena sola con las ventas que tienen cliente.
        </p>
      </div>

      <div role="tablist" aria-label="Secciones de clientes" className="flex flex-wrap gap-2">
        {[{ key: 'list', label: 'Lista' }, { key: 'loyalty', label: 'Fidelización' }].map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'inline-flex h-10 items-center rounded-full border px-4 text-sm font-medium transition-colors coarse:h-11',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              tab === t.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-foreground hover:bg-muted',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'loyalty' ? (
        <LoyaltyTab businessId={businessId} />
      ) : !query.data && query.fetchStatus === 'paused' ? (
        <Notice icon={WifiOff}>Clientes necesita conexión. Por seguridad, la lista no se guarda en este dispositivo.</Notice>
      ) : query.isLoading ? (
        <div className="flex h-40 items-center justify-center" role="status" aria-label="Cargando clientes">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : errorKind && !query.data ? (
        errorKind === 'missing'
          ? <Notice>Clientes aún no está activo en este negocio. Estará disponible muy pronto.</Notice>
          : <Notice onRetry={() => query.refetch()}>No se pudo cargar la lista de clientes.</Notice>
      ) : (
        <>
          {customers.length > 0 && (
            <div className="space-y-3">
              <div role="group" aria-label="Filtrar clientes" className="flex flex-wrap gap-2">
                {FILTERS.map((f) => {
                  const active = filter === f.key
                  const count = f.key === 'all' ? customers.length : countOf(f.key)
                  return (
                    <button
                      key={f.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFilter(f.key)}
                      className={cn(
                        'inline-flex h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors coarse:h-11',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        active ? 'border-primary bg-primary text-primary-foreground' : 'bg-card text-foreground hover:bg-muted',
                      )}
                    >
                      {f.label}
                      <span className="tabular-nums opacity-80">{count}</span>
                    </button>
                  )
                })}
              </div>
              <div className={cn('grid grid-cols-1 gap-2', currencies.length > 1 && 'sm:grid-cols-[minmax(0,1fr)_16rem]')}>
                <div className="relative min-w-0">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por nombre o teléfono…"
                    aria-label="Buscar cliente"
                    className="pl-9"
                    autoComplete="off"
                  />
                </div>
                {currencies.length > 1 && (
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger aria-label="Ordenar por lo comprado en">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {currencies.map((cur) => (
                        <SelectItem key={cur} value={cur}>Los que más compran en {cur}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            </div>
          )}

          <ResponsiveListing
            queryKey={['customers', 'list', businessId, query.dataUpdatedAt, today, filter, currency, search]}
            queryFn={listQueryFn}
            renderItem={renderItem}
            getItemKey={(c) => c.key}
            emptyIcon={UserRoundCheck}
            emptyMessage={customers.length > 0
              ? EMPTY_MESSAGE[search ? 'all' : filter]
              : 'Aún no hay clientes. Aparecerán solos cuando aceptes pedidos del Sitio Web o elijas un cliente al cobrar en el Mostrador.'}
          />

          {unassigned > 0 && (
            <p className="text-sm text-muted-foreground">
              {unassigned === 1 ? '1 venta no tiene' : `${unassigned} ventas no tienen`} un cliente reconocible.
              En el Mostrador puedes elegirlo antes de cobrar.
            </p>
          )}
          {query.data?.truncated && (
            <p className="text-sm text-muted-foreground">Se muestran los 2000 clientes con compras más recientes.</p>
          )}
        </>
      )}

      <CustomerSheet
        customer={toSave || toHide ? null : selected}
        businessId={businessId}
        currency={currency}
        whatsappUrl={selected ? whatsappUrl(selected) : null}
        onClose={() => setOpenKey(null)}
        onSave={setToSave}
        onHide={setToHide}
      />
      <ContactModal
        open={Boolean(toSave)}
        onOpenChange={(open) => { if (!open) setToSave(null) }}
        contact={contactDraft}
        onSubmit={(raw) => saveMutation.mutate(raw)}
        submitting={saveMutation.isPending}
      />
      <ConfirmDialog
        open={Boolean(toHide)}
        onOpenChange={(open) => { if (!open) setToHide(null) }}
        title="Quitar de la lista"
        description={toHide?.contact_ids?.length > 0
          ? `«${toHide.name}» dejará de aparecer en Clientes y también en Contactos, aunque vuelva a comprar. Sus ventas no se borran. Para recuperarlo, créalo de nuevo en Contactos con el mismo teléfono.`
          : `«${toHide?.name}» dejará de aparecer en Clientes, aunque vuelva a comprar. Sus ventas no se borran. Para recuperarlo, créalo en Contactos con el mismo teléfono.`}
        confirmText="Quitar"
        tone="destructive"
        loading={hideMutation.isPending}
        onConfirm={() => hideMutation.mutate(toHide)}
      />
    </div>
  )
}
