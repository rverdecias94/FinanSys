import { useEffect, useMemo, useState, useRef, useCallback } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient, onlineManager, useIsRestoring } from '@tanstack/react-query'
import { listTransactions, getTransactionById, getFinanceCategories, getPaymentMethods, getFilteredTotals, exportTransactions, reverseSale, uploadPendingAttachments } from '@/services/finanzas'
import { listProductsForSelection } from '@/services/almacen'
import { listContacts } from '@/services/contacts'
import { listAccounts } from '@/services/accounts'
import { getBusinessSettings } from '@/services/businessSettings'
import { AccountBalancesCard, OPEN_TRANSFER_EVENT } from '@/components/finanzas/AccountBalancesCard'
import { TotalDrilldownDialog } from '@/components/finanzas/TotalDrilldownDialog'
import { CategoryBudgetCard } from '@/components/finanzas/CategoryBudgetCard'
import { CategoryCombobox } from '@/components/finanzas/CategoryCombobox'
import { getCategoryBudgetStatus, currentMonthDate } from '@/services/categoryBudgets'
import { Button } from '@/components/ui/button'
import { ArrowLeftRight, Receipt, Wallet, Plus, TrendingUp, TrendingDown, Pencil, Eye, Clock, ChevronRight, ChevronDown, MoreHorizontal, Repeat, Users, SlidersHorizontal, LayoutList, PieChart } from 'lucide-react'
import { PendingSyncRow } from '@/components/common/PendingSyncRow'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { useCurrency } from '@/context/CurrencyContext'
import { PermissionGuard, usePermissionCheck, ActionButtons } from '@/components/common/PermissionGuard'
import { usePermissions } from '@/context/PermissionContext'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { canVoidSale } from '@/utils/voidSale'
import { TransactionModal } from '@/components/finanzas/TransactionModal'
import { useSections } from '@/hooks/useSections'
import { RecurringPanel } from '@/components/finanzas/RecurringPanel'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { SectionSwitcher } from '@/components/navigation/SectionSwitcher'
import { Skeleton } from '@/components/ui/skeleton'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Label } from '@/components/ui/label'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { Badge } from '@/components/ui/badge'
import DateRangeFilter from '@/components/common/DateRangeFilter'
import { ResponsiveListing, LISTING_PAGE_SIZE, LISTING_MOBILE_PAGE_SIZE } from '@/components/common/ResponsiveListing'
import { PlanLimitFeedback } from '@/components/common/PlanLimitFeedback'
import { ExportButton } from '@/components/common/ExportButton'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { usePeriodLock } from '@/hooks/usePeriodLock'
import { TX_CREATE_KEY, TX_UPDATE_KEY } from '@/offline/mutationDefaults'
import { serializeTransactionPayload } from '@/offline/serializeMutation'
import {
  applyOptimisticCreate,
  applyOptimisticOpenAccount,
  applyOptimisticUpdate,
  buildOptimisticUpdatePatch,
  buildPendingTransactionRow,
  clearOptimisticPending,
  findTransactionInCache,
  restoreTransactionRow,
} from '@/offline/optimisticTransactions'

/** Compara solo el día de calendario (ignora hora / TZ de ISO). */
function sameCalendarDay(a, b) {
  if (!a || !b) return true
  // `a` = fecha del hecho (date-only, calendario local); `b` = created_at (instante real).
  const da = parseCalendarDate(a) || new Date(a)
  const db = new Date(b)
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return true
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate()
}
import { parseCalendarDate } from '@/utils/calendarDate'
import { countQueuedMutations } from '@/offline/syncEngine'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import { removeOpenAccountById, restoreOpenAccountRow } from '@/offline/optimisticPayments'
import {
  applyOptimisticMovementCreate,
  applyOptimisticStockDelta,
  buildPendingMovementRow,
  clearOptimisticMovement,
  findProductInCache,
  restoreProductStock,
} from '@/offline/optimisticWarehouse'
import { buildFinanceDateKey } from '@/offline/cacheMeta'
import { prefetchFinanceSnapshot } from '@/offline/prefetchFinanceSnapshot'
import {
  applyOptimisticAgingDelta,
  applyOptimisticDashboardStats,
  applyOptimisticFilteredTotals,
} from '@/offline/optimisticTotals'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { ListingRowsSkeleton } from '@/components/common/pageSkeletons'
import { parseDeepLinkId } from '@/utils/notificationDeepLinks'

const FINANZAS_SECTIONS = [
  { value: 'movimientos', label: 'Movimientos', icon: LayoutList },
  { value: 'resumen', label: 'Resumen', icon: PieChart },
]

