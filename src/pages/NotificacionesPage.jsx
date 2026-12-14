/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Bell, BellOff, CheckCheck, Inbox, Lock, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { SectionSwitcher } from '@/components/navigation/SectionSwitcher'
import { cn } from '@/lib/utils'
import { NotificationItem } from '@/components/notifications/NotificationItem'
import { NotificationPreferencesPanel } from '@/components/config/NotificationPreferencesPanel'
import { DeleteReadNotifications } from '@/components/notifications/DeleteReadNotifications'
import { useNotifications } from '@/context/NotificationsContext'
import { useBusiness } from '@/context/BusinessContext'
import { groupNotificationsByDay } from '@/utils/notificationTypes'

const TAB_INBOX = 'bandeja'
const TAB_PREFS = 'preferencias'

function InboxSkeleton() {
  return (
    <div className="space-y-4 p-4" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-start gap-3">
          <Skeleton className="h-9 w-9 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </div>
  )
}

function InboxEmpty({ unreadOnly }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
        {unreadOnly ? <CheckCheck className="h-6 w-6" aria-hidden="true" /> : <BellOff className="h-6 w-6" aria-hidden="true" />}
      </span>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">
          {unreadOnly ? 'No tienes avisos sin leer' : 'Todo al día'}
        </p>
        <p className="mx-auto max-w-sm text-xs text-muted-foreground">
          {unreadOnly
            ? 'Cuando llegue algo nuevo lo verás aquí marcado como sin leer.'
            : 'Aquí verás pedidos, stock bajo, pagos y avisos de tu equipo en cuanto ocurran.'}
        </p>
      </div>
    </div>
  )
}

/** Historial completo de avisos, agrupado por día. */
function InboxTab() {
  const { available, loading, items, unreadCount, markAllRead, openNotification } = useNotifications()
  const [filter, setFilter] = useState('all')
  const unreadOnly = filter === 'unread'

  const visible = useMemo(() => (unreadOnly ? items.filter((n) => !n.read) : items), [items, unreadOnly])
  const groups = useMemo(() => groupNotificationsByDay(visible), [visible])
  const filters = useMemo(
    () => [
      { value: 'all', label: 'Todas' },
      { value: 'unread', label: unreadCount > 0 ? `Sin leer (${unreadCount})` : 'Sin leer' },
    ],
    [unreadCount],
  )

  if (!loading && !available) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-sm text-muted-foreground">
          El centro de notificaciones aún no está activo en tu cuenta.
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Filtrar avisos" className="flex min-w-0 items-center gap-1.5">
          {filters.map((f) => {
            const active = f.value === filter
            return (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-sm transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  active
                    ? 'border-primary bg-primary/10 font-semibold text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground',
                )}
              >
                {f.label}
              </button>
            )
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          onClick={() => markAllRead()}
          disabled={unreadCount === 0}
          className="h-10 shrink-0 gap-1.5 px-2.5 text-primary hover:bg-primary/10 hover:text-primary"
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          Marcar todo leído
        </Button>
      </div>

      <DeleteReadNotifications />

      <div className="overflow-hidden rounded-xl border bg-card">
        {loading ? (
          <InboxSkeleton />
        ) : visible.length === 0 ? (
          <InboxEmpty unreadOnly={unreadOnly} />
        ) : (
          <div className="p-1.5">
            {groups.map((g) => (
              <section key={g.label} aria-label={g.label} className="mb-1 last:mb-0">
                <h2 className="px-3 pb-1 pt-3 text-xs font-semibold text-muted-foreground">{g.label}</h2>
                <ul className="space-y-0.5">
                  {g.items.map((n) => (
                    <NotificationItem key={n.id} n={n} onOpen={openNotification} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      {!loading && items.length >= 100 && (
        <p className="px-1 text-xs text-muted-foreground">Se muestran los últimos 100 avisos.</p>
      )}
    </div>
  )
}

export default function NotificacionesPage() {
  const { isOwner, loading: businessLoading } = useBusiness()
  const { canReceive, unreadCount } = useNotifications()
  const [params, setParams] = useSearchParams()

  // Solo el titular guarda preferencias: un miembro ve únicamente la bandeja.
  const tab = isOwner && params.get('tab') === TAB_PREFS ? TAB_PREFS : TAB_INBOX
  const sections = useMemo(
    () => [
      { value: TAB_INBOX, label: 'Bandeja', icon: Inbox },
      { value: TAB_PREFS, label: 'Preferencias', icon: SlidersHorizontal },
    ],
    [],
  )

  if (!businessLoading && !canReceive) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Card className="max-w-md p-6 text-center">
          <CardContent className="space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Lock className="h-8 w-8" aria-hidden="true" />
            </div>
            <div>
              <h3 className="mb-2 text-lg font-semibold">Acceso restringido</h3>
              <p className="text-muted-foreground">
                Tu rol no incluye avisos. Pídele al titular que active «Notificaciones» en tu rol.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  const changeTab = (next) => {
    const nextParams = new URLSearchParams(params)
    if (next === TAB_PREFS) nextParams.set('tab', TAB_PREFS)
    else nextParams.delete('tab')
    setParams(nextParams, { replace: true })
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="min-w-0">
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <span className="rounded-lg bg-primary/10 p-2">
            <Bell className="h-8 w-8 text-primary" aria-hidden="true" />
          </span>
          Notificaciones
        </h1>
        <p className="mt-1 text-sm text-muted-foreground" aria-live="polite">
          {unreadCount > 0
            ? `${unreadCount} ${unreadCount === 1 ? 'aviso sin leer' : 'avisos sin leer'}`
            : 'Estás al día.'}
        </p>
      </div>

      {isOwner && (
        <SectionSwitcher value={tab} onValueChange={changeTab} options={sections} label="Sección" />
      )}

      {tab === TAB_PREFS ? <NotificationPreferencesPanel /> : <InboxTab />}
    </div>
  )
}
