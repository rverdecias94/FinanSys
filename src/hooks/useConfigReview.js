import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { getConfigReviewData, saveConfigReviewAcks } from '@/services/configReview'
import { reviewChannelConfig } from '@/utils/configReview'
import { notify } from '@/services/notifications'

export const CONFIG_REVIEW_KEY = 'config-review'

/**
 * F6 — Avisos de configuración de cajas. Ayuda, no regla: nunca bloquea nada.
 * `fallbackAccounts`: cajas ya cargadas por otra vía (el Mostrador las trae por RPC) para quien no
 * puede leer `accounts` directamente. Solo el titular puede confirmar (la escritura es del titular).
 */
export function useConfigReview({ enabled = true, fallbackAccounts = null } = {}) {
  const { session } = useSession()
  const { businessId, isOwner } = useBusiness()
  const { businessCurrencies } = useCurrency()
  const userId = session?.user?.id
  const queryClient = useQueryClient()
  const queryKey = [CONFIG_REVIEW_KEY, businessId]

  const query = useQuery({
    queryKey,
    queryFn: () => getConfigReviewData({ userId, businessId }),
    enabled: Boolean(enabled && userId && businessId),
    staleTime: 60_000,
    retry: false,
  })

  const data = query.data
  const currencies = useMemo(
    () => (businessCurrencies || []).map((c) => c.code).filter(Boolean),
    [businessCurrencies],
  )
  const accounts = data?.accounts || fallbackAccounts || null

  const issues = useMemo(() => {
    if (!data?.settings || !accounts) return []
    return reviewChannelConfig({
      settings: data.settings,
      accounts,
      currencies,
      acks: data.acks,
      sections: data.sections.sections,
      channelSections: data.sections.channelSections,
      sectionsSupported: data.sections.supported,
    })
  }, [data, accounts, currencies])

  const ackMutation = useMutation({
    mutationFn: (acks) => saveConfigReviewAcks({ userId, businessId, acks }),
    onSuccess: (merged) => {
      queryClient.setQueryData(queryKey, (prev) => (prev ? { ...prev, acks: merged } : prev))
    },
    onError: () => notify.error('No se pudo guardar tu confirmación', { description: 'Inténtalo de nuevo.' }),
  })

  return {
    issues,
    isLoading: query.isLoading,
    canConfirm: Boolean(isOwner),
    confirm: (issue) => ackMutation.mutateAsync(issue.acks),
    confirming: ackMutation.isPending,
  }
}
