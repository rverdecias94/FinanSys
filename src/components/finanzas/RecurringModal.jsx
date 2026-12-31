/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import { format } from 'date-fns'

import { PeriodLockedBanner } from '@/components/common/PeriodLockedBanner'
import { isDateInClosedPeriod } from '@/utils/periodLock'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { TimeField } from '@/components/ui/time-field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ChevronDown } from 'lucide-react'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { Calendar } from '@/components/ui/calendar'
import { CategoryCombobox } from '@/components/finanzas/CategoryCombobox'
import { FREQUENCY_LABELS } from '@/services/recurringTransactions'
import { pickDefaultAccount } from '@/services/accounts'

import {
  WEEKDAY_OPTIONS,
  WEEKDAYS_MON_FRI,
  normalizeWeekdays,
  snapToWeekday,
  weekdaysLabel,
} from '@/utils/weekdays'

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7]
const AMOUNT_RE = /^\d{1,12}(\.\d{1,2})?$/

const formSchema = z.object({
  type: z.enum(['income', 'expense']),
  description: z.string().trim().min(3, 'Escribe cómo lo llamas (mínimo 3 letras)'),
  amount: z.string().trim().refine((v) => AMOUNT_RE.test(v) && Number(v) > 0, {
    message: 'Escribe el monto, mayor que 0 (ej: 150.00)',
  }),
  currency: z.string().min(1, 'Elige la moneda'),
  category: z.string().min(1, 'Elige la categoría'),
  frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly', 'yearly'], { message: 'Elige cada cuánto se repite' }),
  weekdays: z.array(z.number()).optional(),
  next_run: z.date({ required_error: 'Indica la fecha del primer pago', invalid_type_error: 'Indica la fecha del primer pago' }),
  payment_method: z.string().optional(),
  contact_id: z.string().optional(),
  account_id: z.string().optional(),
  status: z.enum(['paid', 'pending']),
  end_date: z.date().nullable().optional(),
  notes: z.string().optional(),
  is_active: z.boolean(),
  execution_mode: z.enum(['auto', 'reminder']),
  execution_time: z.string().optional(),
})

