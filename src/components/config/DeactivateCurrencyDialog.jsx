/* eslint-disable react/prop-types */
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Info } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { describeCurrencyImpact, getCurrencyDeactivationImpact } from '@/services/currencyImpact'

/** Confirmación al desactivar una moneda: muestra qué datos del negocio dependen de ella. */
export function DeactivateCurrencyDialog({ code, userId, businessId, loading, onCancel, onConfirm }) {
  const open = Boolean(code)
  const impactQuery = useQuery({
    queryKey: ['currencyImpact', businessId, code],
    queryFn: () => getCurrencyDeactivationImpact(code, userId, businessId),
    enabled: open && !!userId && !!businessId,
    staleTime: 0,
    gcTime: 0,
    meta: { silent: true },
  })

  const lines = describeCurrencyImpact(impactQuery.data)
  const hasRisk = lines.some((l) => l.level === 'high')

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !loading) onCancel() }}>
      <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-left">
            <AlertTriangle className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            ¿Desactivar {code}?
          </DialogTitle>
          <DialogDescription className="text-left">
            Esto es lo que usa esta moneda hoy en tu negocio.
          </DialogDescription>
        </DialogHeader>

        {impactQuery.isLoading ? (
          <div className="space-y-2" role="status" aria-label="Revisando datos">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : impactQuery.isError ? (
          <p className="text-sm text-muted-foreground">
            No pudimos revisar qué datos usan {code}. Puedes continuar, pero revisa tus cajas,
            productos y pagos recurrentes después.
          </p>
        ) : lines.length === 0 ? (
          <p className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Nada de tu negocio usa {code} ahora mismo. Es seguro desactivarla.
          </p>
        ) : (
          <ul className="grid gap-2">
            {lines.map((l) => (
              <li
                key={l.text}
                className={
                  l.level === 'high'
                    ? 'rounded-md border-2 border-warning bg-warning/10 p-3 text-sm'
                    : 'rounded-md border bg-muted/30 p-3 text-sm'
                }
              >
                {l.text}
              </li>
            ))}
          </ul>
        )}

        <p className="text-xs text-muted-foreground">
          No se borra ningún movimiento ni historial. Podrás volver a activarla cuando quieras.
        </p>

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button
            variant={hasRisk ? 'destructive' : 'default'}
            className="w-full"
            disabled={impactQuery.isLoading}
            loading={loading}
            onClick={onConfirm}
          >
            {hasRisk ? `Desactivar ${code} de todos modos` : `Desactivar ${code}`}
          </Button>
          <Button variant="ghost" className="w-full" disabled={loading} onClick={onCancel}>
            Cancelar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
