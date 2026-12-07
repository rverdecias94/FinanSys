/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { es } from 'date-fns/locale'
import { Bell, ChevronLeft, Clock, CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

function formatDueDate(dateStr) {
  if (!dateStr) return ''
  try {
    return format(parseISO(dateStr), "d 'de' MMMM yyyy", { locale: es })
  } catch {
    return dateStr
  }
}

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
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

function buildSnoozeUntil(timeStr) {
  const today = todayIso()
  return `${today}T${timeStr}:00`
}

export function RecurringReminderModal({
  currentReminder,
  total,
  currentIndex,
  handleRegister,
  handleSnooze,
  handlePostpone,
}) {
  const [view, setView] = useState('main')
  const [snoozeTime, setSnoozeTime] = useState('')
  const [postponeDate, setPostponeDate] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setView('main')
    setSnoozeTime('')
    setPostponeDate('')
    setLoading(false)
  }, [currentReminder?.id])

  if (!currentReminder) return null

  const { recurring } = currentReminder
  const description = recurring?.description || 'Pago recurrente'
  const amount = recurring?.amount
  const currency = recurring?.currency || ''
  const contactName = recurring?.contact?.name
  const dueDate = currentReminder.due_date
  const formattedDue = formatDueDate(dueDate)

  const amountText = amount != null
    ? `${Number(amount).toLocaleString('es-CU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
    : ''

  const counter = total > 1 ? `${currentIndex + 1} de ${total}` : null

  const onRegister = async () => {
    setLoading(true)
    await handleRegister(currentReminder.id, currentReminder.recurring_id)
    setLoading(false)
  }

  const onConfirmSnooze = async () => {
    if (!snoozeTime) return
    setLoading(true)
    await handleSnooze(currentReminder.id, buildSnoozeUntil(snoozeTime))
    setLoading(false)
  }

  const onConfirmPostpone = async () => {
    if (!postponeDate) return
    setLoading(true)
    await handlePostpone(currentReminder.id, postponeDate)
    setLoading(false)
  }

  return (
    <Dialog open modal>
      <DialogContent
        className="max-w-sm"
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.preventDefault()}
      >
        {view === 'main' && (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-full bg-warning/15">
                  <Bell className="h-5 w-5 text-warning" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <DialogTitle className="text-base leading-tight">
                    Recordatorio de pago
                    {counter && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        ({counter})
                      </span>
                    )}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-xs">
                    Vencía el {formattedDue}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="rounded-lg bg-muted/50 px-4 py-3">
              <p className="font-medium leading-snug">{description}</p>
              {contactName && (
                <p className="mt-0.5 text-sm text-muted-foreground">{contactName}</p>
              )}
              {amountText && (
                <p className="mt-1 text-lg font-semibold tabular-nums text-destructive">
                  − {amountText}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Button
                type="button"
                className="h-11 w-full"
                disabled={loading}
                onClick={onRegister}
              >
                Registrar operación
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 w-full"
                disabled={loading}
                onClick={() => setView('snooze')}
              >
                <Clock className="mr-2 h-4 w-4" />
                Aplazar recordatorio
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-11 w-full text-muted-foreground"
                disabled={loading}
                onClick={() => setView('postpone')}
              >
                <CalendarDays className="mr-2 h-4 w-4" />
                Posponer a otro día del mes
              </Button>
            </div>
          </>
        )}

        {view === 'snooze' && (
          <>
            <DialogHeader>
              <button
                type="button"
                className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setView('main')}
              >
                <ChevronLeft className="h-4 w-4" />
                Volver
              </button>
              <DialogTitle className="mt-2 text-base">Aplazar recordatorio</DialogTitle>
              <DialogDescription>
                ¿A qué hora te lo recordamos hoy?
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="snooze-time">Hora</Label>
                <Input
                  id="snooze-time"
                  type="time"
                  min={minSnoozeTime()}
                  value={snoozeTime}
                  onChange={(e) => setSnoozeTime(e.target.value)}
                  className="h-11"
                />
              </div>
              <p className="text-xs text-muted-foreground">
                Te lo mostramos cuando vuelvas después de esa hora.
              </p>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setView('main')}
                disabled={loading}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={!snoozeTime || loading}
                onClick={onConfirmSnooze}
              >
                Aplazar
              </Button>
            </DialogFooter>
          </>
        )}

        {view === 'postpone' && (
          <>
            <DialogHeader>
              <button
                type="button"
                className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setView('main')}
              >
                <ChevronLeft className="h-4 w-4" />
                Volver
              </button>
              <DialogTitle className="mt-2 text-base">Posponer pago</DialogTitle>
              <DialogDescription>
                ¿A qué día del mes quieres posponerlo?
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="postpone-date">Nueva fecha</Label>
                <Input
                  id="postpone-date"
                  type="date"
                  min={tomorrowIso()}
                  max={endOfMonthIso()}
                  value={postponeDate}
                  onChange={(e) => setPostponeDate(e.target.value)}
                  className="h-11"
                />
              </div>
              <div className="rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                💡 Si quieres cambiar el día en <strong>todos los meses futuros</strong>, edita el registro repetido desde Finanzas.
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                onClick={() => setView('main')}
                disabled={loading}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                disabled={!postponeDate || loading}
                onClick={onConfirmPostpone}
              >
                Posponer
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
