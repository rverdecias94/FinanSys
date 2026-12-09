/* eslint-disable react/prop-types */
import { PopoverContent } from '@/components/ui/popover'
import { NotificationPanel } from './NotificationPanel'

/** Popover de notificaciones (tablet y desktop): lo comparten la campana del header y el ítem del sidebar. */
export function NotificationPopoverContent({ side = 'bottom', align = 'end', onNavigate }) {
  return (
    <PopoverContent
      side={side}
      align={align}
      sideOffset={8}
      collisionPadding={12}
      className="flex max-h-[min(34rem,calc(100dvh-6rem))] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl bg-background p-0"
    >
      <NotificationPanel onNavigate={onNavigate} />
    </PopoverContent>
  )
}
