import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient, onlineManager } from '@tanstack/react-query'
import { RecurringModal } from '@/components/finanzas/RecurringModal'
import { usePeriodLock } from '@/hooks/usePeriodLock'
import { useCurrency } from '@/context/CurrencyContext'
import { getFinanceCategories, getPaymentMethods } from '@/services/finanzas'
import { listAccounts } from '@/services/accounts'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { notifyOfflineQueued } from '@/services/notifyWrap'
import { genClientUuid } from '@/offline/clientUuid'
import { isNetworkError } from '@/offline/isNetworkError'
import { markOffline } from '@/offline/networkGuard'
import { RECURRING_CREATE_KEY, RECURRING_UPDATE_KEY } from '@/offline/mutationDefaults'
import {
  applyOptimisticRecurringCreate,
  applyOptimisticRecurringUpdate,
  buildPendingRecurringRow,
  clearOptimisticRecurring,
  serializeRecurringPayload,
} from '@/offline/optimisticRecurring'
import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'
import { listRecurringTransactions } from '@/services/recurringTransactions'

export function EmployeePayrollRecurringHost({
  open,
  onOpenChange,
  contactId,
  employees = [],
  userId,
  businessId,
  businessLoading = false,
  canCreate = false,
  /** Si se pasa, edita plantilla existente en lugar de crear. */
  editRecurringId = null,
}) {
  const queryClient = useQueryClient()
  const { businessCurrencies } = useCurrency()
  const { closedThrough } = usePeriodLock()
  const scope = businessId || userId

  const employeeInList = useMemo(
    () => (employees || []).find((c) => String(c.id) === String(contactId)),
    [employees, contactId],
  )

  const { data: fetchedContact } = useQuery({
    queryKey: ['contacts', 'payroll-setup', contactId, scope],
    queryFn: async () => {
      const effectiveUserId = getEffectiveUserId(userId, businessId)
      const { data, error } = await supabase
        .from('contacts')
        .select('*')
        .eq('id', contactId)
        .eq('user_id', effectiveUserId)
        .maybeSingle()
      if (error) throw error
      return data
    },
    enabled: open && !!contactId && !!userId && !employeeInList,
  })

  const payrollContact = employeeInList || fetchedContact || null
  const contactList = useMemo(() => {
    if (employees?.length) return employees
    return payrollContact ? [payrollContact] : []
  }, [employees, payrollContact])

  const ready = !!userId && !!businessId && !businessLoading && canCreate

  const { data: categories } = useQuery({
    queryKey: ['financeCategories', scope],
    queryFn: () => getFinanceCategories(),
    enabled: open && ready,
  })

  const { data: paymentMethods } = useQuery({
    queryKey: ['paymentMethods', scope],
    queryFn: () => getPaymentMethods(),
    enabled: open && ready,
  })

  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts', scope, 'active'],
    queryFn: () => listAccounts({ userId, businessId, activeOnly: true }),
    enabled: open && ready,
  })

  const { data: recurringItems = [] } = useQuery({
    queryKey: ['recurring-transactions', scope],
    queryFn: () => listRecurringTransactions({ userId, businessId }),
    enabled: open && ready,
  })

  const editItem = useMemo(() => {
    if (!editRecurringId) return null
    return (recurringItems || []).find((r) => String(r.id) === String(editRecurringId)) || null
  }, [editRecurringId, recurringItems])

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['recurring-transactions'] })
    queryClient.invalidateQueries({ queryKey: ['transactions'] })
    queryClient.invalidateQueries({ queryKey: ['filteredTotals'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    queryClient.invalidateQueries({ queryKey: ['balanceConfig'] })
    queryClient.invalidateQueries({ queryKey: ['accounts'] })
  }

  const createMutation = useMutation({
    mutationKey: RECURRING_CREATE_KEY,
    onMutate: async (vars) => {
      const payload = vars?.payload || {}
      const clientUuid = payload.client_uuid
      const contactName = payrollContact?.name
      if (clientUuid) {
        applyOptimisticRecurringCreate(
          queryClient,
          buildPendingRecurringRow(payload, { userId, businessId, contactName }),
        )
      }
      if (!onlineManager.isOnline()) notifyOfflineQueued('Repetición')
      return { clientUuid }
    },
    onSuccess: () => {
      invalidate()
      onOpenChange(false)
    },
    onError: (error, vars, ctx) => {
      const uuid = ctx?.clientUuid || vars?.payload?.client_uuid
      if (isNetworkError(error)) {
        markOffline()
        notifyOfflineQueued('Repetición')
        return
      }
      if (uuid) clearOptimisticRecurring(queryClient, uuid)
      notify.error(getSupabaseErrorMessage(error))
    },
  })

  const updateMutation = useMutation({
    mutationKey: RECURRING_UPDATE_KEY,
    onSuccess: () => {
      invalidate()
      onOpenChange(false)
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  const handleSubmit = (raw) => {
    const payload = serializeRecurringPayload(raw)
    if (raw?.id && !String(raw.id).startsWith('pending-')) {
      updateMutation.mutate({ id: raw.id, payload, userId, businessId })
      return
    }
    if (!payload.client_uuid) payload.client_uuid = genClientUuid()
    createMutation.mutate({ payload, userId, businessId })
  }

  if (!open || !contactId) return null

  return (
    <RecurringModal
      open={open}
      onOpenChange={onOpenChange}
      onSubmit={handleSubmit}
      item={editItem}
      categories={categories}
      paymentMethods={paymentMethods}
      currencies={businessCurrencies}
      contacts={contactList}
      accounts={accounts}
      payrollPreset={!editItem}
      payrollContactId={String(contactId)}
      payrollContact={payrollContact}
      submitting={createMutation.isPending || updateMutation.isPending}
      closedThrough={closedThrough}
    />
  )
}