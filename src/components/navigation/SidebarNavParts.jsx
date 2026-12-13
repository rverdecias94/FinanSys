/* eslint-disable react/prop-types */
import { useLocation } from 'react-router-dom'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { NotificationPopoverContent } from '@/components/notifications/NotificationPopoverContent'
import { useNotifications } from '@/context/NotificationsContext'
import { pathMatches } from '@/navigation/navConfig'
import { formatBadgeCount } from '@/utils/notificationTypes'
import { cn } from '@/lib/utils'

export function navLinkClass({ isActive }) {
  return cn(
    'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-normal transition-colors coarse:min-h-11',
    isActive
      ? 'bg-primary text-primary-foreground'
      : 'text-muted-foreground hover:bg-accent/80 hover:text-foreground',
  )
}

export function UnreadBadge({ count, className }) {
  const text = formatBadgeCount(count)
  if (!text) return null
  return (
    <span
      className={cn(
        'flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground',
        className,
      )}
      aria-label={`${count} sin leer`}
    >
      {text}
    </span>
  )
}

/**
 * Ítem «Notificaciones» del sidebar (desktop): abre el popover de avisos en vez de navegar.
 * Sustituye a la campana del pie; /notificaciones sigue como página completa («Ver todo»).
 */
export function NotificationsNavItem({ item, mode }) {
  const { unreadCount, panelOpen, setPanelOpen } = useNotifications()
  const { pathname } = useLocation()
  const Icon = item.icon
  const active = panelOpen || pathMatches(pathname, item.to)
  const label = unreadCount > 0 ? `${item.label}, ${unreadCount} sin leer` : item.label

  const trigger = mode === 'icon' ? (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={panelOpen}
      className={cn(
        'relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors coarse:h-11 coarse:w-11',
        active
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {unreadCount > 0 && (
        <span
          className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-destructive ring-2 ring-card"
          aria-hidden="true"
        />
      )}
    </button>
  ) : (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-expanded={panelOpen}
      title={item.hint || item.label}
      className={cn(navLinkClass({ isActive: active }), 'w-full text-left')}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      <UnreadBadge count={unreadCount} />
    </button>
  )

  return (
    <Popover open={panelOpen} onOpenChange={setPanelOpen}>
      {mode === 'icon' ? (
        <Tooltip delayDuration={200}>
          <TooltipTrigger asChild>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center coarse:h-11 coarse:w-11">
              <PopoverTrigger asChild>{trigger}</PopoverTrigger>
            </div>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            {item.hint || item.label}
          </TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <NotificationPopoverContent
        side="right"
        align={mode === 'icon' ? 'start' : 'center'}
        onNavigate={() => setPanelOpen(false)}
      />
    </Popover>
  )
}
