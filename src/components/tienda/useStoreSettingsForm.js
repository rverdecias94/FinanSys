import { useCallback, useMemo, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { listStoreAccounts, saveStoreSettings, saveStoreLocation, saveStorePublished } from '@/services/store'
import { useCurrency } from '@/context/CurrencyContext'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import {
  buildSettingsPayload, formFromSettings, parseCoords, sectionDirty, sectionError,
  sectionHasLocationChange, sectionHasSettingsChange,
} from '@/utils/storeSettingsForm'

// Estado único del formulario de Sitio Web (lo comparten el asistente y Ajustes, así
// lo escrito no se pierde al cambiar de pestaña) + guardado por sección.
export function useStoreSettingsForm({ businessId, settings, onSaved }) {
  const [form, setForm] = useState(() => formFromSettings(settings))
  const set = useCallback((key, value) => setForm((prev) => ({ ...prev, [key]: value })), [])

  const accountsQuery = useQuery({
    queryKey: ['store-accounts', businessId],
    queryFn: () => listStoreAccounts(businessId),
    enabled: Boolean(businessId),
  })
  const accounts = useMemo(() => accountsQuery.data || [], [accountsQuery.data])
  const accountCurrencies = useMemo(() => [...new Set(accounts.map((a) => a.currency_code))], [accounts])
  const { businessCurrencies } = useCurrency()
  const currencyCodes = useMemo(() => {
    const fromBiz = (businessCurrencies || [])
      .map((c) => c?.code || c?.currency_code || c?.currency?.code)
      .filter(Boolean)
    const union = [...new Set([...fromBiz, ...accountCurrencies])]
    return union.length ? union : ['CUP', 'USD']
  }, [businessCurrencies, accountCurrencies])

  const saveMutation = useMutation({
    mutationFn: async (section) => {
      let data = {}
      if (sectionHasSettingsChange(section, form, settings)) {
        data = { ...data, ...(await saveStoreSettings(buildSettingsPayload(section, form, settings, businessId))) }
      }
      if (sectionHasLocationChange(section, form, settings)) {
        const coords = parseCoords(form.locationInput)
        data = { ...data, ...(await saveStoreLocation({ businessId, lat: coords?.lat ?? null, lng: coords?.lng ?? null })) }
      }
      return data
    },
    onSuccess: (data) => {
      onSaved(data)
      notify.success('Cambios guardados')
    },
    onError: (err) => {
      if (err?.code === '23505') {
        notify.error('Ese enlace ya está en uso', { description: 'Prueba con otro nombre para tu tienda.' })
        return
      }
      notify.error(getSupabaseErrorMessage(err))
    },
  })

  return {
    businessId, settings, onSaved, form, set, accounts, accountCurrencies, currencyCodes,
    dirty: (section) => sectionDirty(section, form, settings),
    error: (section) => sectionError(section, form, settings),
    saving: saveMutation.isPending,
    save: (section) => saveMutation.mutateAsync(section).then(() => true, () => false),
  }
}

// Publicar/ocultar se guarda al instante y solo toca ese dato (el interruptor de Ajustes
// y el botón final del asistente usan lo mismo).
export function usePublishStore({ businessId, settings, onSaved }) {
  const mutation = useMutation({
    mutationFn: (next) => saveStorePublished({ businessId, published: next }),
    onSuccess: (data, next) => {
      onSaved({ ...settings, ...data })
      notify.success(next ? 'Tienda publicada' : 'Tienda oculta')
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const request = async (next) => {
    if (mutation.isPending) return false
    if (next && !settings.catalog_slug) {
      notify.error('Primero guarda el enlace de tu tienda', {
        description: 'Escríbelo en «Datos» y pulsa «Guardar cambios»; después podrás publicarla.',
      })
      return false
    }
    try {
      await mutation.mutateAsync(next)
      return true
    } catch {
      return false
    }
  }

  return {
    // Mientras guarda se ve el valor pedido; si falla, vuelve solo al guardado.
    checked: mutation.isPending ? Boolean(mutation.variables) : Boolean(settings.store_enabled),
    pending: mutation.isPending,
    request,
  }
}
