/* eslint-disable react/prop-types */
import { useState } from 'react'
import { Bell } from 'lucide-react'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useNotifications } from '@/context/NotificationsContext'
import { formatBadgeCount } from '@/utils/notificationTypes'
import { cn } from '@/lib/utils'
import { NotificationPanel } from './NotificationPanel'
import { NotificationPopoverContent } from './NotificationPopoverContent'

/**
 * Campana con contador del header móvil/tablet (en desktop el acceso es el ítem «Notificaciones»
 * del sidebar). Móvil (<640 px): hoja inferior. Tablet: popover.
 * Se oculta sola si el centro de notificaciones aún no existe en la base de datos.
 */
export function NotificationBell({
  className,
  side = 'bottom',
  align = 'end',
  size = 'h-10 w-10',
}) {
  const { available, unreadCount, panelOpen, setPanelOpen } = useNotifications()
  const isMobile = useIsMobile(640)
  // Estado compartido con el sidebar y el «+N más» del aviso de pagos; propio si no hay contexto.
  const [localOpen, setLocalOpen] = useState(false)
  const open = panelOpen ?? localOpen
  const setOpen = setPanelOpen ?? setLocalOpen

  if (!available) return null

  const badge = formatBadgeCount(unreadCount)
  const label = unreadCount > 0 ? `Notificaciones, ${unreadCount} sin leer` : 'Notificaciones'

  const trigger = (
    <button
      type="button"
      aria-label={label}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors',
        'hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        open && 'bg-muted text-foreground',
        size,
        className,
      )}
    >
      <Bell className="h-[18px] w-[18px]" aria-hidden="true" />
      {badge && (
        <span
          className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold leading-none text-destructive-foreground ring-2 ring-background motion-safe:animate-in motion-safe:zoom-in-50"
          aria-hidden="true"
        >
          {badge}
        </span>
      )}
    </button>
  )

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent className="min-h-[50dvh]">
          <SheetTitle className="sr-only">Notificaciones</SheetTitle>
          <SheetDescription className="sr-only">Historial de avisos de tu negocio</SheetDescription>
          <NotificationPanel onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <NotificationPopoverContent side={side} align={align} onNavigate={() => setOpen(false)} />
    </Popover>
  )
}
