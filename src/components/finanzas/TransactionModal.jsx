/* eslint-disable react/prop-types */
import { useState, useEffect, useMemo, useRef } from 'react'
import { pickDefaultAccount } from '@/services/accounts'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { parseCalendarDate } from '@/utils/calendarDate'
import { Upload, Check, X, Eye, FileDown, RotateCcw, ChevronDown, Loader2 } from 'lucide-react'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { genClientUuid } from '@/offline/clientUuid'
import { notify } from '@/services/notifications'
import { ensureReceiptFolio } from '@/services/receipts'
import {
  baseAmountFromTransaction,
  buildTaxPersist,
  taxBreakdownFromForm,
} from '@/utils/transactionTax'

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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { Calendar } from '@/components/ui/calendar'
import { Switch } from '@/components/ui/switch'
import { CategoryCombobox } from '@/components/finanzas/CategoryCombobox'
import { PeriodLockedBanner } from '@/components/common/PeriodLockedBanner'
import { isDateInClosedPeriod } from '@/utils/periodLock'
import { useFxGate } from '@/context/FxGateContext'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { formatFileSize, prepareFileOnPick, uploadProblem } from '@/utils/imageCompress'
import { NO_SECTION, rememberSection, sectionOptions, suggestSection } from '@/utils/sections'

const DEFAULT_CATEGORIES = {
  income: [
    'Ventas', 'Servicios Profesionales', 'Inversiones', 'Reembolsos',
    'Consultoría', 'Licencias', 'Dividendos', 'Alquileres',
    'Comisiones', 'Subvenciones', 'Intereses', 'Otros'
  ],
  expense: [
    'Servicios', 'Suministros', 'Transporte', 'Alimentación',
    'Tecnología', 'Marketing', 'Nómina', 'Impuestos',
    'Mantenimiento', 'Seguros', 'Alquiler', 'Capacitación',
    'Software', 'Mobiliario', 'Otros'
  ]
}

const DEFAULT_PAYMENT_METHODS = [
  'Efectivo', 'Transferencia Bancaria', 'Tarjeta de Débito',
  'Tarjeta de Crédito', 'Cheque', 'Depósito Bancario',
  'PayPal', 'Zelle', 'Otro'
]

// P1.13: monto endurecido (sin Infinity/hex/científica). En modo venta (S7) el monto
// se calcula (qty*precio) y se validan producto/cantidad/precio; zod no encadena
// .refine condicional, así que la validación según el modo vive en superRefine.
const AMOUNT_RE = /^\d{1,12}(\.\d{1,2})?$/
const formSchema = z.object({
  type: z.enum(['income', 'expense']),
  date: z.date({ required_error: "La fecha es obligatoria" }),
  amount: z.string().trim().optional(),
  currency: z.string().min(1, "La moneda es obligatoria"),
  category: z.string().min(1, "La categoría es obligatoria"),
  description: z.string().min(3, "La descripción debe tener al menos 3 caracteres"),
  payment_method: z.string().optional(),
  bank_account_id: z.string().optional(),
  account_id: z.string().optional(),
  section_key: z.string().optional(),
  notes: z.string().optional(),
  // CxC/CxP (Fase 1): contacto + estado de cobro/pago + vencimiento (opcionales).
  contact_id: z.string().optional(),
  status: z.enum(['paid', 'pending']).optional(),
  due_date: z.date().nullable().optional(),
  tax_rate: z.string().optional(),
  files: z.any().optional(), // For mock attachment
  // Venta de producto (S7): un producto por venta.
  isSale: z.boolean().optional(),
  sale_product_id: z.string().optional(),
  sale_qty: z.string().optional(),
  sale_unit_price: z.string().optional(),
}).superRefine((data, ctx) => {
  if (data.isSale) {
    if (!data.sale_product_id)
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sale_product_id'], message: 'Selecciona un producto' })
    if (!/^\d{1,9}$/.test(data.sale_qty || '') || Number(data.sale_qty) < 1)
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sale_qty'], message: 'Cantidad inválida (entero mayor que cero)' })
    if (!AMOUNT_RE.test(data.sale_unit_price || '') || Number(data.sale_unit_price) <= 0)
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sale_unit_price'], message: 'Precio inválido (mayor que cero)' })
  } else {
    if (!AMOUNT_RE.test(data.amount || ''))
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['amount'], message: 'Ingresa un monto válido (ej: 1500.50), sin letras ni símbolos.' })
    else if (!(Number.isFinite(Number(data.amount)) && Number(data.amount) > 0))
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['amount'], message: 'El monto debe ser mayor que cero.' })
  }
})

