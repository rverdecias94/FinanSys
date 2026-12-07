/* eslint-disable react/prop-types */
import { cn } from '@/lib/utils'
import { formatRelativeTime } from '@/utils/notificationTypes'
import { iconForNotification, SEVERITY_STYLES } from './notificationIcons'

/** Fila de una notificación; la comparten la campana (panel) y la bandeja de /notificaciones. */
export function NotificationItem({ n, onOpen }) {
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
