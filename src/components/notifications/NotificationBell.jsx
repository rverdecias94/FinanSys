/* eslint-disable react/prop-types */
import { useState } from 'react'
import { Bell } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useIsMobile } from '@/hooks/useIsMobile'
import { useNotifications } from '@/context/NotificationsContext'
import { formatBadgeCount } from '@/utils/notificationTypes'
import { cn } from '@/lib/utils'
import { NotificationPanel } from './NotificationPanel'

/**
 * Campana con contador. Móvil (<640 px): hoja inferior. Desktop: popover.
 * Se oculta sola si el centro de notificaciones aún no existe en la base de datos.
 */
export function NotificationBell({
  className,
  side = 'bottom',
  align = 'end',
  size = 'h-10 w-10',
}) {
  const { available, unreadCount } = useNotifications()
  const isMobile = useIsMobile(640)
  const [open, setOpen] = useState(false)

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
      <PopoverContent
        side={side}
        align={align}
        sideOffset={8}
        collisionPadding={12}
        className="flex max-h-[min(34rem,calc(100dvh-6rem))] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl bg-background p-0"
      >
        <NotificationPanel onNavigate={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}