export function TransactionModal({
  open,
  onOpenChange,
  onSubmit,
  categories,
  paymentMethods,
  transaction,
  currencies = [],
  contacts = [],
  products = [],
  accounts = [],
  sections = [], // F4: secciones activas del negocio (vacío = no se muestra nada)
  submitting = false,
  readonly = false,
  closedThrough = null,
  taxSettings = null,
  company = null,
  userId = null,
  businessId = null,
  onVoidSale = null,
}) {
  const { ensureTodayFx } = useFxGate()
  const [isPreview, setIsPreview] = useState(false)
  const [files, setFiles] = useState([])
  // Fotos que se están comprimiendo justo después de elegirlas.
  const [preparingFiles, setPreparingFiles] = useState(0)
  // Peso original de cada archivo preparado (para mostrar «12,0 MB → 180 KB»).
  const originalSizesRef = useRef(new WeakMap())
  // Cambia al abrir/cerrar: una compresión que termina tarde no se cuela en otro movimiento.
  const pickSessionRef = useRef(0)
  const [existingAttachments, setExistingAttachments] = useState([])
  const [deletedAttachments, setDeletedAttachments] = useState([])
  const [showTax, setShowTax] = useState(false)
  // Modo simple por defecto: lo secundario vive tras «Más opciones».
  const [showMore, setShowMore] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const online = useOnlineStatus()

  const defaultCurrency = currencies.find(c => c.is_default)?.code || (currencies.length > 0 ? currencies[0].code : 'USD')
  const defaultAccountId = pickDefaultAccount(accounts, defaultCurrency)?.id
  const defaultTaxRate = Number(taxSettings?.defaultTaxRate) || 0
  const taxLabel = taxSettings?.taxLabel || 'Impuesto'

  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: {
      type: 'expense',
      date: new Date(),
      amount: '',
      currency: defaultCurrency,
      category: '',
      description: '',
      payment_method: '',
      bank_account_id: '',
      account_id: defaultAccountId != null ? String(defaultAccountId) : '',
      section_key: '',
      notes: '',
      contact_id: '',
      status: 'paid',
      due_date: null,
      tax_rate: defaultTaxRate > 0 ? String(defaultTaxRate) : '0',
      isSale: false,
      sale_product_id: '',
      sale_qty: '',
      sale_unit_price: '',
    },
  })

  const hasSections = sections.some((x) => x.active !== false)
  // Primitivo (no el array) como dependencia del reinicio: un `sections` nuevo en cada render no debe reabrir el formulario.
  const suggestedSection = hasSections ? suggestSection(sections, businessId || userId) : ''
  const isEditing = Boolean(transaction?.id) && !String(transaction?.id).startsWith('pending-')
  // UUID de idempotencia (create / venta): se genera en el primer envío y se conserva
  // mientras el modal siga abierto, para que un reintento no duplique la fila.
  const clientUuidRef = useRef(null)

  // Movimiento ya guardado dentro del cierre → solo lectura total.
  const recordPeriodLocked = isEditing && isDateInClosedPeriod(transaction?.date, closedThrough)

  // Reset form when modal opens/closes
  useEffect(() => {
    if (open) {
      if (isEditing) {
        const details = transaction?.details || {}
        const storedRate = Number(transaction?.tax_rate) || 0
        const base = baseAmountFromTransaction(transaction)
        form.reset({
          type: transaction?.type || 'expense',
          date: transaction?.date ? parseCalendarDate(transaction.date) : new Date(),
          amount: base != null ? String(base) : '',
          currency: transaction?.currency || defaultCurrency,
          category: transaction?.category || '',
          description: transaction?.description || '',
          payment_method: details.payment_method || '',
          bank_account_id: details.bank_account_id ? String(details.bank_account_id) : '',
          account_id: (() => {
            if (transaction?.account_id != null) return String(transaction.account_id)
            const def = pickDefaultAccount(accounts, transaction?.currency || defaultCurrency)
            return def?.id != null ? String(def.id) : ''
          })(),
          section_key: transaction?.section_key || '',
          notes: details.notes || '',
          contact_id: transaction?.contact_id != null ? String(transaction.contact_id) : '',
          status: transaction?.status === 'paid' ? 'paid' : 'pending',
          due_date: transaction?.due_date ? parseCalendarDate(transaction.due_date) : null,
          tax_rate: String(storedRate || (defaultTaxRate > 0 ? defaultTaxRate : 0)),
          isSale: false,
          sale_product_id: '',
          sale_qty: '',
          sale_unit_price: '',
        })
        setShowTax(storedRate > 0 || Number(transaction?.tax_amount) > 0 || defaultTaxRate > 0)
        setShowMore(true) // al editar se ve todo (nada oculto).

        const attachments = Array.isArray(details.attachments) ? details.attachments.filter(a => typeof a === 'string' && a.trim() !== '') : []
        setExistingAttachments(attachments)
        setDeletedAttachments([])
      } else {
        const accId = pickDefaultAccount(accounts, defaultCurrency)?.id
        form.reset({
          type: 'expense',
          date: new Date(),
          amount: '',
          currency: defaultCurrency,
          category: '',
          description: '',
          payment_method: '',
          bank_account_id: '',
          account_id: accId != null ? String(accId) : '',
          section_key: suggestedSection,
          notes: '',
          contact_id: '',
          status: 'paid',
          due_date: null,
          tax_rate: defaultTaxRate > 0 ? String(defaultTaxRate) : '0',
          isSale: false,
          sale_product_id: '',
          sale_qty: '',
          sale_unit_price: '',
        })
        setShowTax(defaultTaxRate > 0)
        // Con impuesto por defecto el cálculo lo incluye: que no quede oculto.
        setShowMore(defaultTaxRate > 0)
        setExistingAttachments([])
        setDeletedAttachments([])
      }
      setIsPreview(false)
      setFiles([])
      pickSessionRef.current += 1
      setPreparingFiles(0)
    }
  }, [open, form, isEditing, transaction, defaultCurrency, defaultTaxRate, accounts, suggestedSection])

  const watchedValues = form.watch()

  // Alta o edición con fecha elegida dentro del cierre: se puede cambiar la fecha,
  // pero no guardar hasta salir del período cerrado.
  const formDatePeriodLocked = !recordPeriodLocked && isDateInClosedPeriod(watchedValues.date, closedThrough)
  const effectiveReadonly = readonly || recordPeriodLocked

  const selectedSaleProduct = products.find(p => String(p.id) === String(watchedValues.sale_product_id))

  // Modo venta (S7): el monto se calcula (qty*precio) y la moneda = la del producto, de
  // modo que el preview y el "Total Estimado" reutilizan el form. La categoría se fija a
  // "Ventas" una sola vez al activar el switch (no aquí, para no pisar al usuario).
  useEffect(() => {
    if (!watchedValues.isSale) return
    const qty = Number(watchedValues.sale_qty)
    const price = Number(watchedValues.sale_unit_price)
    const total = qty > 0 && price > 0 ? qty * price : 0
    form.setValue('amount', total ? String(total) : '')
    if (selectedSaleProduct?.currency) form.setValue('currency', selectedSaleProduct.currency)
  }, [watchedValues.isSale, watchedValues.sale_qty, watchedValues.sale_unit_price, selectedSaleProduct, form])

  // Use props if available, otherwise fallback to defaults
  const availableCategories = categories && categories[watchedValues.type]?.length > 0
    ? categories[watchedValues.type]
    : DEFAULT_CATEGORIES[watchedValues.type]

  const categoryOptions = Array.from(
    new Set([watchedValues.category, ...(availableCategories || [])].filter(Boolean))
  )

  const availablePaymentMethods = paymentMethods && paymentMethods.length > 0
    ? paymentMethods
    : DEFAULT_PAYMENT_METHODS

  const paymentMethodOptions = Array.from(
    new Set([watchedValues.payment_method, ...(availablePaymentMethods || [])].filter(Boolean))
  )

  const accountsForCurrency = useMemo(() => {
    const code = String(watchedValues.currency || defaultCurrency).toUpperCase()
    return (accounts || []).filter(
      (a) => a.is_active !== false && String(a.currency_code).toUpperCase() === code,
    )
  }, [accounts, watchedValues.currency, defaultCurrency])

  // Si cambia la moneda, alinear la cuenta a una de esa moneda.
  useEffect(() => {
    if (!open) return
    const cur = watchedValues.currency
    if (!cur) return
    const currentId = watchedValues.account_id
    const stillValid = accountsForCurrency.some((a) => String(a.id) === String(currentId))
    if (stillValid) return
    const def = pickDefaultAccount(accountsForCurrency, cur)
    form.setValue('account_id', def?.id != null ? String(def.id) : '')
  }, [open, watchedValues.currency, accountsForCurrency, watchedValues.account_id, form, accounts])

  // Todo se revisa AL ELEGIR el archivo, no al guardar: formato, compresión de la foto y
  // tope de 2 MB sobre lo que se subirá. Lo que no cabe se avisa en el momento.
  const addFiles = async (e) => {
    const picked = Array.from(e.target.files || [])
    e.target.value = '' // permite volver a elegir el mismo archivo
    const candidates = picked.filter((file) => {
      const problem = uploadProblem(file, 'receipt')
      if (problem) notify.error(problem)
      return !problem
    })
    if (candidates.length === 0) return
    const session = pickSessionRef.current
    setPreparingFiles((n) => n + candidates.length)
    for (const file of candidates) {
      try {
        const ready = await prepareFileOnPick(file, 'receipt')
        if (session !== pickSessionRef.current) return
        originalSizesRef.current.set(ready, file.size)
        setFiles((prev) => [...prev, ready])
      } catch (err) {
        if (session !== pickSessionRef.current) return
        const reason = err?.message || 'No se pudo preparar el archivo.'
        notify.error(reason.includes(file.name) ? reason : `«${file.name}»: ${reason}`)
      } finally {
        if (session === pickSessionRef.current) setPreparingFiles((n) => Math.max(0, n - 1))
      }
    }
  }

  const handleFileChange = (e) => {
    if (!online) {
      notify.info('Sin conexión no se pueden adjuntar archivos. Guarda el movimiento y añade el comprobante cuando vuelvas a estar en línea.')
      e.target.value = ''
      return
    }
    addFiles(e)
  }

  const removeExistingAttachment = (attachment) => {
    setExistingAttachments((prev) => prev.filter((a) => a !== attachment))
    setDeletedAttachments((prev) => [...prev, attachment])
  }

  const handleSubmit = async (data) => {
    if (effectiveReadonly || formDatePeriodLocked) return
    if (preparingFiles > 0) {
      notify.info('Espera un momento: se están preparando las fotos adjuntas.')
      return
    }
    // Campos obligatorios según el caso (criterio Odoo): la caja siempre que exista una
    // para la moneda; contacto y vencimiento cuando queda por cobrar / por pagar.
    const missing = []
    if (accountsForCurrency.length > 0 && !data.account_id) {
      missing.push(['account_id', 'Elige la caja donde entra o sale el dinero'])
    }
    if (data.status === 'pending') {
      if (!data.contact_id) {
        missing.push(['contact_id', data.type === 'income' ? 'Indica quién te debe' : 'Indica a quién le debes'])
      }
      if (!data.due_date) missing.push(['due_date', 'Indica la fecha de vencimiento'])
    }
    if (missing.length > 0) {
      missing.forEach(([name, message]) => form.setError(name, { type: 'manual', message }))
      return
    }
    if (!isPreview) {
      setIsPreview(true)
      return
    }
    // Adjuntos offline: bloquear File/Blob (decisión Capa C #4). Solo URLs string.
    if (!online && files.length > 0) {
      notify.info('Sin conexión no se pueden adjuntar archivos. Se guardará el movimiento sin comprobantes nuevos.')
      setFiles([])
    }
    const mergedAttachments = online
      ? [...existingAttachments, ...files]
      : [...existingAttachments]
    const baseForTax = data.isSale
      ? Number(data.sale_qty) * Number(data.sale_unit_price)
      : Number(data.amount)
    const taxPersist = buildTaxPersist({
      baseAmount: baseForTax,
      taxRate: showTax ? Number(data.tax_rate) || 0 : 0,
    })
    const payload = {
      ...data,
      id: transaction?.id,
      amount: taxPersist.amount,
      tax_rate: taxPersist.tax_rate,
      tax_amount: taxPersist.tax_amount,
      contact_id: data.contact_id ? Number(data.contact_id) : null,
      account_id: data.account_id ? Number(data.account_id) : null,
      // F4: solo viaja si el negocio tiene secciones (sin la migración la columna no existe).
      section_key: hasSections ? (data.section_key || null) : undefined,
      // Conservar abonos previos al editar (el servicio recalcula 'partial'/'paid').
      paid_amount: transaction?.paid_amount,
      attachments: mergedAttachments,
      deleted_attachments: online ? deletedAttachments : [],
    }
    // Venta de producto (S7): adjunta la línea; el padre detecta isSale y llama register_sale.
    if (data.isSale) {
      payload.isSale = true
      payload.product_id = Number(data.sale_product_id)
      payload.qty = Number(data.sale_qty)
      payload.unit_price = Number(data.sale_unit_price)
      // register_sale usa unit_price*qty como amount; tax se aplica en createTransaction solo
      // si el padre reenvía tax_* — mantener amount total coherente.
    }
    // Idempotencia outbox: mismo UUID en reintentos de este create (venta o normal).
    if (!isEditing) {
      if (!clientUuidRef.current) clientUuidRef.current = genClientUuid()
      payload.client_uuid = clientUuidRef.current
    }

    // Moneda no-base + fecha de hoy → sella fx; exige tasa actualizada.
    const txDate =
      data.date instanceof Date
        ? format(data.date, 'yyyy-MM-dd')
        : String(data.date || '').slice(0, 10)
    const needsTodayFx =
      Boolean(data.currency) &&
      data.currency !== defaultCurrency &&
      txDate === todayLocalIso()
    if (needsTodayFx) {
      try {
        const ok = await ensureTodayFx({ reasonKey: 'finance_today_fx' })
        if (!ok) return
      } catch {
        return
      }
    }

    if (hasSections && !isEditing) rememberSection(businessId || userId, data.section_key)
    onSubmit(payload)
  }

  const calculateTotal = () => {
    // P1.13: evita mostrar "NaN" en "Total Estimado" mientras el monto es inválido.
    const base = watchedValues.isSale
      ? Number(watchedValues.sale_qty) * Number(watchedValues.sale_unit_price)
      : Number(watchedValues.amount)
    if (!(Number.isFinite(base) && base > 0)) return 0
    if (!showTax) return base
    return taxBreakdownFromForm({
      baseAmount: base,
      taxRate: Number(watchedValues.tax_rate) || 0,
    }).total
  }

  const liveTax = (() => {
    const base = watchedValues.isSale
      ? Number(watchedValues.sale_qty) * Number(watchedValues.sale_unit_price)
      : Number(watchedValues.amount)
    if (!(Number.isFinite(base) && base > 0) || !showTax) {
      return { base: 0, taxRate: 0, taxAmount: 0, total: 0 }
    }
    return taxBreakdownFromForm({
      baseAmount: base,
      taxRate: Number(watchedValues.tax_rate) || 0,
    })
  })()

  const handleDownloadPdf = async () => {
    if (!transaction?.id || String(transaction.id).startsWith('pending-')) {
      notify.info('Guarda el movimiento antes de descargar el comprobante.')
      return
    }
    setPdfBusy(true)
    try {
      const folio = await ensureReceiptFolio(transaction.id, userId, businessId)
      const { downloadReceiptPdf } = await import('@/utils/receiptPdf')
      await downloadReceiptPdf({
        transaction: { ...transaction, document_folio: folio },
        company,
        taxLabel,
        folio,
      })
    } catch (err) {
      notify.error(err?.message || 'No se pudo generar el comprobante')
    } finally {
      setPdfBusy(false)
    }
  }

  const isImageAttachment = (value) => {
    if (typeof value !== 'string') return false
    if (/^data:image\//i.test(value)) return true
    const clean = value.split('?')[0].toLowerCase()
    return clean.endsWith('.png') || clean.endsWith('.jpg') || clean.endsWith('.jpeg') || clean.endsWith('.webp') || clean.endsWith('.gif') || clean.endsWith('.svg')
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      onOpenChange(nextOpen)
      if (!nextOpen) {
        form.reset()
        setExistingAttachments([])
        setDeletedAttachments([])
        setFiles([])
        pickSessionRef.current += 1
        setPreparingFiles(0)
        setIsPreview(false)
        clientUuidRef.current = null
      }
    }}>
      <DialogContent size="lg" className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl flex items-center gap-2">
            {isPreview ? (
              <>
                <Eye className="w-5 h-5 text-primary" /> Confirmar Detalles
              </>
            ) : (
              <>
                {effectiveReadonly ? 'Ver Movimiento' : isEditing ? 'Editar Movimiento' : watchedValues.type === 'income' ? 'Registrar Ingreso' : 'Registrar Gasto'}
              </>
            )}
          </DialogTitle>
          <DialogDescription>
            {transaction?.status === 'void'
              ? 'Esta venta está anulada. El producto volvió al almacén y el dinero ya no cuenta en la caja.'
              : recordPeriodLocked
              ? 'Este movimiento pertenece a un período cerrado.'
              : effectiveReadonly
                ? 'Detalle del movimiento financiero (solo lectura).'
                : isPreview
                  ? 'Revisa la información antes de guardar el movimiento.'
                  : isEditing
                    ? 'Actualiza los campos del movimiento financiero.'
                    : 'Completa los campos para registrar un nuevo movimiento financiero.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-6">
            {recordPeriodLocked && (
              <PeriodLockedBanner closedThrough={closedThrough} variant="view" />
            )}
            {formDatePeriodLocked && (
              <PeriodLockedBanner closedThrough={closedThrough} variant="create" />
            )}
            <fieldset disabled={effectiveReadonly} className="space-y-6 m-0 p-0 border-0 min-w-0 disabled:cursor-not-allowed disabled:opacity-95">
            {!isPreview ? (
              <>
                {!isEditing && !effectiveReadonly && products.length > 0 && (
                  <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3">
                    <div className="min-w-0">
                      <FormLabel className="text-sm font-medium">Es venta de producto</FormLabel>
                      <p className="text-xs text-muted-foreground">Descuenta stock y sella el costo automáticamente.</p>
                    </div>
                    <Switch
                      checked={!!watchedValues.isSale}
                      onCheckedChange={(checked) => {
                        form.setValue('isSale', checked)
                        if (checked) {
                          form.setValue('type', 'income')
                          form.setValue('category', 'Ventas')
                        }
                      }}
                    />
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="type"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Tipo de Movimiento</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange} disabled={effectiveReadonly}>
                          <FormControl>
                            <SelectTrigger >
                              <SelectValue placeholder="Selecciona tipo" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="income">Ingreso</SelectItem>
                            <SelectItem value="expense">Gasto</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="date"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Fecha del movimiento</FormLabel>
                        <FormControl>
                          <Calendar
                            value={field.value}
                            onChange={field.onChange}
                            placeholder="Selecciona una fecha"
                            className="h-11"
                            disabled={effectiveReadonly}
                          />
                        </FormControl>
                        <FormDescription>
                          Cuándo ocurrió el hecho (p. ej. la compra). La fecha en que lo registras en Gestia se guarda aparte (auditoría).
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {watchedValues.isSale && (
                  <div className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
                    <FormField
                      control={form.control}
                      name="sale_product_id"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Producto <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                          <Select
                            value={field.value}
                            onValueChange={(v) => {
                              field.onChange(v)
                              const p = products.find(pr => String(pr.id) === String(v))
                              if (p && p.unit_price != null) form.setValue('sale_unit_price', String(p.unit_price))
                            }}
                          >
                            <FormControl>
                              <SelectTrigger >
                                <SelectValue placeholder="Selecciona un producto" />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent className="max-h-[200px]">
                              {products.map(p => (
                                <SelectItem key={p.id} value={String(p.id)}>
                                  {p.name} (Stock: {p.stock})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <FormField
                        control={form.control}
                        name="sale_qty"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Cantidad <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                            <FormControl>
                              <Input type="number" min="1" placeholder="0" {...field} />
                            </FormControl>
                            {selectedSaleProduct && (
                              <FormDescription>Disponible: {selectedSaleProduct.stock}</FormDescription>
                            )}
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="sale_unit_price"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Precio de venta (unitario)</FormLabel>
                            <FormControl>
                              <Input placeholder="0.00" {...field} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-md bg-background/60 px-3 py-2 text-sm">
                      <span className="text-muted-foreground">Total de la venta</span>
                      <span className="font-semibold tabular-nums">{calculateTotal().toFixed(2)} {watchedValues.currency}</span>
                    </div>
                  </div>
                )}

                {!watchedValues.isSale && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={form.control}
                    name="amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Monto <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                        <FormControl>
                          <Input placeholder="0.00" {...field} />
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
                        <FormLabel>Moneda</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange} disabled={effectiveReadonly}>
                          <FormControl>
                            <SelectTrigger >
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {currencies.map(c => (
                              <SelectItem key={c.code} value={c.code}>{c.code}</SelectItem>
                            ))}
                            {currencies.length === 0 && (
                              <SelectItem value="USD">USD</SelectItem>
                            )}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                )}

                {/* Esenciales: lo que se llena en un gasto/ingreso simple. */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                            placeholder="Selecciona una categoría"
                            disabled={effectiveReadonly}
                            triggerClassName="h-11"
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {accountsForCurrency.length > 0 && (
                    <FormField
                      control={form.control}
                      name="account_id"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Cuenta / caja <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                          <Select
                            value={field.value || ''}
                            onValueChange={field.onChange}
                            disabled={effectiveReadonly}
                          >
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
                          <FormDescription>
                            Dónde entra o sale este dinero ({watchedValues.currency}).
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>

                {hasSections && (
                  <FormField
                    control={form.control}
                    name="section_key"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Sección</FormLabel>
                        <Select
                          value={field.value || NO_SECTION}
                          onValueChange={(v) => field.onChange(v === NO_SECTION ? '' : v)}
                          disabled={effectiveReadonly}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Sin sección" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value={NO_SECTION}>Sin sección</SelectItem>
                            {sectionOptions(sections, transaction?.section_key).map((s) => (
                              <SelectItem key={s.key} value={s.key}>{s.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormDescription>
                          Solo para tus reportes: no cambia saldos ni cajas.
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Descripción <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                      <FormControl>
                        <Input placeholder="Ej: Pago de factura de luz..." {...field} />
                      </FormControl>
                      <FormDescription>
                        Breve detalle del movimiento.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {/* Estado + (si queda pendiente) contacto y vencimiento en la misma fila. */}
                <div className={watchedValues.status === 'pending'
                  ? 'grid grid-cols-1 items-start gap-4 sm:grid-cols-2 md:grid-cols-3'
                  : 'grid grid-cols-1 gap-4 sm:grid-cols-2'}>
                  <FormField
                    control={form.control}
                    name="status"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Estado</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange} disabled={effectiveReadonly}>
                          <FormControl>
                            <SelectTrigger >
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value="paid">Pagado</SelectItem>
                            <SelectItem value="pending">{watchedValues.type === 'income' ? 'Por cobrar' : 'Por pagar'}</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  {watchedValues.status === 'pending' && (
                    <FormField
                      control={form.control}
                      name="contact_id"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Contacto <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                          <Select
                            value={field.value || ''}
                            onValueChange={field.onChange}
                            disabled={effectiveReadonly}
                          >
                            <FormControl>
                              <SelectTrigger >
                                <SelectValue placeholder={watchedValues.type === 'income' ? '¿Quién te debe?' : '¿A quién le debes?'} />
                              </SelectTrigger>
                            </FormControl>
                            <SelectContent className="max-h-[200px]">
                              {contacts.map((c) => (
                                <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}

                  {watchedValues.status === 'pending' && (
                    <FormField
                      control={form.control}
                      name="due_date"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Fecha de vencimiento <span className="text-destructive" aria-hidden="true">*</span></FormLabel>
                          <FormControl>
                            <Calendar
                              value={field.value}
                              onChange={field.onChange}
                              placeholder="Selecciona el vencimiento"
                              className="h-10"
                              options={{ maxDate: null }}
                              disabled={effectiveReadonly}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                </div>

                {!effectiveReadonly && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
                    aria-expanded={showMore}
                    aria-controls="movimiento-mas-opciones"
                    onClick={() => setShowMore((v) => !v)}
                  >
                    <span>{showMore ? 'Menos opciones' : 'Más opciones'}<span className="mt-0.5 block font-normal text-sm text-foreground/75">método de pago, {taxLabel.toLowerCase()}, contacto, notas, comprobantes</span></span>
                    <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${showMore ? 'rotate-180' : ''}`} />
                  </Button>
                )}

                {(showMore || effectiveReadonly) && (
                <div id="movimiento-mas-opciones" className="space-y-6">
                  <FormField
                    control={form.control}
                    name="payment_method"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Método de Pago</FormLabel>
                        <Select value={field.value} onValueChange={field.onChange} disabled={effectiveReadonly}>
                          <FormControl>
                            <SelectTrigger >
                              <SelectValue placeholder="Selecciona método" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {paymentMethodOptions.map((method) => (
                              <SelectItem key={method} value={method}>{method}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                {!showTax ? (
                  <div className="flex justify-start">
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11 text-sm font-medium text-foreground"
                      onClick={() => {
                        setShowTax(true)
                        if (!form.getValues('tax_rate') || form.getValues('tax_rate') === '0') {
                          form.setValue('tax_rate', defaultTaxRate > 0 ? String(defaultTaxRate) : '')
                        }
                      }}
                    >
                      Añadir {taxLabel.toLowerCase()} (opcional)
                    </Button>
                  </div>
                ) : (
                  <div className="rounded-lg border bg-muted/20 p-3 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium">{taxLabel}</p>
                      {defaultTaxRate <= 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setShowTax(false)
                            form.setValue('tax_rate', '0')
                          }}
                        >
                          Ocultar
                        </Button>
                      )}
                    </div>
                    <FormField
                      control={form.control}
                      name="tax_rate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Tasa %</FormLabel>
                          <FormControl>
                            <Input
                              
                              inputMode="decimal"
                              placeholder="0"
                              {...field}
                            />
                          </FormControl>
                          <FormDescription>
                            El monto de arriba es la base. El total incluye {taxLabel.toLowerCase()}.
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    {liveTax.taxAmount > 0 && (
                      <div className="grid grid-cols-2 gap-2 text-sm">
                        <span className="text-muted-foreground">Base</span>
                        <span className="text-right tabular-nums">{liveTax.base.toFixed(2)} {watchedValues.currency}</span>
                        <span className="text-muted-foreground">{taxLabel}</span>
                        <span className="text-right tabular-nums">{liveTax.taxAmount.toFixed(2)} {watchedValues.currency}</span>
                      </div>
                    )}
                  </div>
                )}

                                {watchedValues.status !== 'pending' && (
                <div className="grid grid-cols-1 gap-4">
                  <FormField
                    control={form.control}
                    name="contact_id"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Contacto (opcional)</FormLabel>
                        <Select
                          value={field.value || 'none'}
                          onValueChange={(v) => field.onChange(v === 'none' ? '' : v)}
                          disabled={effectiveReadonly}
                        >
                          <FormControl>
                            <SelectTrigger >
                              <SelectValue placeholder="Sin contacto" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent className="max-h-[200px]">
                            <SelectItem value="none">Sin contacto</SelectItem>
                            {contacts.map((c) => (
                              <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                </div>
                )}

                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Notas Adicionales</FormLabel>
                      <FormControl>
                        <Textarea placeholder="Cualquier detalle extra..." {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="space-y-2">
                  <FormLabel>Adjuntar Comprobantes (Opcional)</FormLabel>
                  {!online ? (
                    <div className="rounded-md border border-dashed border-warning/40 bg-warning/5 p-4 text-sm text-muted-foreground">
                      Sin conexión no se pueden adjuntar comprobantes. Guarda el movimiento y añade la foto cuando vuelvas a estar en línea.
                    </div>
                  ) : files.length === 0 && existingAttachments.length === 0 && preparingFiles === 0 ? (
                    <div className="border-2 border-dashed rounded-md p-6 flex flex-col items-center justify-center text-muted-foreground hover:bg-accent/50 transition-colors cursor-pointer relative overflow-hidden">
                      <Input
                        type="file"
                        multiple
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                        onChange={handleFileChange}
                        accept="image/*,.pdf"
                        title=""
                      />
                      <Upload className="h-8 w-8 mb-2" />
                      <p className="text-sm">Toca para elegir archivos</p>
                      <p className="mt-1 text-center text-xs">Fotos (se comprimen al elegirlas) o PDF de hasta 2 MB</p>
                    </div>
                  ) : (
                    <div className="mt-2 rounded-md border bg-muted/10 p-4">
                      <div className="flex flex-wrap gap-4">
                        {existingAttachments.map((att, idx) => {
                          if (typeof att !== 'string') return null;
                          const isImg = isImageAttachment(att);
                          return (
                            <div key={`existing-${idx}`} className="relative group rounded-md border bg-background p-2 w-32 flex flex-col items-center shadow-sm">
                              {isImg ? (
                                <img src={att} alt="Vista previa del comprobante" className="h-24 w-full object-cover rounded-sm" />
                              ) : (
                                <div className="h-24 w-full flex items-center justify-center bg-muted rounded-sm">
                                  <span className="text-xs font-medium uppercase break-all px-2 text-center text-muted-foreground">Archivo</span>
                                </div>
                              )}
                              <Button
                                type="button"
                                size="icon"
                                variant="destructive"
                                className="absolute -top-2 -right-2 h-6 w-6 rounded-full opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shadow-sm z-20"
                                onClick={() => removeExistingAttachment(att)}
                                title="Eliminar"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          )
                        })}

                        {files.map((file, idx) => {
                          const isImg = file.type.startsWith('image/');
                          const previewUrl = isImg ? URL.createObjectURL(file) : null;
                          return (
                            <div key={`file-${idx}`} className="relative group rounded-md border bg-background p-2 w-32 flex flex-col items-center shadow-sm">
                              {isImg ? (
                                <img src={previewUrl} alt="Vista previa del comprobante" className="h-24 w-full object-cover rounded-sm" />
                              ) : (
                                <div className="h-24 w-full flex items-center justify-center bg-muted rounded-sm">
                                  <span className="text-xs font-medium uppercase break-all px-2 text-center text-muted-foreground line-clamp-2">{file.name}</span>
                                </div>
                              )}
                              <span className="mt-1 w-full truncate text-center text-xs text-muted-foreground">
                                {originalSizesRef.current.get(file) > file.size
                                  ? `${formatFileSize(originalSizesRef.current.get(file))} → ${formatFileSize(file.size)}`
                                  : formatFileSize(file.size)}
                              </span>
                              <Button
                                type="button"
                                size="icon"
                                variant="destructive"
                                className="absolute -top-2 -right-2 h-6 w-6 rounded-full opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shadow-sm z-20"
                                onClick={() => {
                                  setFiles(prev => prev.filter((_, i) => i !== idx));
                                }}
                                title="Eliminar"
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </div>
                          )
                        })}
                        
                        {preparingFiles > 0 && (
                          <div role="status" className="flex w-32 h-[114px] flex-col items-center justify-center gap-1 rounded-md border bg-muted/50 px-2 text-center text-xs text-muted-foreground">
                            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                            Preparando {preparingFiles === 1 ? 'foto' : `${preparingFiles} fotos`}…
                          </div>
                        )}

                        <div className="relative flex items-center justify-center w-32 h-[114px] border-2 border-dashed rounded-md hover:bg-accent/50 cursor-pointer overflow-hidden">
                          <Input
                            type="file"
                            multiple
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                            onChange={addFiles}
                            accept="image/*,.pdf"
                            title=""
                          />
                          <div className="flex flex-col items-center text-muted-foreground">
                            <Upload className="h-5 w-5 mb-1" />
                            <span className="text-[10px] uppercase font-medium">Más</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                </div>
                )}

                {/* Live Totals */}
                <div className="bg-muted/50 p-4 rounded-lg flex justify-between items-center">
                  <span className="font-medium">Total Estimado:</span>
                  <span className="text-xl font-bold">
                    {calculateTotal().toFixed(2)} {watchedValues.currency}
                  </span>
                </div>
              </>
            ) : (
              <div className="space-y-4">
                <div className="bg-muted p-4 rounded-md space-y-3 text-sm">
                  <div className="grid grid-cols-2 gap-2">
                    <span className="font-medium">Tipo:</span>
                    <span className="capitalize">{watchedValues.type === 'income' ? 'Ingreso' : 'Gasto'}</span>

                    <span className="font-medium">Fecha del movimiento:</span>
                    <span>{watchedValues.date ? format(watchedValues.date, 'PPP', { locale: es }) : 'Sin fecha'}</span>

                    <span className="font-medium">Categoría:</span>
                    <span>{watchedValues.category}</span>

                    <span className="font-medium">Monto{showTax && liveTax.taxAmount > 0 ? ' (base)' : ''}:</span>
                    <span>{(Number(watchedValues.amount) || 0).toFixed(2)} {watchedValues.currency}</span>

                    {showTax && liveTax.taxAmount > 0 && (
                      <>
                        <span className="font-medium">{taxLabel} ({liveTax.taxRate}%):</span>
                        <span>{liveTax.taxAmount.toFixed(2)} {watchedValues.currency}</span>
                      </>
                    )}

                    <span className="font-medium">Estado:</span>
                    <span>{watchedValues.status === 'paid' ? 'Pagado' : (watchedValues.type === 'income' ? 'Por cobrar' : 'Por pagar')}</span>

                    {watchedValues.contact_id && (
                      <>
                        <span className="font-medium">Contacto:</span>
                        <span>{contacts.find(c => String(c.id) === String(watchedValues.contact_id))?.name || '-'}</span>
                      </>
                    )}

                    {watchedValues.status === 'pending' && watchedValues.due_date && (
                      <>
                        <span className="font-medium">Vence:</span>
                        <span>{format(watchedValues.due_date, 'PPP', { locale: es })}</span>
                      </>
                    )}

                    <span className="font-medium text-lg text-primary">Total:</span>
                    <span className="font-bold text-lg text-primary">{calculateTotal().toFixed(2)} {watchedValues.currency}</span>
                  </div>

                  <div className="border-t pt-2 mt-2">
                    <span className="font-medium block mb-1">Descripción:</span>
                    <p className="text-muted-foreground">{watchedValues.description}</p>
                  </div>

                  {files.length > 0 && (
                    <div className="border-t pt-2 mt-2">
                      <span className="font-medium block mb-2">Adjuntos nuevos:</span>
                      <div className="flex gap-2 flex-wrap">
                        {files.map((f, i) => {
                          const isImg = f.type.startsWith('image/');
                          return isImg ? (
                            <img key={i} src={URL.createObjectURL(f)} alt="preview" className="h-16 w-16 object-cover rounded border bg-background" />
                          ) : (
                            <div key={i} className="h-16 px-3 flex items-center justify-center bg-muted rounded border text-xs text-muted-foreground max-w-[120px] truncate">{f.name}</div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {existingAttachments.length > 0 && (
                    <div className="border-t pt-2 mt-2">
                      <span className="font-medium block mb-2">Adjuntos actuales:</span>
                      <div className="flex gap-2 flex-wrap">
                        {existingAttachments.map((a, idx) => {
                          if (typeof a !== 'string') return null;
                          const isImg = isImageAttachment(a);
                          return isImg ? (
                            <img key={idx} src={a} alt="preview" className="h-16 w-16 object-cover rounded border bg-background" />
                          ) : (
                            <div key={idx} className="h-16 px-3 flex items-center justify-center bg-muted rounded border text-xs text-muted-foreground">Archivo</div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
            </fieldset>

            <DialogFooter className="gap-2 sm:gap-0 flex-col-reverse sm:flex-row sm:justify-end">
              {effectiveReadonly ? (
                <>
                  {isEditing && onVoidSale && (
                    <Button
                      type="button"
                      variant="destructive"
                      className="w-full sm:w-auto"
                      onClick={onVoidSale}
                    >
                      <RotateCcw className="w-4 h-4 mr-2" />
                      Anular venta
                    </Button>
                  )}
                  {isEditing && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="w-full sm:w-auto"
                      loading={pdfBusy}
                      onClick={handleDownloadPdf}
                    >
                      <FileDown className="w-4 h-4 mr-2" />
                      Comprobante PDF
                    </Button>
                  )}
                  <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
                    Cerrar
                  </Button>
                </>
              ) : (
                <>
                  {isPreview && (
                    <Button type="button" variant="outline" onClick={() => setIsPreview(false)}>
                      Volver a editar
                    </Button>
                  )}
                  <Button
                    type="submit"
                    loading={isPreview && submitting}
                    className="w-full sm:w-auto"
                    disabled={formDatePeriodLocked || preparingFiles > 0}
                  >
                    {isPreview ? (
                      <>
                        <Check className="w-4 h-4 mr-2" /> {isEditing ? 'Confirmar y Actualizar' : 'Confirmar y Guardar'}
                      </>
                    ) : (
                      'Revisar Datos'
                    )}
                  </Button>
                </>
              )}
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  )
}
