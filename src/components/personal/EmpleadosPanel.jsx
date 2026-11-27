import { useRef, useState, useMemo, useEffect } from 'react'
import { useMutation, useQuery, useQueryClient, onlineManager } from '@tanstack/react-query'
import { prefetchPersonalSnapshot } from '@/offline/prefetchReadSnapshots'
import { Plus, Pencil, Trash2, Phone, Mail, Search, Briefcase, Repeat, Sparkles, Eye } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { ResponsiveListing, LISTING_MOBILE_PAGE_SIZE } from '@/components/common/ResponsiveListing'
import { PendingSyncRow } from '@/components/common/PendingSyncRow'
import { EmployeeModal } from '@/components/personal/EmployeeModal'
import { EmployeeSummaryDialog } from '@/components/personal/EmployeeSummaryDialog'
import { EmployeePayrollRecurringHost } from '@/components/personal/EmployeePayrollRecurringHost'
import { PersonalPayrollAlerts } from '@/components/personal/PersonalPayrollAlerts'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { usePermissionCheck, ActionButtons } from '@/components/common/PermissionGuard'
import { listContacts } from '@/services/contacts'
import { listRecurringTransactions, runRecurringNow } from '@/services/recurringTransactions'
import { createEmployeePayrollTemplate } from '@/services/createEmployeePayrollTemplate'
import { isNominaCategory } from '@/utils/payrollCategory'
import { seedDemoEmployees } from '@/services/employeeDemoSeed'
import { dedupeEmployeeContacts } from '@/services/dedupeEmployeeContacts'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { genClientUuid } from '@/offline/clientUuid'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import {
  CONTACT_CREATE_KEY,
  CONTACT_UPDATE_KEY,
  CONTACT_DELETE_KEY,
  serializeContactPayload,
} from '@/offline/mutationDefaults'
import {
  applyOptimisticContactCreate,
  applyOptimisticContactUpdate,
  buildPendingContactRow,
  clearOptimisticContact,
  findContactInCache,
  removeContactFromCache,
  restoreContactRow,
} from '@/offline/optimisticContacts'

const EMPLEADOS_DESKTOP_PAGE_SIZE = 10

function formatHireDate(iso) {
  if (!iso) return null
  const [y, m, d] = String(iso).slice(0, 10).split('-')
  if (!y || !m || !d) return iso
  return `${d}/${m}/${y}`
}

function isPayrollRecurring(item) {
  return isNominaCategory(item?.category, item?.notes)
}

