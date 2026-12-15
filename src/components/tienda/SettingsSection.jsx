import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

// Sección plegable de Ajustes. Avisa «Sin guardar» en la cabecera aunque esté plegada.
export function SettingsSection({ id, icon: Icon, title, description, dirty = false, defaultOpen = false, children }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        id={`${id}-trigger`}
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40 sm:px-6"
      >
        {Icon && <Icon className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold leading-tight">{title}</span>
          {description && <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>}
        </span>
        {dirty && (
          <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
            Sin guardar
          </span>
        )}
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <div id={`${id}-panel`} role="region" aria-labelledby={`${id}-trigger`} className="space-y-5 border-t px-4 py-5 sm:px-6">
          {children}
        </div>
      )}
    </Card>
  )
}

// Un único guardado por sección, siempre con el mismo texto y el mismo estado.
export function SectionSaveBar({ dirty, saving, blocked = false, onSave, label = 'Guardar cambios' }) {
  return (
    <div className="flex flex-col-reverse gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground" role="status" aria-live="polite">
        {dirty ? (
          <><span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />Sin guardar</>
        ) : (
          <><Check className="h-4 w-4 text-success" aria-hidden="true" />Guardado</>
        )}
      </p>
      <Button className="h-11 w-full sm:w-auto" onClick={onSave} loading={saving} disabled={!dirty || blocked || saving}>
        {label}
      </Button>
    </div>
  )
}
