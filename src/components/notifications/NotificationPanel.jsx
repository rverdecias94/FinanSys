/* eslint-disable react/prop-types */
import { Link } from 'react-router-dom'
import { BellOff, CheckCheck, Settings2, Volume2, VolumeX } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { useNotifications } from '@/context/NotificationsContext'
import { usePermissions } from '@/context/PermissionContext'
import { groupNotificationsByDay, formatRelativeTime } from '@/utils/notificationTypes'
import { playNotificationSound, unlockNotificationAudio } from '@/utils/notificationSound'
import { iconForNotification, SEVERITY_STYLES } from './notificationIcons'

function NotificationItem({ n, onOpen }) {
  const Icon = iconForNotification(n.type)
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(n)}
        className={cn(
          'flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
          'hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          !n.read && 'bg-primary/5',
        )}
      >
        <span
          className={cn(
            'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
            SEVERITY_STYLES[n.severity] || SEVERITY_STYLES.info,
          )}
          aria-hidden="true"
        >
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className={cn('text-sm leading-snug', n.read ? 'font-medium text-foreground/80' : 'font-semibold text-foreground')}>
              {n.title}
            </span>
            {!n.read && (
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Sin leer" />
            )}
          </span>
          {n.body && (
            <span className="mt-0.5 line-clamp-2 block text-xs leading-snug text-muted-foreground">{n.body}</span>
          )}
          <span className="mt-1 block text-[11px] text-muted-foreground/80">{formatRelativeTime(n.created_at)}</span>
        </span>
      </button>
    </li>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <BellOff className="h-6 w-6" aria-hidden="true" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-semibold text-foreground">Todo al día</p>
        <p className="text-xs text-muted-foreground">
          Aquí verás pedidos, stock bajo, pagos y avisos de tu equipo en cuanto ocurran.
        </p>
      </div>
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="space-y-3 px-3 py-3" aria-hidden="true">
      {[0, 1, 2].map((i) => (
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

/** Contenido compartido por el popover (desktop) y la hoja inferior (móvil). */
export function NotificationPanel({ onNavigate }) {
  const {
    items, loading, unreadCount, markAllRead, openNotification, soundEnabled, setSoundEnabled,
  } = useNotifications()
  const { isOwner } = usePermissions()
  const canConfigure = Boolean(isOwner) // solo el titular guarda preferencias
  const groups = groupNotificationsByDay(items)

  const handleOpen = (n) => {
    openNotification(n)
    onNavigate?.()
  }

  const toggleSound = (on) => {
    setSoundEnabled(on)
    if (on) {
      unlockNotificationAudio()
      playNotificationSound() // vista previa; requiere el gesto del clic
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3 pr-14 sm:pr-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">Notificaciones</h2>
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {unreadCount > 0 ? `${unreadCount} sin leer` : 'Estás al día'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => markAllRead()}
          disabled={unreadCount === 0}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:pointer-events-none disabled:text-muted-foreground/60"
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          Marcar todo leído
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 py-1.5">
        {loading ? (
          <ListSkeleton />
        ) : items.length === 0 ? (
          <EmptyState />
        ) : (
          groups.map((g) => (
            <section key={g.label} aria-label={g.label} className="mb-1">
              <h3 className="sticky top-0 z-10 bg-background/95 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground backdrop-blur">
                {g.label}
              </h3>
              <ul className="space-y-0.5">
                {g.items.map((n) => (
                  <NotificationItem key={n.id} n={n} onOpen={handleOpen} />
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border/70 px-4 py-2.5">
        <label className="flex min-w-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          {soundEnabled ? (
            <Volume2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          ) : (
            <VolumeX className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">Sonido</span>
          <Switch
            checked={soundEnabled}
            onCheckedChange={toggleSound}
            aria-label="Sonido de notificaciones"
            className="ml-1 h-5 w-9 [&>span]:h-4 [&>span]:w-4 data-[state=checked]:[&>span]:translate-x-4"
          />
        </label>
        {canConfigure && (
          <Link
            to="/cuenta/notificaciones"
            onClick={() => onNavigate?.()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Settings2 className="h-4 w-4" aria-hidden="true" />
            Ajustes
          </Link>
        )}
      </div>
    </div>
  )
}