export function EmpleadosPanel() {
  const { session } = useSession()
  const { businessId, loading: businessLoading, isOwner } = useBusiness()
  const { businessCurrencies, formatCurrency } = useCurrency()
  const { canCreate, loading: permissionLoading } = usePermissionCheck()
  const qc = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const configurarSueldoId = searchParams.get('configurar-sueldo')
  const editarSueldoId = searchParams.get('editar-sueldo')
  const userId = session?.user?.id
  const requeueGuardRef = useRef(new Set())
  const dedupeRanRef = useRef(false)

  const [search, setSearch] = useState('')
  const [totalCount, setTotalCount] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [selected, setSelected] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [summaryContactId, setSummaryContactId] = useState(null)
  const [payrollOfferContact, setPayrollOfferContact] = useState(null)

  const defaultCurrency = useMemo(
    () => businessCurrencies?.find((c) => c.is_default)?.code || businessCurrencies?.[0]?.code || 'USD',
    [businessCurrencies],
  )

  const invalidate = () => qc.invalidateQueries({ queryKey: ['contacts'] })

  const createMutation = useMutation({
    mutationKey: CONTACT_CREATE_KEY,
    onMutate: async (vars) => {
      const payload = vars?.payload || {}
      const clientUuid = payload.client_uuid
      if (clientUuid && !requeueGuardRef.current.has(clientUuid)) {
        applyOptimisticContactCreate(qc, buildPendingContactRow(payload, { userId, businessId }))
      }
      setModalOpen(false)
      setSelected(null)
      if (!onlineManager.isOnline()) notifyOfflineQueued('Contacto')
      return { clientUuid }
    },
    onSuccess: (row, vars, ctx) => {
      if (ctx?.clientUuid) requeueGuardRef.current.delete(ctx.clientUuid)
      invalidate()
      const base = Number(row?.profile?.base_salary)
      if (!vars?.id && row?.id && base > 0 && onlineManager.isOnline()) {
        const items = qc.getQueryData(['recurring-transactions', businessId || userId]) || []
        const hasTemplate = items.some(
          (r) => String(r.contact_id) === String(row.id) && isPayrollRecurring(r),
        )
        if (!hasTemplate) setPayrollOfferContact(row)
      }
    },
    onError: (error, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.payload?.client_uuid
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Contacto')
        if (uuid && !requeueGuardRef.current.has(uuid)) {
          requeueGuardRef.current.add(uuid)
          queueMicrotask(() => createMutation.mutate(vars))
        }
        return
      }
      if (uuid) requeueGuardRef.current.delete(uuid)
      clearOptimisticContact(qc, uuid)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const autoPayrollMutation = useMutation({
    mutationFn: (contact) => createEmployeePayrollTemplate(contact, { userId, businessId, defaultCurrency }),
    onSuccess: () => {
      setPayrollOfferContact(null)
      qc.invalidateQueries({ queryKey: ['recurring-transactions'] })
      qc.invalidateQueries({ queryKey: ['transactions'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      notify.success('Sueldo quincenal creado. Revisa Finanzas › Repeticiones.')
    },
    onError: (err) => notify.error(err?.message || 'No se pudo crear la plantilla'),
  })

  const runPayrollNowMutation = useMutation({
    mutationFn: (recurringId) => runRecurringNow(recurringId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring-transactions'] })
      qc.invalidateQueries({ queryKey: ['transactions'] })
      qc.invalidateQueries({ queryKey: ['dashboard'] })
      qc.invalidateQueries({ queryKey: ['filteredTotals'] })
      qc.invalidateQueries({ queryKey: ['balanceConfig'] })
      notify.success('Pago registrado')
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err) || 'No se pudo registrar el pago'),
  })

  const updateMutation = useMutation({
    mutationKey: CONTACT_UPDATE_KEY,
    onMutate: async (vars) => {
      const id = vars?.id
      const previous = findContactInCache(qc, id)
      if (previous && !requeueGuardRef.current.has(`upd-${id}`)) {
        applyOptimisticContactUpdate(qc, id, vars?.payload || {})
      }
      setModalOpen(false)
      setSelected(null)
      if (!onlineManager.isOnline()) notifyOfflineQueued('Contacto')
      return { id, previous }
    },
    onSuccess: (_d, _v, ctx) => {
      if (ctx?.id != null) requeueGuardRef.current.delete(`upd-${ctx.id}`)
      invalidate()
    },
    onError: (error, vars, ctx) => {
      const id = ctx?.id ?? vars?.id
      const key = `upd-${id}`
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Contacto')
        if (id != null && !requeueGuardRef.current.has(key)) {
          requeueGuardRef.current.add(key)
          queueMicrotask(() => updateMutation.mutate(vars))
        }
        return
      }
      requeueGuardRef.current.delete(key)
      restoreContactRow(qc, id, ctx?.previous)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const deleteMutation = useMutation({
    mutationKey: CONTACT_DELETE_KEY,
    onMutate: async (vars) => {
      const id = vars?.id
      const previous = findContactInCache(qc, id)
      if (id != null && !requeueGuardRef.current.has(`del-${id}`)) {
        removeContactFromCache(qc, id)
      }
      setDeleteTarget(null)
      if (!onlineManager.isOnline()) notifyOfflineQueued('Contacto')
      return { id, previous }
    },
    onSuccess: (_d, _v, ctx) => {
      if (ctx?.id != null) requeueGuardRef.current.delete(`del-${ctx.id}`)
      invalidate()
    },
    onError: (error, vars, ctx) => {
      const id = ctx?.id ?? vars?.id
      const key = `del-${id}`
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Contacto')
        if (id != null && !requeueGuardRef.current.has(key)) {
          requeueGuardRef.current.add(key)
          queueMicrotask(() => deleteMutation.mutate(vars))
        }
        return
      }
      requeueGuardRef.current.delete(key)
      if (ctx?.previous) {
        applyOptimisticContactCreate(qc, { ...ctx.previous, _pending: false })
      }
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const closePayrollConfig = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('configurar-sueldo')
    next.delete('editar-sueldo')
    setSearchParams(next, { replace: true })
  }

  const openPayrollConfig = (employeeRow) => {
    if (!employeeRow?.id) return
    const next = new URLSearchParams(searchParams)
    next.set('configurar-sueldo', String(employeeRow.id))
    const existing = recurringItems.find(
      (r) => String(r.contact_id) === String(employeeRow.id) && isPayrollRecurring(r),
    )
    if (existing?.id) next.set('editar-sueldo', String(existing.id))
    else next.delete('editar-sueldo')
    setSearchParams(next)
  }

  const handleCreate = () => { setSelected(null); setModalOpen(true) }
  const handleEdit = (row) => {
    if (row?._pending) {
      notify.info('Este empleado aún no se ha subido. Espera la sincronización para editarlo.')
      return
    }
    setSelected(row)
    setModalOpen(true)
  }

  const handleSubmit = (raw) => {
    const payload = serializeContactPayload({ ...raw, kind: 'empleado' })
    if (selected?.id && !String(selected.id).startsWith('pending-')) {
      updateMutation.mutate({ id: selected.id, payload, userId, businessId })
      return
    }
    if (!payload.client_uuid) payload.client_uuid = genClientUuid()
    createMutation.mutate({ payload, userId, businessId })
  }

  const enabled = !!userId && !!businessId && !businessLoading && !permissionLoading

  useEffect(() => {
    if (!enabled) return
    void prefetchPersonalSnapshot(qc, { userId, businessId })
  }, [enabled, userId, businessId, qc])

  useEffect(() => {
    if (!enabled || !isOwner || dedupeRanRef.current || !onlineManager.isOnline()) return
    dedupeRanRef.current = true
    let cancelled = false
    ;(async () => {
      try {
        const result = await dedupeEmployeeContacts(userId, businessId)
        if (cancelled || !result?.removed) return
        invalidate()
        qc.invalidateQueries({ queryKey: ['recurring-transactions'] })
        notify.success(
          `Se eliminaron ${result.removed} duplicado${result.removed === 1 ? '' : 's'}; se conservó quien tiene sueldo o datos más completos.`,
        )
      } catch {
        /* no bloquear la pantalla */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled, isOwner, userId, businessId, qc])

  const { data: recurringItems = [] } = useQuery({
    queryKey: ['recurring-transactions', businessId || userId],
    queryFn: () => listRecurringTransactions({ userId, businessId }),
    enabled,
  })

  const { data: allEmployeesData } = useQuery({
    queryKey: ['contacts', 'empleados-all', businessId || userId],
    queryFn: () => listContacts({ page: 1, pageSize: 200, kind: 'empleado', userId, businessId }),
    enabled,
    staleTime: 60_000,
  })
  const allEmployees = allEmployeesData?.data || []

  const payrollByContact = useMemo(() => {
    const map = {}
    for (const item of recurringItems) {
      if (!item.contact_id) continue
      if (!isPayrollRecurring(item)) continue
      const key = String(item.contact_id)
      if (!map[key]) map[key] = { active: 0, paused: 0 }
      if (item.is_active !== false) map[key].active += 1
      else map[key].paused += 1
    }
    return map
  }, [recurringItems])

  const seedMutation = useMutation({
    mutationFn: () => seedDemoEmployees(userId, businessId),
    onSuccess: (rows) => {
      invalidate()
      qc.invalidateQueries({ queryKey: ['contacts', 'select'] })
      if (!rows?.length) {
        notify.info('Esos empleados de ejemplo ya están en tu plantilla.')
        return
      }
      notify.success(`${rows.length} empleado${rows.length === 1 ? '' : 's'} de ejemplo listo${rows.length === 1 ? '' : 's'}`)
    },
    onError: (err) => notify.error(err?.message || 'No se pudieron crear los ejemplos'),
  })

  return (
  <div className="space-y-4">
    <Card className="border-primary/15 bg-muted/20">
      <CardContent className="pt-4 text-sm text-muted-foreground">
        Registra quién trabaja contigo (como en Versat: CI, cargo, salario de referencia).
        Pulsa ↻ en un empleado para configurar su sueldo recurrente sin salir de esta pantalla.
        No sustituye a <strong className="font-medium text-foreground">Acceso › Roles y acceso</strong> (quien entra con usuario y contraseña).
      </CardContent>
    </Card>

    <PersonalPayrollAlerts
      employees={allEmployees}
      recurringItems={recurringItems}
      payrollByContact={payrollByContact}
    />

    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative w-full sm:max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder="Buscar por nombre o cargo..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-11 pl-10"
        />
      </div>
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        {isOwner && totalCount === 0 && (
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full sm:w-auto"
            loading={seedMutation.isPending}
            onClick={() => seedMutation.mutate()}
          >
            <Sparkles className="mr-2 h-4 w-4" />
            Cargar 5 ejemplos
          </Button>
        )}
        {canCreate('finanzas') && (
          <Button type="button" className="h-11 w-full shrink-0 sm:w-auto" onClick={handleCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Nuevo empleado
          </Button>
        )}
      </div>
    </div>

    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Plantilla de personal</CardTitle>
        <CardDescription>
          {totalCount} empleado{totalCount === 1 ? '' : 's'} activo{totalCount === 1 ? '' : 's'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ResponsiveListing
          queryKey={['contacts', 'empleados', { businessId: businessId || userId, search }]}
          queryFn={({ page, pageSize }) => listContacts({
            page, pageSize, search, kind: 'empleado', userId, businessId,
          })}
          enabled={enabled}
          onMeta={({ count }) => setTotalCount(count)}
          getItemKey={(c) => c.id}
          desktopPageSize={EMPLEADOS_DESKTOP_PAGE_SIZE}
          mobilePageSize={LISTING_MOBILE_PAGE_SIZE}
          loadingMessage="Cargando empleados..."
          emptyMessage="Aún no hay empleados. Crea uno para enlazar sueldos recurrentes."
          renderItem={(c) => {
            const p = c.profile || {}
            const pay = payrollByContact[String(c.id)]
            const payrollBadge = pay?.active > 0 ? (
              <Badge variant="default" className="bg-success/15 text-success border-success/30">
                Sueldo activo
              </Badge>
            ) : pay?.paused > 0 ? (
              <Badge variant="outline">Sueldo pausado</Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">Sin plantilla</Badge>
            )
            const pending = Boolean(c._pending)
            return (
              <PendingSyncRow pending={pending}>
                <div className="flex min-w-0 items-start gap-3 sm:items-center">
                  <div className="shrink-0 rounded-full bg-primary/10 p-2">
                    <Briefcase className="h-4 w-4 text-primary" aria-hidden />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="font-medium break-words">{c.name}</div>
                    <div className="text-sm text-muted-foreground">
                      <span className="block text-xs sm:text-sm">
                        {[
                          p.document_id && `CI ${p.document_id}`,
                          p.hire_date && `Ingreso: ${formatHireDate(p.hire_date)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Sin datos de ficha'}
                      </span>
                      {(p.job_title || p.department) && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {p.job_title && (
                            <Badge variant="secondary" className="max-w-full truncate text-xs font-normal">
                              {p.job_title}
                            </Badge>
                          )}
                          {p.department && (
                            <Badge variant="outline" className="max-w-full truncate text-xs font-normal">
                              {p.department}
                            </Badge>
                          )}
                        </span>
                      )}
                      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs sm:hidden">
                        {c.phone && (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3 shrink-0" aria-hidden />
                            {c.phone}
                          </span>
                        )}
                        {c.email && (
                          <span className="inline-flex min-w-0 items-center gap-1">
                            <Mail className="h-3 w-3 shrink-0" aria-hidden />
                            <span className="truncate">{c.email}</span>
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 border-t pt-3 sm:shrink-0 sm:justify-end sm:gap-4 sm:border-0 sm:pt-0">
                  <div className="flex min-w-0 flex-col items-start gap-1 sm:items-end">
                    {p.base_salary != null && Number(p.base_salary) > 0 && (
                      <div className="whitespace-nowrap text-sm font-semibold text-foreground">
                        Ref. {Number(p.base_salary).toLocaleString('es-ES')} / mes
                      </div>
                    )}
                    {payrollBadge}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <ActionButtons module="finanzas">
                      {!String(c.id).startsWith('pending-') && (
                        <Button
                          variant="ghost"
                          size="sm"
                          action="view"
                          onClick={() => setSummaryContactId(c.id)}
                          aria-label={`Resumen de nómina de ${c.name}`}
                        >
                          <Eye className="h-4 w-4" />
                        </Button>
                      )}
                      {canCreate('finanzas') && !String(c.id).startsWith('pending-') && (
                        <Button
                          variant="ghost"
                          size="sm"
                          action="view"
                          onClick={() => openPayrollConfig(c)}
                          aria-label={pay?.active ? 'Ver o editar sueldo recurrente' : 'Configurar sueldo recurrente'}
                          title={pay?.active ? 'Ver / editar sueldo' : 'Configurar sueldo'}
                        >
                          <Repeat className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        action="edit"
                        disabled={pending}
                        onClick={() => handleEdit(c)}
                        aria-label="Editar empleado"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        action="delete"
                        disabled={pending}
                        onClick={() => setDeleteTarget(c)}
                        aria-label="Dar de baja empleado"
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </ActionButtons>
                  </div>
                </div>
              </PendingSyncRow>
            )
          }}
        />
      </CardContent>
    </Card>

    <EmployeeModal
      open={modalOpen}
      onOpenChange={setModalOpen}
      employee={selected}
      onSubmit={handleSubmit}
    />

    <ConfirmDialog
      open={!!deleteTarget}
      onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}
      title="Dar de baja empleado"
      description={`¿Dar de baja a «${deleteTarget?.name || ''}»? Conservará el historial de pagos vinculados.`}
      confirmText="Dar de baja"
      onConfirm={() => deleteMutation.mutate({ id: deleteTarget.id, userId, businessId })}
    />

    <EmployeeSummaryDialog
      open={!!summaryContactId}
      onOpenChange={(v) => { if (!v) setSummaryContactId(null) }}
      contactId={summaryContactId}
      userId={userId}
      businessId={businessId}
      canRunPayment={canCreate('finanzas')}
      onRunPayment={(recurringId) => runPayrollNowMutation.mutate(recurringId)}
      onConfigurePayroll={(id) => {
        setSummaryContactId(null)
        const row = allEmployees.find((e) => String(e.id) === String(id))
        if (row) openPayrollConfig(row)
        else {
          const next = new URLSearchParams(searchParams)
          next.set('configurar-sueldo', String(id))
          setSearchParams(next)
        }
      }}
    />

    <EmployeePayrollRecurringHost
      open={Boolean(configurarSueldoId)}
      onOpenChange={(open) => { if (!open) closePayrollConfig() }}
      contactId={configurarSueldoId}
      editRecurringId={editarSueldoId}
      employees={allEmployees}
      userId={userId}
      businessId={businessId}
      businessLoading={businessLoading}
      canCreate={canCreate('finanzas')}
    />

    <ConfirmDialog
      open={!!payrollOfferContact}
      onOpenChange={(v) => { if (!v) setPayrollOfferContact(null) }}
      title="¿Crear sueldo quincenal automático?"
      description={
        payrollOfferContact
          ? `Usaremos el salario de referencia (${formatCurrency(
            Number(payrollOfferContact.profile?.base_salary) / 2,
            defaultCurrency,
          )} cada 2 semanas, categoría Nómina) para «${payrollOfferContact.name}».`
          : ''
      }
      confirmText="Sí, crear plantilla"
      cancelText="Ahora no"
      loading={autoPayrollMutation.isPending}
      onConfirm={() => payrollOfferContact && autoPayrollMutation.mutate(payrollOfferContact)}
    />
  </div>
  )
}