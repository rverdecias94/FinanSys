/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createAccountsFromPlan } from '@/services/accounts'
import { parseSectionNames, planAccountsWizard } from '@/utils/accountBalances'
import { cn } from '@/lib/utils'

const MODES = [
  { id: 'single', title: 'Una caja para todo', hint: 'Un solo cajón con todas las monedas dentro.' },
  { id: 'per_currency', title: 'Una por moneda', hint: 'Una caja separada para cada moneda.' },
  { id: 'sections', title: 'Por sección', hint: 'Una caja por sección (Tienda, Cafetería…), con sus monedas.' },
]

/**
 * Asistente de cajas: SOLO crea cuentas nuevas con nombres y grupo coherentes. No renombra,
 * mueve ni borra nada de lo que ya existe.
 */
export function AccountsWizard({ existing, currencyCodes, userId, businessId, defaultOpen = false }) {
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(defaultOpen)
  const [mode, setMode] = useState('single')
  const [sectionsText, setSectionsText] = useState('')

  const sections = useMemo(() => parseSectionNames(sectionsText), [sectionsText])
  const plan = useMemo(
    () => planAccountsWizard({ mode, currencies: currencyCodes, sections, existing }),
    [mode, currencyCodes, sections, existing],
  )

  const mutation = useMutation({
    mutationFn: () => createAccountsFromPlan(plan.toCreate, userId, businessId),
    onSuccess: ({ created }) => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      toast.success(created === 1 ? 'Se creó 1 caja' : `Se crearon ${created} cajas`)
      setSectionsText('')
      setOpen(false)
    },
    onError: (err) => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      toast.error(err?.message || 'No se pudieron crear las cajas')
    },
  })

  if (!open) {
    return (
      <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(true)}>
        <Sparkles className="h-4 w-4" />
        Asistente de cajas
      </Button>
    )
  }

  const needsSections = mode === 'sections' && sections.length === 0
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <div>
        <p className="text-sm font-medium">Asistente de cajas</p>
        <p className="text-xs text-muted-foreground">
          Elige cómo guardas el dinero. Solo se crean cajas nuevas; las que ya tienes no se tocan.
        </p>
      </div>
      <div role="radiogroup" aria-label="Cómo organizar las cajas" className="grid gap-2 sm:grid-cols-3">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={mode === m.id}
            onClick={() => setMode(m.id)}
            className={cn(
              'flex min-h-[4.5rem] flex-col items-start gap-0.5 rounded-lg border p-3 text-left transition-colors',
              mode === m.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50',
            )}
          >
            <span className="text-sm font-semibold">{m.title}</span>
            <span className="text-xs text-muted-foreground">{m.hint}</span>
          </button>
        ))}
      </div>

      {mode === 'sections' && (
        <div className="grid gap-1.5">
          <Label htmlFor="wiz-sections">Secciones (separadas por coma)</Label>
          <Input
            id="wiz-sections"
            placeholder="Tienda, Cafetería"
            value={sectionsText}
            onChange={(e) => setSectionsText(e.target.value)}
          />
        </div>
      )}

      <div className="min-w-0 text-xs text-muted-foreground">
        {plan.toCreate.length > 0 ? (
          <>
            <p className="mb-1.5">Se crearán {plan.toCreate.length}:</p>
            <div className="flex flex-wrap gap-1.5">
              {plan.toCreate.map((c) => (
                <span key={`${c.name}|${c.currency_code}`} className="max-w-full truncate rounded-md bg-muted px-2 py-1 text-foreground">
                  {c.name}
                </span>
              ))}
            </div>
          </>
        ) : (
          <p>{needsSections ? 'Escribe al menos una sección.' : 'No hay nada nuevo que crear: ya tienes estas cajas.'}</p>
        )}
        {plan.skipped > 0 && plan.toCreate.length > 0 && (
          <p className="mt-1.5">{plan.skipped} ya existían y se omiten.</p>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          className="w-full sm:w-auto"
          disabled={plan.toCreate.length === 0 || !currencyCodes.length}
          loading={mutation.isPending}
          onClick={() => mutation.mutate()}
        >
          Crear cajas
        </Button>
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setOpen(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  )
}
