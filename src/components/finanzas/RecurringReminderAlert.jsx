/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { Bell, CalendarDays, ChevronDown, ChevronLeft, ChevronUp, Clock, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  buildSnoozeUntilIso,
  MAX_STACKED_REMINDERS,
  REMINDERS_REOPEN_EVENT,
  reminderViewKey,
} from '@/utils/reminderSchedule'

function formatDueDate(dateStr) {
  if (!dateStr) return ''
  try {
    return format(parseISO(dateStr), "d 'de' MMMM yyyy", { locale: es })
  } catch {
    return dateStr
  }
}

function endOfMonthIso() {
  const now = new Date()
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}-${String(last.getDate()).padStart(2, '0')}`
}

function tomorrowIso() {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function minSnoozeTime() {
  const now = new Date()
  now.setMinutes(now.getMinutes() + 15)
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

const backButtonClass =
  'inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'

const iconButtonClass =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function ReminderCard({
  reminder,
  compact = false,
  onToggle,
  canHide,
  onHide,
  handleRegister,
  handleSnooze,
  handlePostpone,
}) {
  const [view, setView] = useState('main')
  const [snoozeTime, setSnoozeTime] = useState('')
  const [postponeDate, setPostponeDate] = useState('')
  const [loading, setLoading] = useState(false)

  const { recurring } = reminder
  const description = recurring?.description || 'Pago recurrente'
  const amount = recurring?.amount
  const currency = recurring?.currency || ''
  const contactName = recurring?.contact?.name
  const formattedDue = formatDueDate(reminder.due_date)
  const amountText =
    amount != null
      ? `${Number(amount).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`.trim()
      : ''

  const run = async (fn) => {
    setLoading(true)
    try {
      await fn()
    } finally {
      setLoading(false)
    }
  }

  const onRegister = () => run(() => handleRegister(reminder.id, reminder.recurring_id))
  const onConfirmSnooze = () => {
    if (!snoozeTime) return
    return run(() => handleSnooze(reminder.id, buildSnoozeUntilIso(snoozeTime)))
  }
  const onConfirmPostpone = () => {
    if (!postponeDate) return
    return run(() => handlePostpone(reminder.id, postponeDate))
  }

  // Fila colapsada: solo para reconocer el pago. Para actuar (Registrar / Aplazar / Posponer)
  // hay que expandirla con el botón de la derecha.
  if (compact) {
    return (
      <section
        role="group"
        aria-label={`Recordatorio de pago: ${description}`}
        className="pointer-events-auto flex w-full shrink-0 items-center gap-2 rounded-2xl border border-warning/40 bg-card p-2 pl-3 text-card-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in-0"
      >
        <Bell className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium leading-tight">{description}</p>
          <p className="truncate text-xs text-muted-foreground">
            {amountText && <span className="font-semibold tabular-nums text-destructive">− {amountText}</span>}
            {amountText && ' · '}Vencía el {formattedDue}
          </p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={false}
          aria-label="Expandir recordatorio"
          title="Expandir"
          className={iconButtonClass}
        >
          <ChevronDown className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
      </section>
    )
  }

  return (
    <section
      role="group"
      aria-label={`Recordatorio de pago: ${description}`}
      className="pointer-events-auto w-full shrink-0 rounded-2xl border border-warning/40 bg-card p-3 text-card-foreground shadow-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4"
    >
      <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-warning/15">
          <Bell className="h-[18px] w-[18px] text-warning" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight">Recordatorio de pago</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">Vencía el {formattedDue}</p>
        </div>
        <button
          type="button"
          onClick={onToggle}
          disabled={loading}
          aria-expanded
          aria-label="Colapsar recordatorio"
          title="Colapsar"
          className={iconButtonClass}
        >
          <ChevronUp className="h-[18px] w-[18px]" aria-hidden="true" />
        </button>
        {canHide && (
          <button
            type="button"
            onClick={onHide}
            disabled={loading}
            aria-label="Ocultar recordatorio"
            title="Ocultar: queda en la campana"
            className={iconButtonClass}
          >
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium leading-snug">{description}</p>
          {contactName && (
            <p className="truncate text-xs text-muted-foreground">{contactName}</p>
          )}
        </div>
        {amountText && (
          <p className="shrink-0 text-sm font-semibold tabular-nums text-destructive">
            − {amountText}
          </p>
        )}
      </div>

      {view === 'main' && (
        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <Button
            type="button"
            className="col-span-2 w-full"
            disabled={loading}
            onClick={onRegister}
          >
            Registrar movimiento
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full px-2"
            disabled={loading}
            aria-label="Aplazar recordatorio"
            onClick={() => setView('snooze')}
          >
            <Clock className="mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Aplazar
          </Button>
          <Button
            type="button"
            variant="outline"
            className="w-full px-2"
            disabled={loading}
            aria-label="Posponer a otro día del mes"
            onClick={() => setView('postpone')}
          >
            <CalendarDays className="mr-1.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Posponer
          </Button>
        </div>
      )}

      {view === 'snooze' && (
        <div className="mt-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <button type="button" className={backButtonClass} onClick={() => setView('main')} disabled={loading}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Volver
            </button>
            <label htmlFor={`snooze-time-${reminder.id}`} className="min-w-0 flex-1 text-xs font-medium">
              ¿A qué hora te lo recordamos hoy?
            </label>
          </div>
          <div className="flex gap-2">
            <Input
              id={`snooze-time-${reminder.id}`}
              type="time"
              min={minSnoozeTime()}
              value={snoozeTime}
              onChange={(e) => setSnoozeTime(e.target.value)}
              className="h-10 min-w-0 flex-1"
            />
            <Button type="button" className="shrink-0" disabled={!snoozeTime || loading} onClick={onConfirmSnooze}>
              Aplazar
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Te lo mostramos a esa hora, sin que tengas que recargar la app.
          </p>
        </div>
      )}

      {view === 'postpone' && (
        <div className="mt-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <button type="button" className={backButtonClass} onClick={() => setView('main')} disabled={loading}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Volver
            </button>
            <label htmlFor={`postpone-date-${reminder.id}`} className="min-w-0 flex-1 text-xs font-medium">
              ¿A qué día del mes lo posponemos?
            </label>
          </div>
          <div className="flex gap-2">
            <Input
              id={`postpone-date-${reminder.id}`}
              type="date"
              min={tomorrowIso()}
              max={endOfMonthIso()}
              value={postponeDate}
              onChange={(e) => setPostponeDate(e.target.value)}
              className="h-10 min-w-0 flex-1"
            />
            <Button type="button" className="shrink-0" disabled={!postponeDate || loading} onClick={onConfirmPostpone}>
              Posponer
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Para cambiar el día en <strong>todos los meses</strong>, edita el registro repetido desde Finanzas.
          </p>
        </div>
      )}
    </section>
  )
}

/**
 * Aviso accionable NO bloqueante de pagos por registrar. Vive en el shell, así que
 * persiste entre rutas y deja operar la app mientras está a la vista.
 *  - Desktop: tarjetas flotantes arriba a la derecha (la primera completa, el resto compactas).
 *  - Tablet y móvil: la misma esquina (arriba a la derecha, bajo la cabecera), con menor ancho.
 *  - Un aviso: tarjeta completa. Dos o más: todos colapsados en una fila (sin «Registrar»);
 *    los botones expandir / colapsar de cada tarjeta los abren y cierran.
 * Sin temporizador: solo se resuelve con Registrar / Aplazar / Posponer. «Ocultar» lo
 * quita de la vista y lo deja en la campana (sigue pendiente; no toca la base de datos).
 * Apila hasta MAX_STACKED_REMINDERS; el resto se resume en «+N más».
 */
export function RecurringReminderAlert({
  queue = [],
  handleRegister,
  handleSnooze,
  handlePostpone,
  centerAvailable = false,
  onOpenCenter,
}) {
  const [minimized, setMinimized] = useState(() => new Set())
  // Decisión del usuario por aviso: true = expandido, false = colapsado. Sin decisión:
  // expandido si es el único aviso, colapsado si hay varios.
  const [openByKey, setOpenByKey] = useState(() => new Map())

  // Tocar el aviso «Pago por registrar» en la campana vuelve a mostrar los minimizados.
  useEffect(() => {
    const reopen = () => setMinimized((prev) => (prev.size === 0 ? prev : new Set()))
    window.addEventListener(REMINDERS_REOPEN_EVENT, reopen)
    return () => window.removeEventListener(REMINDERS_REOPEN_EVENT, reopen)
  }, [])

  const visible = queue.filter((r) => !minimized.has(reminderViewKey(r)))
  const hasVisible = visible.length > 0

  // Reserva sitio: publica en --reminders-clearance cuánto de la parte alta de <main> ocupan las
  // tarjetas, y SidebarLayout sube con ello el padding superior para que no tapen botones.
  const regionRef = useRef(null)
  useEffect(() => {
    const root = document.documentElement
    if (!hasVisible) {
      root.style.setProperty('--reminders-clearance', '0px')
      return undefined
    }
    const measure = () => {
      const region = regionRef.current
      const main = document.querySelector('main')
      if (!region || !main) return
      const overlap = region.getBoundingClientRect().bottom - main.getBoundingClientRect().top
      root.style.setProperty('--reminders-clearance', `${Math.max(0, Math.round(overlap))}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (observer && regionRef.current) observer.observe(regionRef.current)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      root.style.setProperty('--reminders-clearance', '0px')
    }
  }, [hasVisible])

  if (!hasVisible) return null

  const shown = visible.slice(0, MAX_STACKED_REMINDERS)
  const extra = visible.length - shown.length

  const isOpen = (reminder) => openByKey.get(reminderViewKey(reminder)) ?? shown.length === 1
  const toggle = (reminder) =>
    setOpenByKey((prev) => new Map(prev).set(reminderViewKey(reminder), !isOpen(reminder)))

  const minimize = (reminder) =>
    setMinimized((prev) => new Set(prev).add(reminderViewKey(reminder)))

  return (
    <div
      ref={regionRef}
      role="region"
      aria-label="Recordatorios de pago"
      className={[
        'pointer-events-none fixed z-50 flex flex-col gap-2 overflow-y-auto overscroll-contain',
        // Siempre arriba a la derecha, igual que en escritorio; solo cambia la escala.
        // Teléfono: casi todo el ancho, bajo la cabecera móvil (que mide ~4rem).
        'right-3 top-[calc(4.25rem+env(safe-area-inset-top,0px))] w-[min(22rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-9.5rem)]',
        // Tablet: tarjeta algo más estrecha, también bajo la cabecera.
        'sm:right-4 sm:w-[20rem]',
        // Escritorio: sin cabecera móvil, pegada arriba.
        'lg:right-4 lg:top-4 lg:w-[22rem] lg:max-h-[calc(100dvh-2rem)]',
      ].join(' ')}
    >
      {shown.map((reminder) => (
        <ReminderCard
          key={reminder.id}
          reminder={reminder}
          compact={!isOpen(reminder)}
          onToggle={() => toggle(reminder)}
          canHide={centerAvailable}
          onHide={() => minimize(reminder)}
          handleRegister={handleRegister}
          handleSnooze={handleSnooze}
          handlePostpone={handlePostpone}
        />
      ))}
      {extra > 0 &&
        (centerAvailable && onOpenCenter ? (
          <button
            type="button"
            onClick={onOpenCenter}
            className="pointer-events-auto h-9 shrink-0 self-center rounded-full border border-warning/40 bg-card px-4 text-xs font-semibold text-foreground shadow-lg transition-colors hover:bg-muted"
          >
            +{extra} más · ver en la campana
          </button>
        ) : (
          <p className="pointer-events-auto shrink-0 self-center rounded-full border border-warning/40 bg-card px-4 py-2 text-xs font-semibold text-muted-foreground shadow-lg">
            +{extra} más
          </p>
        ))}
    </div>
  )
}
