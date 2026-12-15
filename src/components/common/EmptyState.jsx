import { cn } from '@/lib/utils'

// Estado vacío reutilizable: icono + mensaje + (opcional) una acción.
// Cada pantalla pasa su propio texto y su botón; aquí solo vive la forma.
export function EmptyState({ icon: Icon, message, action, className }) {
  return (
    <div className={cn('flex flex-col items-center gap-3 px-4 py-8 text-center', className)}>
      {Icon ? (
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Icon className="h-6 w-6" aria-hidden="true" />
        </span>
      ) : null}
      <p className="max-w-sm text-sm text-muted-foreground">{message}</p>
      {action || null}
    </div>
  )
}