export default function FinanzasMejorado() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const payrollEmpleadoId = searchParams.get('empleado')
  const payrollDeepLink = searchParams.get('payroll') === '1' && payrollEmpleadoId
  const historialEmpleado = searchParams.get('historial') === '1' && payrollEmpleadoId

  const { session } = useSession()
  const { businessId, loading: businessLoading } = useBusiness()
  const { checkLimit, recordUsage, getRemainingUsage } = useSubscription()
  const { businessCurrencies, formatCurrency } = useCurrency()
  const sectionsCfg = useSections()
  const { canView, canEdit, canCreate, canExport, loading: permissionLoading } = usePermissionCheck()
  const { hasPermission, isOwner } = usePermissions()
  const { closedThrough, isDateLocked } = usePeriodLock()
  const queryClient = useQueryClient()
  const isRestoring = useIsRestoring()
  const online = useOnlineStatus()

  // Estado local
  const [txCount, setTxCount] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [uploadingFiles, setUploadingFiles] = useState(false)
  const [selectedTransaction, setSelectedTransaction] = useState(null)
  const [currencyFilter, setCurrencyFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [contactFilter, setContactFilter] = useState('all')
  const [dateFilter, setDateFilter] = useState(null)
  const [isExporting, setIsExporting] = useState(false)
  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const recurringRef = useRef(null)
  // Pestaña en la URL (?vista=resumen), igual que el resto de pantallas con SectionSwitcher.
  const vista = searchParams.get('vista') === 'resumen' ? 'resumen' : 'movimientos'
  const setVista = useCallback((next) => {
    const params = new URLSearchParams(searchParams)
    if (next === 'resumen') params.set('vista', 'resumen')
    else params.delete('vista')
    setSearchParams(params, { replace: true })
  }, [searchParams, setSearchParams])
  const canReverseSale = canEdit('finanzas') && (isOwner || hasPermission('warehouse.move'))

  const userId = session?.user?.id
  const clearPayrollDeepLink = useCallback(() => {
    if (!searchParams.get('payroll') && !searchParams.get('empleado')) return
    const next = new URLSearchParams(searchParams)
    next.delete('payroll')
    next.delete('empleado')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  useEffect(() => {
    if (!payrollDeepLink || !payrollEmpleadoId) return
    navigate(`/cuenta/personal?configurar-sueldo=${encodeURIComponent(payrollEmpleadoId)}`, { replace: true })
  }, [payrollDeepLink, payrollEmpleadoId, navigate])

  useEffect(() => {
    if (!historialEmpleado) return
    setCategoryFilter('Nómina')
    setContactFilter(String(payrollEmpleadoId))
  }, [historialEmpleado, payrollEmpleadoId])

  // Clave estable (sin label): misma mes → mismo hit de caché offline tras recargar.
  const dateKey = buildFinanceDateKey(dateFilter)

  const handleDateSelect = (filter) => {
    setDateFilter(filter)
  }

  // Snapshot del mes en curso mientras hay red → IndexedDB tendrá copia real.
  useEffect(() => {
    if (!online || !userId || !businessId || businessLoading || isRestoring) return undefined
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      void prefetchFinanceSnapshot(queryClient, {
        userId,
        businessId,
        currencyFilter: 'all',
        categoryFilter: 'all',
      })
    })
    return () => { cancelled = true }
  }, [online, userId, businessId, businessLoading, isRestoring, queryClient])

  // Queries
  const { data: categories } = useQuery({
    queryKey: ['financeCategories', businessId || userId],
    queryFn: () => getFinanceCategories(),
    enabled: !!userId && !!businessId && !businessLoading,
  })

  const { data: paymentMethods } = useQuery({
    queryKey: ['paymentMethods', businessId || userId],
    queryFn: () => getPaymentMethods(),
    enabled: !!userId && !!businessId && !businessLoading,
  })

  // Contactos para el selector del modal (clientes/proveedores).
  const { data: contactsData } = useQuery({
    queryKey: ['contacts', 'select', businessId || userId],
    queryFn: () => listContacts({ userId, businessId, pageSize: 1000, excludeEmpleados: true }),
    enabled: !!userId && !!businessId && !businessLoading,
  })

  const { data: employeeContactsData } = useQuery({
    queryKey: ['contacts', 'empleados-select', businessId || userId],
    queryFn: () => listContacts({ userId, businessId, pageSize: 500, kind: 'empleado' }),
    enabled: !!userId && !!businessId && !businessLoading,
  })
  const employeeContacts = employeeContactsData?.data || []

  const contactsForRecurring = useMemo(() => {
    const map = new Map()
    for (const c of [...employeeContacts, ...(contactsData?.data || [])]) {
      if (c?.id != null) map.set(c.id, c)
    }
    return [...map.values()]
  }, [employeeContacts, contactsData])

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', businessId || userId, 'active'],
    queryFn: () => listAccounts({ userId, businessId, activeOnly: true }),
    enabled: !!userId && !!businessId && !businessLoading,
  })

  const { data: businessSettings } = useQuery({
    queryKey: ['configuracion', 'general-settings', businessId || userId],
    queryFn: () => getBusinessSettings(userId, businessId),
    enabled: !!userId && !!businessId && !businessLoading,
    staleTime: 30_000,
  })

  const taxSettings = useMemo(() => ({
    taxLabel: businessSettings?.region?.taxLabel || 'Impuesto',
    defaultTaxRate: Number(businessSettings?.region?.defaultTaxRate) || 0,
  }), [businessSettings])

  // Productos para el modo "venta de producto" del modal (S7). Comparte caché con
  // Almacén (mismo queryKey) y se refresca al invalidar ['warehouse'] tras una venta.
  const { data: productsData } = useQuery({
    queryKey: ['warehouse', 'productsSelection', businessId || userId],
    queryFn: () => listProductsForSelection({ userId, businessId }),
    enabled: !!userId && !!businessId && !businessLoading,
  })

  const financeQueriesReady = !!userId && !!businessId && !businessLoading && !permissionLoading && !!dateKey

  const { data: filteredTotals, isLoading: totalsLoading } = useQuery({
    queryKey: ['filteredTotals', {
      userId: businessId || userId, currency: currencyFilter, category: categoryFilter, contactFilter, dateKey,
    }],
    queryFn: () => getFilteredTotals({
      userId,
      businessId,
      currency: currencyFilter !== 'all' ? currencyFilter : undefined,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      contactId: contactFilter !== 'all' ? Number(contactFilter) : undefined,
      from: dateFilter?.startDate || undefined,
      to: dateFilter?.endDate || undefined,
      // Movimientos mecánicos de divisa no son operación del negocio; se ocultan
      // salvo que se filtre a propósito por esa categoría.
      excludeFx: categoryFilter === 'all',
    }),
    // Esperar período: evita cachear/mostrar ceros con dateKey null.
    enabled: financeQueriesReady,
  })

  const { data: categoryBudgetsStatus } = useQuery({
    queryKey: ['category-budget-status', businessId || userId, currentMonthDate()],
    queryFn: () => getCategoryBudgetStatus({ month: currentMonthDate(), userId, businessId }),
    enabled: financeQueriesReady,
  })

  // Evita reencolar en bucle si un reintento offline vuelve a fallar al instante.
  const requeueGuardRef = useRef(new Set())

  // Mutaciones (outbox C1): mutationFn vive en mutationDefaults; aquí solo
  // variables serializables + UI optimista / toasts offline.
  const createMutation = useMutation({
    mutationKey: TX_CREATE_KEY,
    onMutate: async (vars) => {
      const payload = vars?.payload || {}
      const clientUuid = payload.client_uuid
      let saleRollback = null
      // Si es reencolado tras fallo de red, la fila optimista ya está.
      if (!requeueGuardRef.current.has(clientUuid)) {
        const row = buildPendingTransactionRow(payload, { userId, businessId })
        const listingBase = ['transactions', { userId, businessId, currencyFilter, categoryFilter, dateKey }]
        applyOptimisticCreate(queryClient, row, {
          seedKeys: [
            [...listingBase, 'rl-page', 1, LISTING_PAGE_SIZE],
            [...listingBase, 'rl-infinite', LISTING_MOBILE_PAGE_SIZE],
          ],
        })
        // Totales / panel: misma acción, otras pantallas.
        if (row.type === 'income' || row.type === 'expense') {
          applyOptimisticFilteredTotals(queryClient, {
            type: row.type,
            amount: row.amount,
            currency: row.currency,
            status: row.status,
            paid_amount: row.paid_amount,
          })
          applyOptimisticDashboardStats(queryClient, {
            type: row.type,
            amount: row.amount,
            currency: row.currency,
          })
        }
        // Por cobrar / Por pagar: también debe verse offline si queda pendiente.
        if (row.status && row.status !== 'paid') {
          const dir = row.type === 'income' ? 'receivable' : 'payable'
          applyOptimisticOpenAccount(queryClient, row, {
            seedKeys: [
              ['open-accounts', dir, businessId || userId, 'rl-page', 1, LISTING_PAGE_SIZE],
              ['open-accounts', dir, businessId || userId, 'rl-infinite', LISTING_MOBILE_PAGE_SIZE],
            ],
          })
          const remaining = Math.max(0, Number(row.amount || 0) - Number(row.paid_amount || 0))
          applyOptimisticAgingDelta(queryClient, dir, {
            currency: row.currency,
            deltaRemaining: remaining,
          })
        }
        // Venta conectada: Almacén (stock + movimiento) se entera en la misma acción.
        if (payload.isSale && payload.product_id != null && Number(payload.qty) > 0) {
          const productId = payload.product_id
          const qty = Number(payload.qty)
          const product = findProductInCache(queryClient, productId)
          const previousStock = product != null ? Number(product.stock || 0) : null
          const nextStock = previousStock != null ? Math.max(0, previousStock - qty) : 0
          applyOptimisticStockDelta(queryClient, productId, 'out', qty)
          if (clientUuid) {
            applyOptimisticMovementCreate(
              queryClient,
              buildPendingMovementRow({
                product,
                productId,
                qty,
                type: 'out',
                clientUuid,
                resultingStock: nextStock,
                businessId,
                userId,
              }),
            )
          }
          saleRollback = { productId, previousStock }
        }
      }
      const offline = !onlineManager.isOnline()
      // Cerrar YA: no dejar el modal en loading mientras el DNS hace timeout.
      setModalOpen(false)
      setSelectedTransaction(null)
      if (offline) notifyOfflineQueued('Movimiento')
      return { clientUuid, offline, saleRollback }
    },
    onSuccess: (data, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.payload?.client_uuid
      if (uuid) requeueGuardRef.current.delete(uuid)
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
      queryClient.invalidateQueries({ queryKey: ['aging'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts-count'] })
      queryClient.invalidateQueries({ queryKey: ['balanceConfig'] })
      // Reintento idempotente: ya existía → avisar y NO contar uso otra vez.
      if (data?.idempotent) {
        notify.info(vars?.payload?.isSale
          ? 'Esta venta ya estaba registrada; no se duplicó.'
          : 'Este movimiento ya estaba registrado; no se duplicó.')
      } else {
        // También tras sync de creates hechos offline (ctx.offline sigue true).
        recordUsage('monthly_transactions')
      }
    },
    onError: (error, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.payload?.client_uuid
      // Windows a veces dice "online" sin Internet → el fetch falla.
      // Marcamos offline, conservamos la fila y reencolamos (queda paused).
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Movimiento')
        if (uuid && !requeueGuardRef.current.has(uuid)) {
          requeueGuardRef.current.add(uuid)
          queueMicrotask(() => createMutation.mutate(vars))
        }
        return
      }
      if (uuid) requeueGuardRef.current.delete(uuid)
      clearOptimisticPending(queryClient, uuid)
      clearOptimisticMovement(queryClient, uuid)
      restoreProductStock(
        queryClient,
        ctx?.saleRollback?.productId ?? vars?.payload?.product_id,
        ctx?.saleRollback?.previousStock,
      )
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const updateMutation = useMutation({
    mutationKey: TX_UPDATE_KEY,
    onMutate: async (vars) => {
      const id = vars?.id
      const previous = findTransactionInCache(queryClient, id)
      // Snapshot para rollback si el servidor rechaza (no red).
      if (previous && !requeueGuardRef.current.has(`upd-${id}`)) {
        const patch = buildOptimisticUpdatePatch(vars?.payload || {}, previous)
        applyOptimisticUpdate(queryClient, id, patch)
        const wasOpen = previous.status && previous.status !== 'paid'
        const nowOpen = patch.status && patch.status !== 'paid'
        const dir = (patch.type || previous.type) === 'income' ? 'receivable' : 'payable'
        // Editar a pagado → sale de Por cobrar / Por pagar al instante.
        if (wasOpen && !nowOpen) {
          removeOpenAccountById(queryClient, id, dir)
        } else if (!wasOpen && nowOpen) {
          applyOptimisticOpenAccount(queryClient, { ...previous, ...patch, id }, {
            seedKeys: [
              ['open-accounts', dir, businessId || userId, 'rl-page', 1, LISTING_PAGE_SIZE],
              ['open-accounts', dir, businessId || userId, 'rl-infinite', LISTING_MOBILE_PAGE_SIZE],
            ],
          })
        }
      }
      const offline = !onlineManager.isOnline()
      setModalOpen(false)
      setSelectedTransaction(null)
      if (offline) notifyOfflineQueued('Movimiento')
      return { offline, id, previous }
    },
    onSuccess: (_data, vars, ctx) => {
      if (ctx?.id) requeueGuardRef.current.delete(`upd-${ctx.id}`)
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
      queryClient.invalidateQueries({ queryKey: ['aging'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts-count'] })
      queryClient.invalidateQueries({ queryKey: ['balanceConfig'] })
    },
    onError: (error, vars, ctx) => {
      const id = ctx?.id ?? vars?.id
      const key = `upd-${id}`
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Movimiento')
        // Conserva el parche optimista (_pending) y reencola.
        if (id != null && !requeueGuardRef.current.has(key)) {
          requeueGuardRef.current.add(key)
          queueMicrotask(() => updateMutation.mutate(vars))
        }
        return
      }
      requeueGuardRef.current.delete(key)
      restoreTransactionRow(queryClient, id, ctx?.previous)
      if (ctx?.previous) restoreOpenAccountRow(queryClient, id, ctx.previous)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const voidMutation = useMutation({
    mutationFn: (id) => reverseSale(id),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['transactions'] })
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
      queryClient.invalidateQueries({ queryKey: ['warehouse'] })
      queryClient.invalidateQueries({ queryKey: ['aging'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts'] })
      queryClient.invalidateQueries({ queryKey: ['open-accounts-count'] })
      queryClient.invalidateQueries({ queryKey: ['balanceConfig'] })
      setVoidConfirmOpen(false)
      setModalOpen(false)
      setSelectedTransaction(null)
      notify.success(data?.idempotent
        ? 'Esta venta ya estaba anulada.'
        : 'Venta anulada. El producto volvió al almacén y la caja se actualizó.')
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  const handleTransactionSubmit = async (rawPayload) => {
    // Las fotos se comprimen y suben aquí: la cola offline solo admite URLs, no archivos.
    let ready
    setUploadingFiles(true)
    try {
      ready = await uploadPendingAttachments(rawPayload, businessId || userId)
    } catch (error) {
      notify.error(getSupabaseErrorMessage(error)) // el formulario sigue abierto para corregir
      return
    } finally {
      setUploadingFiles(false)
    }
    const payload = serializeTransactionPayload(ready)
    if (selectedTransaction?.id && !String(selectedTransaction.id).startsWith('pending-')) {
      updateMutation.mutate({ id: selectedTransaction.id, payload, userId, businessId })
      return
    }
    createMutation.mutate({ payload, userId, businessId })
  }

  // Handlers
  const handleCreate = () => {
    // C3: cupo local + creates ya en cola offline (no superar el tope sin red).
    const queuedCreates = countQueuedMutations(queryClient, TX_CREATE_KEY)
    const remaining = getRemainingUsage('monthly_transactions')
    if (remaining !== Infinity && remaining - queuedCreates <= 0) {
      // Override “lleno” → checkLimit muestra el toast (offline u online).
      checkLimit('monthly_transactions', Number.MAX_SAFE_INTEGER)
      return
    }
    if (!checkLimit('monthly_transactions')) return
    setSelectedTransaction(null)
    setModalOpen(true)
  }

  const handleEdit = (transaction) => {
    if (transaction?._pending) {
      notify.info('Este movimiento aún no se ha subido. Espera a que se sincronice para editarlo.')
      return
    }
    // Una venta de producto (S7) está ligada a Almacén (sale_items + COGS sellado):
    // editar el monto aquí desincronizaría el margen, así que se abre en solo lectura.
    if (transaction?.details?.sale) {
      notify.info('Esta venta está ligada al almacén y se abre en lectura. Si el período está abierto, puedes anularla: el producto vuelve al stock y el dinero sale de la caja.')
      setSelectedTransaction({ ...transaction, readonly: true })
      setModalOpen(true)
      return
    }
    // Período cerrado: abre en solo lectura (banner + sin Guardar), sin toast de error al guardar.
    if (isDateLocked(transaction?.date)) {
      setSelectedTransaction({ ...transaction, readonly: true })
      setModalOpen(true)
      return
    }
    setSelectedTransaction(transaction)
    setModalOpen(true)
  }

  const handleView = (transaction) => {
    setSelectedTransaction({ ...transaction, readonly: true })
    setModalOpen(true)
  }

  useEffect(() => {
    const txId = parseDeepLinkId(location.hash, 'movimiento')
    if (!txId || !userId) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const tx = await getTransactionById(txId, userId, businessId)
        if (!cancelled && tx) handleView(tx)
      } catch {
        /* scroll vía useDeepLinkScroll */
      }
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, userId, businessId])

  const [drilldown, setDrilldown] = useState({ open: false, kind: 'income' })
  const openDrilldown = (kind) => setDrilldown({ open: true, kind })
  const drilldownCardProps = (kind, label) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': `${label}: ver detalle`,
    onClick: () => openDrilldown(kind),
    onKeyDown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openDrilldown(kind)
      }
    },
    className: 'group cursor-pointer transition-[box-shadow,border-color] hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background',
  })

  const drilldownFilters = {
    from: dateFilter?.startDate || undefined,
    to: dateFilter?.endDate || undefined,
    currency: currencyFilter !== 'all' ? currencyFilter : undefined,
    category: categoryFilter !== 'all' ? categoryFilter : undefined,
    contactId: contactFilter !== 'all' ? Number(contactFilter) : undefined,
  }

  const handleExport = async () => {
    if (!canExport('finanzas')) {
      notify.error('No tienes permisos para exportar finanzas')
      return
    }

    setIsExporting(true)
    try {
      const result = await exportTransactions({
        userId,
        businessId,
        currency: currencyFilter !== 'all' ? currencyFilter : undefined,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
        contactId: contactFilter !== 'all' ? Number(contactFilter) : undefined,
        from: dateFilter?.startDate || undefined,
        to: dateFilter?.endDate || undefined,
        format: 'xlsx'
      })

      if (!result?.count) {
        notify.error('No hay datos para exportar con los filtros actuales')
        return
      }

      notify.success(`Exportación completada (${result.count} registros)`)
    } catch (error) {
      notify.error('Error al exportar datos')
    } finally {
      setIsExporting(false)
    }
  }

  const summaryCurrencies = useMemo(() => {
    const incomeCurrencies = Object.keys(filteredTotals?.income || {})
    const expenseCurrencies = Object.keys(filteredTotals?.expense || {})
    const currenciesFromTotals = [...new Set([...incomeCurrencies, ...expenseCurrencies])]

    if (currencyFilter !== 'all') return [currencyFilter]
    if (currenciesFromTotals.length > 0) return currenciesFromTotals

    return businessCurrencies?.map(currency => currency.code) || []
  }, [businessCurrencies, currencyFilter, filteredTotals])

  const financeSummary = useMemo(() => (
    summaryCurrencies.map(code => {
      const income = Number(filteredTotals?.income?.[code] || 0)
      const expense = Number(filteredTotals?.expense?.[code] || 0)
      // Parte de los totales que aún no se ha cobrado / pagado (CxC/CxP abiertas).
      const pendingIncome = Number(filteredTotals?.pending?.income?.[code] || 0)
      const pendingExpense = Number(filteredTotals?.pending?.expense?.[code] || 0)
      const net = income - expense

      return {
        code,
        income,
        expense,
        net,
        pendingIncome,
        pendingExpense,
        // Neto contando solo lo ya cobrado y pagado.
        settledNet: net - pendingIncome + pendingExpense,
      }
    })
  ), [filteredTotals, summaryCurrencies])

  const activeFilterCount = [currencyFilter, categoryFilter, contactFilter].filter((v) => v !== 'all').length

  const categoryOptions = useMemo(() => {
    if (!categories) return []
    const income = Array.isArray(categories.income) ? categories.income : []
    const expense = Array.isArray(categories.expense) ? categories.expense : []
    return Array.from(new Set([...income, ...expense].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'es'))
  }, [categories])

  // Si no tiene permisos de visualización, mostrar mensaje
  if (!canView('finanzas')) {
    return (
      <div className="flex items-center justify-center h-96">
        <Card className="p-6 text-center">
          <CardContent>
            <Wallet className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">Acceso Restringido</h3>
            <p className="text-muted-foreground">
              No tienes permisos para acceder al módulo de Finanzas.
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <Wallet className="w-8 h-8 text-primary" />
          </div>
          <div>
            Finanzas
            <PlanLimitFeedback metric="monthly_transactions" label="Movimientos" className="mt-1" />
          </div>
        </h1>

        {/* Una sola acción primaria; lo demás es secundario (outline / menú «Más»). */}
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto sm:flex-nowrap">
          <PermissionGuard permission="finanzas.create">
            <Button onClick={handleCreate} className="order-first w-full justify-center sm:order-last sm:w-auto">
              <Plus className="mr-2 h-4 w-4" />
              Nuevo movimiento
            </Button>
          </PermissionGuard>

          <PermissionGuard permission="finanzas.create">
            <Button
              variant="outline"
              className="w-full justify-center sm:w-auto"
              onClick={() => window.dispatchEvent(new Event(OPEN_TRANSFER_EVENT))}
            >
              <ArrowLeftRight className="mr-2 h-4 w-4" />
              Transferir entre cajas
            </Button>
          </PermissionGuard>

          <PermissionGuard permission="finanzas.export">
            <ExportButton
              format="excel"
              label="Exportar"
              size="default"
              loading={isExporting}
              onClick={handleExport}
              className="h-11 min-w-0 flex-1 justify-center sm:flex-none"
            />
          </PermissionGuard>

          <PermissionGuard permission="finanzas.create">
            <Popover open={moreOpen} onOpenChange={setMoreOpen}>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" className="min-w-0 flex-1 justify-center sm:flex-none" aria-label="Más acciones de finanzas">
                  <MoreHorizontal className="mr-2 h-4 w-4" aria-hidden="true" />
                  Más
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-start gap-2"
                  onClick={() => { setMoreOpen(false); recurringRef.current?.openCreate(false) }}
                >
                  <Repeat className="h-4 w-4" aria-hidden="true" />
                  Nueva repetición
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-start gap-2"
                  onClick={() => { setMoreOpen(false); recurringRef.current?.openCreate(true) }}
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  Sueldo de empleado
                </Button>
              </PopoverContent>
            </Popover>
          </PermissionGuard>
        </div>
      </div>

      <SectionSwitcher
        value={vista}
        onValueChange={setVista}
        options={FINANZAS_SECTIONS}
        label="Vista"
      />

      {/* Movimientos: KPI compactos + filtros + lista (lo que más se usa). Se oculta
          (no se desmonta) en «Resumen» para conservar el período y los filtros. */}
      <div className={vista === 'movimientos' ? 'space-y-6' : 'hidden'} role="tabpanel" aria-label="Movimientos">

      {/* Filtros: un único panel alineado (fecha + moneda + categoría) que afecta
          tanto a las tarjetas de totales como a la lista de transacciones. */}
      <Button
        type="button"
        variant="outline"
        className="w-full justify-between gap-3 px-3.5 sm:hidden"
        aria-expanded={filtersOpen}
        aria-controls="finanzas-filtros"
        onClick={() => setFiltersOpen((v) => !v)}
      >
        <span className="flex min-w-0 items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="truncate">
            Filtros{dateFilter?.label ? <span className="font-normal text-muted-foreground"> · {dateFilter.label}</span> : null}
          </span>
          {activeFilterCount > 0 && (
            <Badge variant="secondary" className="shrink-0">{activeFilterCount}</Badge>
          )}
        </span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${filtersOpen ? 'rotate-180' : ''}`} />
      </Button>
      {/* El filtro sigue montado (solo oculto en móvil) para que el período siga emitiéndose. */}
      <div id="finanzas-filtros" className={filtersOpen ? 'block' : 'hidden sm:block'}>
      <DateRangeFilter onFilterChange={handleDateSelect} className="sm:w-full">
        <div className="contents">
          <div className="min-w-0 flex-[1_1_11rem] space-y-2">
            <Label>Moneda</Label>
            <Select value={currencyFilter} onValueChange={setCurrencyFilter}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Todas las monedas" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todas las monedas</SelectItem>
                {businessCurrencies?.map(currency => (
                  <SelectItem key={currency.code} value={currency.code}>
                    {currency.name} ({currency.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="min-w-0 flex-[1_1_11rem] space-y-2">
            <Label htmlFor="finanzas-filtro-categoria">Categoría</Label>
            <CategoryCombobox
              id="finanzas-filtro-categoria"
              value={categoryFilter}
              onChange={setCategoryFilter}
              options={[{ value: 'all', label: 'Todas las categorías' }, ...categoryOptions]}
              placeholder="Todas las categorías"
              triggerClassName="w-full"
            />
          </div>

          <div className="min-w-0 flex-[1_1_11rem] space-y-2">
            <Label>Empleado (nómina)</Label>
            <Select value={contactFilter} onValueChange={setContactFilter}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los empleados</SelectItem>
                {employeeContacts.map((emp) => (
                  <SelectItem key={emp.id} value={String(emp.id)}>
                    {emp.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </DateRangeFilter>
      </div>

      {/* Resumen de totales (compacto: 2×2 en móvil) — skeleton mientras rehidrata IndexedDB (no flash de ceros). */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-2 min-[1360px]:grid-cols-4 lg:gap-4">
        <Card {...drilldownCardProps('income', 'Total Ingresos')}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Ingresos</CardTitle>
            <TrendingUp className="h-4 w-4 text-success" />
          </CardHeader>
          <CardContent>
            {isRestoring || totalsLoading || !dateKey ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="space-y-1">
                {financeSummary.map(item => (
                  <div key={item.code}>
                    <div className={`font-bold text-success break-words tabular-nums ${financeSummary.length > 1 ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'}`}>
                      + {formatCurrency(item.income, item.code)}
                    </div>
                    {item.pendingIncome > 0 && (
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground" data-testid={`pending-income-${item.code}`}>
                        <Clock className="mt-px h-3 w-3 shrink-0 text-warning" aria-hidden="true" />
                        <span className="break-words">Incluye <span className="tabular-nums font-medium text-foreground">{formatCurrency(item.pendingIncome, item.code)}</span> por cobrar</span>
                      </p>
                    )}
                  </div>
                ))}
                <div className="flex items-center gap-0.5 pt-1 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                  Ver detalle <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card {...drilldownCardProps('expense', 'Total Gastos')}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Gastos</CardTitle>
            <TrendingDown className="h-4 w-4 text-destructive" />
          </CardHeader>
          <CardContent>
            {isRestoring || totalsLoading || !dateKey ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="space-y-1">
                {financeSummary.map(item => (
                  <div key={item.code}>
                    <div className={`font-bold text-destructive break-words tabular-nums ${financeSummary.length > 1 ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'}`}>
                      − {formatCurrency(item.expense, item.code)}
                    </div>
                    {item.pendingExpense > 0 && (
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground" data-testid={`pending-expense-${item.code}`}>
                        <Clock className="mt-px h-3 w-3 shrink-0 text-warning" aria-hidden="true" />
                        <span className="break-words">Incluye <span className="tabular-nums font-medium text-foreground">{formatCurrency(item.pendingExpense, item.code)}</span> por pagar</span>
                      </p>
                    )}
                  </div>
                ))}
                <div className="flex items-center gap-0.5 pt-1 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                  Ver detalle <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card {...drilldownCardProps('net', 'Balance Neto')}>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Balance Neto</CardTitle>
            <Wallet className="h-4 w-4 text-blue-600" />
          </CardHeader>
          <CardContent>
            {isRestoring || totalsLoading || !dateKey ? (
              <Skeleton className="h-8 w-28" />
            ) : (
              <div className="space-y-1">
                {financeSummary.map(item => (
                  <div key={item.code}>
                    <div
                      className={`font-bold break-words tabular-nums ${item.net >= 0 ? 'text-success' : 'text-destructive'} ${financeSummary.length > 1 ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'}`}
                    >
                      {formatCurrency(item.net, item.code)}
                    </div>
                    {(item.pendingIncome > 0 || item.pendingExpense > 0) && (
                      <p className="mt-0.5 flex items-start gap-1 text-xs text-muted-foreground" data-testid={`settled-net-${item.code}`}>
                        <Clock className="mt-px h-3 w-3 shrink-0 text-warning" aria-hidden="true" />
                        <span className="break-words">Ya cobrado y pagado: <span className={`tabular-nums font-medium ${item.settledNet >= 0 ? 'text-success' : 'text-destructive'}`}>{formatCurrency(item.settledNet, item.code)}</span></span>
                      </p>
                    )}
                  </div>
                ))}
                <div className="flex items-center gap-0.5 pt-1 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
                  Ver detalle <ChevronRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Movimientos</CardTitle>
            <div className="flex h-4 w-4 items-center justify-center font-bold text-muted-foreground">#</div>
          </CardHeader>
          <CardContent>
            {isRestoring || (totalsLoading && txCount === 0) || !dateKey ? (
              <Skeleton className="h-8 w-16" />
            ) : (
              <div className="text-2xl font-bold text-foreground">
                {txCount}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Lista de movimientos */}
      <Card id="finanzas-movimientos" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>Movimientos</CardTitle>
        </CardHeader>
        <CardContent>
          {isRestoring || !dateKey ? (
            <ListingRowsSkeleton rows={5} />
          ) : (
          <ResponsiveListing
            queryKey={['transactions', {
              userId, businessId, currencyFilter, categoryFilter, contactFilter, dateKey,
            }]}
            queryFn={({ page, pageSize }) => listTransactions({
              userId,
              businessId,
              page,
              pageSize,
              currency: currencyFilter !== 'all' ? currencyFilter : undefined,
              category: categoryFilter !== 'all' ? categoryFilter : undefined,
              contactId: contactFilter !== 'all' ? Number(contactFilter) : undefined,
              from: dateFilter?.startDate || undefined,
              to: dateFilter?.endDate || undefined,
              // Movimientos mecánicos de divisa no son operación del negocio; se ocultan
              // salvo que se filtre a propósito por esa categoría.
              excludeFx: categoryFilter === 'all',
            })}
            enabled={financeQueriesReady && canView('finanzas')}
            onMeta={({ count }) => setTxCount(count)}
            getItemKey={(transaction) => transaction.id}
            emptyIcon={Receipt}
            emptyMessage={online
              ? 'Aún no hay movimientos. Registra tu primer ingreso o gasto con «Nuevo movimiento».'
              : 'Sin copia local de este período. Entra con conexión una vez (mismo mes/filtros) para guardarlo aquí.'}
            loadingMessage="Cargando movimientos..."
            renderItem={(transaction) => (
              <div id={`movimiento-${transaction.id}`} className="scroll-mt-20">
              <PendingSyncRow pending={Boolean(transaction._pending)}>
                {/* Icono + descripción + fecha (ancho completo en móvil) */}
                <div className="flex min-w-0 items-start gap-3 sm:items-center">
                  <div className={`shrink-0 rounded-full p-2 ${transaction.type === 'income' ? 'bg-success/10' : 'bg-destructive/10'
                    }`}>
                    {transaction.type === 'income' ?
                      <TrendingUp className="h-4 w-4 text-success" /> :
                      <TrendingDown className="h-4 w-4 text-destructive" />
                    }
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium break-words">{transaction.description}</div>
                    <div className="text-sm text-muted-foreground">
                      <span className="block">
                        {format(parseCalendarDate(transaction.date) || new Date(transaction.date), 'PPP', { locale: es })}
                      </span>
                      {transaction.created_at && !sameCalendarDay(transaction.date, transaction.created_at) ? (
                        <span className="block text-xs opacity-80">
                          Registrado el {format(new Date(transaction.created_at), 'PP', { locale: es })}
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Importe + categoría (izq.) y acciones (der.); 2ª fila en móvil */}
                <div className="flex items-center justify-between gap-3 border-t pt-3 sm:shrink-0 sm:justify-end sm:gap-4 sm:border-0 sm:pt-0">
                  <div className="flex min-w-0 flex-col items-start gap-1 sm:items-end">
                    <div className={`whitespace-nowrap font-semibold ${transaction.status === 'void'
                      ? 'text-muted-foreground'
                      : transaction.type === 'income' ? 'text-success' : 'text-destructive'
                      }`}>
                      {transaction.status === 'void' ? '' : transaction.type === 'income' ? '+' : '−'} {formatCurrency(transaction.amount, transaction.currency)}
                    </div>
                    <div className="flex max-w-full flex-wrap items-center gap-1">
                      <Badge variant="outline" className="max-w-full truncate">{transaction.category}</Badge>
                      {transaction.status === 'void' && <Badge variant="secondary">Anulada</Badge>}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <ActionButtons module="finanzas">
                      <Button
                        variant="ghost"
                        size="sm"
                        action="edit"
                        aria-label="Editar movimiento"
                        title="Editar movimiento"
                        disabled={Boolean(transaction._pending)}
                        onClick={() => handleEdit(transaction)}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        action="view"
                        aria-label="Ver detalle del movimiento"
                        title="Ver detalle del movimiento"
                        onClick={() => handleView(transaction)}
                      >
                        <Eye className="h-4 w-4" />
                      </Button>
                    </ActionButtons>
                  </div>
                </div>
              </PendingSyncRow>
              </div>
            )}
          />
          )}
        </CardContent>
      </Card>

      </div>

      {/* Resumen: presupuestos, cajas y repeticiones (plegable dentro de su tarjeta). */}
      <div className={vista === 'resumen' ? 'space-y-6' : 'hidden'} role="tabpanel" aria-label="Resumen">
      <CategoryBudgetCard
        budgets={categoryBudgetsStatus}
        formatCurrency={formatCurrency}
      />

      <AccountBalancesCard
        userId={userId}
        businessId={businessId}
        enabled={financeQueriesReady && canView('finanzas')}
        canCreate={canCreate('finanzas')}
      />
      </div>

      <RecurringPanel
        ref={recurringRef}
        hidden={vista !== 'resumen'}
        userId={userId}
        businessId={businessId}
        businessLoading={businessLoading}
        categories={categories}
        paymentMethods={paymentMethods}
        currencies={businessCurrencies}
        contacts={contactsForRecurring}
        accounts={accounts}
        formatCurrency={formatCurrency}
        canCreate={canCreate('finanzas')}
      />

      <TotalDrilldownDialog
        open={drilldown.open}
        onOpenChange={(open) => setDrilldown((current) => ({ ...current, open }))}
        kind={drilldown.kind}
        filters={drilldownFilters}
        periodLabel={dateFilter?.label}
        userId={userId}
        businessId={businessId}
        formatCurrency={formatCurrency}
        onView={(transaction) => {
          setDrilldown((current) => ({ ...current, open: false }))
          handleView(transaction)
        }}
      />

      {/* Modal de transacción */}
      <TransactionModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        transaction={selectedTransaction}
        onSubmit={handleTransactionSubmit}
        categories={categories}
        paymentMethods={paymentMethods}
        currencies={businessCurrencies}
        contacts={contactsData?.data || []}
        products={productsData || []}
        accounts={accounts}
        sections={sectionsCfg.enabled ? sectionsCfg.sections : []}
        submitting={uploadingFiles}
        closedThrough={closedThrough}
        readonly={selectedTransaction?.readonly || !canEdit('finanzas')}
        taxSettings={taxSettings}
        company={businessSettings?.company || null}
        userId={userId}
        businessId={businessId}
        onVoidSale={
          canReverseSale && canVoidSale(selectedTransaction, {
            periodLocked: isDateLocked(selectedTransaction?.date),
            online,
          })
            ? () => setVoidConfirmOpen(true)
            : null
        }
      />
      <ConfirmDialog
        open={voidConfirmOpen}
        onOpenChange={setVoidConfirmOpen}
        title="Anular esta venta"
        description="El producto vuelve al almacén y el dinero cobrado sale de la caja. Si estaba por cobrar, deja de aparecer como deuda. No es una devolución parcial."
        confirmText="Anular venta"
        tone="destructive"
        loading={voidMutation.isPending}
        onConfirm={() => {
          if (selectedTransaction?.id == null) return
          voidMutation.mutate(selectedTransaction.id)
        }}
      />
    </div>
  )
}