/** Parsea YYYY-MM-DD (o Date) en fecha local sin corrimiento UTC. */
const parseLocalDate = (value) => {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const s = String(value).slice(0, 10)
  const [y, m, d] = s.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

const toIsoDate = (value) => {
  const d = parseLocalDate(value)
  if (!d) return null
  return format(d, 'yyyy-MM-dd')
}

/** Reglas que dependen del contexto (cajas disponibles / modo nómina). Devuelve { campo: mensaje }. */
export function contextualRecurringErrors(values, { needsAccount = false, payroll = false } = {}) {
  const errs = {}
  if (needsAccount && !values.account_id) errs.account_id = 'Elige la caja de donde sale el pago'
  if (payroll && !values.contact_id) errs.contact_id = 'Elige el empleado al que se le paga'
  return errs
}

export function RecurringModal({
  open,
  onOpenChange,
  onSubmit,
  item = null,
  categories,
  paymentMethods = [],
  currencies = [],
  contacts = [],
  accounts = [],
  submitting = false,
  closedThrough = null,
  payrollPreset = false,
  payrollContactId = null,
  payrollContact = null,
}) {
  const defaultCurrency =
    currencies.find((c) => c.is_default)?.code || currencies[0]?.code || 'USD'
  const defaultAcc = pickDefaultAccount(accounts, defaultCurrency)

  const [showMore, setShowMore] = useState(false)

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      type: 'expense',
      description: '',
      amount: '',
      currency: defaultCurrency,
      category: '',
      frequency: 'monthly',
      weekdays: ALL_DAYS,
      next_run: new Date(),
      payment_method: '',
      contact_id: '',
      account_id: defaultAcc?.id != null ? String(defaultAcc.id) : '',
      status: 'paid',
      end_date: null,
      notes: '',
      is_active: true,
      execution_mode: 'auto',
      execution_time: '',
    },
  })

  const frequency = form.watch('frequency')
  const type = form.watch('type')
  const currency = form.watch('currency')
  const executionMode = form.watch('execution_mode')
  const nextRun = form.watch('next_run')
  const nextRunLocked = isDateInClosedPeriod(nextRun, closedThrough)
  const categoryOptions = useMemo(() => {
    const list = categories?.[type] || []
    return Array.isArray(list) ? list : []
  }, [categories, type])

  const accountsForCurrency = useMemo(() => {
    const code = String(currency || defaultCurrency).toUpperCase()
    return (accounts || []).filter(
      (a) => a.is_active !== false && String(a.currency_code).toUpperCase() === code,
    )
  }, [accounts, currency, defaultCurrency])

  const employeeContacts = useMemo(
    () => (contacts || []).filter((c) => c.kind === 'empleado'),
    [contacts],
  )
  const contactOptions = payrollPreset ? employeeContacts : contacts

  useEffect(() => {
    if (!open) return
    setShowMore(!!item?.id)
    if (item?.id) {
      form.reset({
        type: item.type || 'expense',
        description: item.description || '',
        amount: item.amount != null ? String(item.amount) : '',
        currency: item.currency || defaultCurrency,
        category: item.category || '',
        frequency: item.frequency || 'monthly',
        weekdays: normalizeWeekdays(item.weekdays) || ALL_DAYS,
        next_run: parseLocalDate(item.next_run) || new Date(),
        payment_method: item.payment_method || '',
        contact_id: item.contact_id != null ? String(item.contact_id) : '',
        account_id: item.account_id != null
          ? String(item.account_id)
          : (() => {
              const d = pickDefaultAccount(accounts, item.currency || defaultCurrency)
              return d?.id != null ? String(d.id) : ''
            })(),
        status: item.status === 'pending' ? 'pending' : 'paid',
        end_date: parseLocalDate(item.end_date),
        notes: item.notes || '',
        is_active: item.is_active !== false,
        execution_mode: item.execution_mode === 'reminder' ? 'reminder' : 'auto',
        execution_time: item.execution_time || '',
      })
    } else {
      const d = pickDefaultAccount(accounts, defaultCurrency)
      const salRef = payrollContact?.profile?.base_salary
      const preAmount = salRef != null && Number(salRef) > 0 ? String(salRef) : ''
      const preContact = payrollContactId || ''
      const preDesc = payrollContact?.name
        ? `Sueldo ${payrollContact.name.split(' ')[0]}`
        : 'Sueldo'
      form.reset({
        type: 'expense',
        description: payrollPreset ? preDesc : '',
        amount: payrollPreset ? preAmount : '',
        currency: defaultCurrency,
        category: payrollPreset ? 'Nómina' : '',
        frequency: payrollPreset ? 'biweekly' : 'monthly',
        weekdays: ALL_DAYS,
        next_run: new Date(),
        payment_method: '',
        contact_id: payrollPreset ? preContact : '',
        account_id: d?.id != null ? String(d.id) : '',
        status: 'paid',
        end_date: null,
        notes: payrollPreset
          ? 'Pago de salario (no calcula impuestos ni aportes).'
          : '',
        is_active: true,
        execution_mode: 'auto',
        execution_time: '',
      })
    }
  }, [open, item, defaultCurrency, form, accounts, payrollPreset, payrollContactId, payrollContact])

  useEffect(() => {
    if (!open) return
    const currentId = form.getValues('account_id')
    const ok = accountsForCurrency.some((a) => String(a.id) === String(currentId))
    if (ok) return
    const d = pickDefaultAccount(accountsForCurrency, currency || defaultCurrency)
    form.setValue('account_id', d?.id != null ? String(d.id) : '')
  }, [open, currency, accountsForCurrency, form, defaultCurrency])

  const handleSubmit = (values) => {
    if (isDateInClosedPeriod(values.next_run, closedThrough)) return
    if (values.frequency === 'daily' && (values.weekdays || []).length === 0) {
      form.setError('weekdays', { type: 'required', message: 'Elige al menos un día de la semana' })
      return
    }
    const weekdays = values.frequency === 'daily' ? normalizeWeekdays(values.weekdays) : null
    // Primer pago: si la fecha cae en un día no elegido, pasa al siguiente día elegido.
    const firstRun = weekdays ? snapToWeekday(values.next_run, weekdays) : values.next_run
    const ctx = contextualRecurringErrors(values, {
      needsAccount: accountsForCurrency.length > 0,
      payroll: payrollPreset,
    })
    const ctxKeys = Object.keys(ctx)
    if (ctxKeys.length) {
      ctxKeys.forEach((k) => form.setError(k, { type: 'required', message: ctx[k] }))
      return
    }
    onSubmit({
      id: item?.id,
      type: values.type,
      description: values.description.trim(),
      amount: values.amount,
      currency: values.currency,
      category: values.category,
      frequency: values.frequency,
      weekdays,
      // Si la plantilla tenía días y ya no (todos los días u otra frecuencia), se limpian en la base.
      clear_weekdays: !weekdays && normalizeWeekdays(item?.weekdays) != null,
      next_run: toIsoDate(firstRun),
      payment_method: values.payment_method || null,
      contact_id: values.contact_id ? Number(values.contact_id) : null,
      account_id: values.account_id ? Number(values.account_id) : null,
      status: values.status,
      end_date: toIsoDate(values.end_date),
      notes: values.notes?.trim() || null,
      is_active: values.is_active,
      execution_mode: values.execution_mode || 'auto',
      execution_time: values.execution_time || null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {item?.id
              ? 'Editar repetición'
              : payrollPreset
                ? 'Sueldo de empleado'
                : 'Algo que se repite'}
          </DialogTitle>
          <DialogDescription>
            {payrollPreset
              ? 'Registra el pago en caja de forma periódica. No calcula impuestos ni aportes.'
              : executionMode === 'reminder'
                ? 'Gestia te avisará cuando llegue la fecha para que lo registres tú.'
                : 'Ejemplos: alquiler, nómina, internet. Gestia lo anotará solo cuando llegue la fecha.'}
          </DialogDescription>
        </DialogHeader>

        {nextRunLocked && (
          <PeriodLockedBanner closedThrough={closedThrough} variant="create" />
        )}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
            <FormField
              control={form.control}
              name="type"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>¿Es un ingreso o un gasto?</FormLabel>
                  <Select
                    value={field.value}
                    onValueChange={(v) => {
                      field.onChange(v)
                      form.setValue('category', '')
                    }}
                  >
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="expense">Gasto (sale dinero)</SelectItem>
                      <SelectItem value="income">Ingreso (entra dinero)</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="description"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>¿Cómo lo llamas? <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                  <FormControl>
                    <Input placeholder="Ej: Alquiler del local" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Monto <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                    <FormControl>
                      <Input inputMode="decimal" placeholder="100.00" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="currency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Moneda <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {currencies.map((c) => (
                          <SelectItem key={c.code} value={c.code}>
                            {c.name || c.code} ({c.code})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Categoría <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                    <FormControl>
                      <CategoryCombobox
                        value={field.value}
                        onChange={field.onChange}
                        options={categoryOptions}
                        placeholder="Elige…"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="frequency"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>¿Cada cuánto? <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {frequency === 'daily' && (
              <FormField
                control={form.control}
                name="weekdays"
                render={({ field }) => {
                  const selected = field.value || []
                  const toggle = (n) => {
                    const next = selected.includes(n) ? selected.filter((d) => d !== n) : [...selected, n]
                    field.onChange(next.sort((a, b) => a - b))
                  }
                  return (
                    <FormItem>
                      <FormLabel>¿Qué días de la semana?</FormLabel>
                      <div role="group" aria-label="Días de la semana" className="grid grid-cols-7 gap-1.5">
                        {WEEKDAY_OPTIONS.map((d) => {
                          const on = selected.includes(d.value)
                          return (
                            <button
                              key={d.value}
                              type="button"
                              aria-pressed={on}
                              aria-label={d.name}
                              onClick={() => toggle(d.value)}
                              className={`flex h-11 min-w-0 items-center justify-center rounded-lg border text-sm font-semibold transition-colors ${
                                on
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'border-border bg-background text-muted-foreground hover:border-primary/40'
                              }`}
                            >
                              {d.short}
                            </button>
                          )
                        })}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => field.onChange([...WEEKDAYS_MON_FRI])}>
                          Lunes a viernes
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => field.onChange([...ALL_DAYS])}>
                          Todos los días
                        </Button>
                      </div>
                      <FormDescription>
                        {weekdaysLabel(selected) ? `Solo se anota: ${weekdaysLabel(selected)}.` : 'Se anota todos los días.'}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )
                }}
              />
            )}

            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="next_run"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>Primer pago / próxima fecha <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                    <FormControl>
                      <Calendar
                        value={field.value}
                        onChange={field.onChange}
                        placeholder="Selecciona una fecha"
                        className="h-11"
                        options={{ maxDate: null }}
                      />
                    </FormControl>
                    <FormDescription>Cuándo se anota el primer pago (o el próximo).</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="status"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Al anotarlo, ¿queda pagado?</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="paid">Sí, ya pagado / cobrado</SelectItem>
                        <SelectItem value="pending">No, queda pendiente</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
              {(payrollPreset || contacts?.length > 0) && (
                <FormField
                  control={form.control}
                  name="contact_id"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        {payrollPreset ? <>Empleado <span className="text-destructive" aria-hidden="true">*</span></> : 'Contacto (opcional)'}
                      </FormLabel>
                      <Select value={field.value || '__none'} onValueChange={(v) => field.onChange(v === '__none' ? '' : v)}>
                        <FormControl>
                          <SelectTrigger >
                            <SelectValue placeholder={payrollPreset ? 'Elige empleado' : 'Opcional'} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {!payrollPreset && <SelectItem value="__none">Sin contacto</SelectItem>}
                          {contactOptions.map((c) => (
                            <SelectItem key={c.id} value={String(c.id)}>
                              {c.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {payrollPreset && contactOptions.length === 0 && (
                        <FormDescription>
                          No se encontró el empleado. Vuelve a Plantilla y Nómina y recarga la lista.
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {accountsForCurrency.length > 0 && (
                <FormField
                  control={form.control}
                  name="account_id"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Cuenta / caja <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                      <Select value={field.value || ''} onValueChange={field.onChange}>
                        <FormControl>
                          <SelectTrigger >
                            <SelectValue placeholder="Elige la caja" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {accountsForCurrency.map((a) => (
                            <SelectItem key={a.id} value={String(a.id)}>
                              {a.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </div>

            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
              aria-expanded={showMore}
              aria-controls="repeticion-mas-opciones"
              onClick={() => setShowMore((v) => !v)}
            >
              <span>
                {showMore ? 'Menos opciones' : 'Más opciones'}
                <span className="mt-0.5 block font-normal text-sm text-foreground/75">fecha final, forma de pago, notas</span>
              </span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${showMore ? 'rotate-180' : ''}`} />
            </Button>

            {showMore && (
              <div id="repeticion-mas-opciones" className="space-y-4">
              <FormField
                control={form.control}
                name="end_date"
                render={({ field }) => (
                  <FormItem className="flex flex-col">
                    <FormLabel>Hasta (opcional)</FormLabel>
                    <FormControl>
                      <Calendar
                        value={field.value}
                        onChange={field.onChange}
                        placeholder="Sin fecha de fin"
                        className="h-11"
                        options={{ maxDate: null }}
                      />
                    </FormControl>
                    <FormDescription>Déjalo vacío si no termina.</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            {paymentMethods?.length > 0 && (
              <FormField
                control={form.control}
                name="payment_method"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Forma de pago (opcional)</FormLabel>
                    <Select value={field.value || '__none'} onValueChange={(v) => field.onChange(v === '__none' ? '' : v)}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Opcional" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="__none">Sin especificar</SelectItem>
                        {paymentMethods.map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Notas (opcional)</FormLabel>
                  <FormControl>
                    <Textarea rows={2} placeholder="Algo que quieras recordar…" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
              </div>
            )}

            <FormField
              control={form.control}
              name="execution_mode"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>¿Cómo funciona?</FormLabel>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => field.onChange('auto')}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        field.value === 'auto'
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:border-primary/40'
                      }`}
                    >
                      <div className="text-sm font-medium">Se registra solo</div>
                      <div className="mt-0.5 text-sm text-muted-foreground">
                        Gestia lo anota cuando llega la fecha
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => field.onChange('reminder')}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        field.value === 'reminder'
                          ? 'border-primary bg-primary/5'
                          : 'border-border hover:border-primary/40'
                      }`}
                    >
                      <div className="text-sm font-medium">Recordatorio</div>
                      <div className="mt-0.5 text-sm text-muted-foreground">
                        Te avisa para que lo registres tú
                      </div>
                    </button>
                  </div>
                  <FormMessage />
                </FormItem>
              )}
            />

            {executionMode === 'auto' && (
              <FormField
                control={form.control}
                name="execution_time"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Hora de registro (opcional)</FormLabel>
                    <FormControl>
                      <TimeField {...field} label="Hora de registro" clearable className="max-w-60" />
                    </FormControl>
                    <FormDescription>
                      {field.value
                        ? `Gestia lo registrará a las ${field.value}, aunque no estés conectado.`
                        : 'Sin hora: se registra cuando abras Finanzas.'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="is_active"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between rounded-lg border p-3">
                  <div className="space-y-0.5 pr-3">
                    <FormLabel className="text-base">Activa</FormLabel>
                    <FormDescription>
                      {executionMode === 'reminder'
                        ? 'Si la pausas, Gestia no te avisará.'
                        : 'Si la pausas, Gestia no la anota sola.'}
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
                Cancelar
              </Button>
              <Button type="submit" disabled={submitting || nextRunLocked}>
                {submitting ? 'Guardando…' : item?.id ? 'Guardar cambios' : 'Crear repetición'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
