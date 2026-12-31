import * as React from 'react'
import PropTypes from 'prop-types'
import { Check, ChevronsUpDown } from 'lucide-react'

import { cn } from '@/lib/utils'
import { matchesSearch } from '@/utils/textSearch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'

/**
 * Combobox de categorías con buscador (CAMBIO B2).
 *
 * Reemplaza al `Select` simple en los flujos de Finanzas: al abrir se puede
 * escribir para filtrar las opciones (insensible a mayúsculas y acentos) y el
 * ancho del popover queda acotado al del disparador (sin overflow en móvil).
 *
 * Mantiene el contrato de un control de formulario: es `forwardRef` y reenvía
 * `id`/`aria-*`/`ref` (que inyecta `<FormControl>`) al botón disparador, para
 * que `FormLabel` (htmlFor) y los mensajes de validación sigan enlazados.
 *
 * @param {string} value           Valor seleccionado.
 * @param {(v:string)=>void} onChange  Se llama con el `value` de la opción elegida.
 * @param {(string|{value:string,label:string})[]} options  Opciones disponibles.
 * @param {string} [placeholder]   Texto del disparador cuando no hay valor.
 * @param {string} [searchPlaceholder]  Texto del campo de búsqueda.
 * @param {string} [emptyText]     Mensaje cuando nada coincide.
 * @param {boolean} [disabled]
 * @param {string} [triggerClassName]  Clases extra para el botón disparador.
 */
export const CategoryCombobox = React.forwardRef(function CategoryCombobox(
  {
    value = '',
    onChange,
    options,
    placeholder = 'Elige…',
    searchPlaceholder = 'Buscar categoría…',
    emptyText = 'Sin resultados',
    disabled = false,
    triggerClassName,
    ...triggerProps
  },
  ref,
) {
  const [open, setOpen] = React.useState(false)

  const normalized = React.useMemo(
    () => (options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o)),
    [options],
  )

  const selected = normalized.find((o) => String(o.value) === String(value))
  const displayLabel = selected ? selected.label : (value || '')

  const handleSelect = (optionValue) => {
    onChange?.(optionValue)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={disabled ? undefined : setOpen}>
      <PopoverTrigger asChild>
        <button
          ref={ref}
          type="button"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'flex h-10 coarse:h-11 w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg border border-input bg-muted/40 px-3 py-2 text-sm ring-offset-background focus:bg-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
            triggerClassName,
          )}
          {...triggerProps}
        >
          <span className={cn('min-w-0 truncate text-left', !displayLabel && 'text-muted-foreground')}>
            {displayLabel || placeholder}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      {/*
        Dentro de un Dialog (Recibir, Finanzas…) el Popover vive en otro portal y, por
        haber dos versiones de @radix-ui/react-dismissable-layer (dialog 1.1.10 / popover
        1.1.11), no hereda `pointer-events: auto`: sin esto las opciones no responden al
        toque. Frenar wheel/touchmove evita que el bloqueo de scroll del Dialog congele
        la lista cuando es larga.
      */}
      <PopoverContent
        align="start"
        className="pointer-events-auto w-[--radix-popover-trigger-width] min-w-[10rem] p-0"
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
      >
        <Command filter={(itemValue, search) => (matchesSearch(itemValue, search) ? 1 : 0)}>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {normalized.map((option) => (
                <CommandItem
                  key={option.value}
                  value={option.label}
                  onSelect={() => handleSelect(option.value)}
                >
                  <Check
                    className={cn(
                      'h-4 w-4 shrink-0',
                      String(option.value) === String(value) ? 'opacity-100 text-primary' : 'opacity-0',
                    )}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate">{option.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
})

CategoryCombobox.propTypes = {
  value: PropTypes.string,
  onChange: PropTypes.func,
  options: PropTypes.arrayOf(
    PropTypes.oneOfType([
      PropTypes.string,
      PropTypes.shape({ value: PropTypes.string, label: PropTypes.string }),
    ]),
  ),
  placeholder: PropTypes.string,
  searchPlaceholder: PropTypes.string,
  emptyText: PropTypes.string,
  disabled: PropTypes.bool,
  triggerClassName: PropTypes.string,
}
