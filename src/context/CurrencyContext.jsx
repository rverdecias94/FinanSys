import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '@/config/supabase'
import { useSession } from '@/hooks/useSession'
import { useQueryClient } from '@tanstack/react-query'
import { useBusiness } from '@/context/BusinessContext'
import { patchBusinessFxSettings } from '@/services/businessSettings'
import { useSubscription } from '@/context/SubscriptionContext'
import { toast } from 'sonner'
import { logAction } from '@/services/auditLogger'
import { readLocalCache, writeLocalCache } from '@/offline/localCache'

const CurrencyContext = createContext()

export function CurrencyProvider({ children }) {
  const { session } = useSession()
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const queryClient = useQueryClient()
  const [availableCurrencies, setAvailableCurrencies] = useState([])
  const [businessCurrencies, setBusinessCurrencies] = useState([])
  const [loading, setLoading] = useState(true)

  const fetchCurrencies = async () => {
    // Cache-first: pintar monedas conocidas al instante; la red refresca detrás.
    const cachedAvailable = readLocalCache('currencies:available')
    const cachedBusiness = businessId ? readLocalCache(`currencies:business:${businessId}`) : null
    if (cachedAvailable) setAvailableCurrencies(cachedAvailable)
    if (cachedBusiness) setBusinessCurrencies(cachedBusiness)
    if (cachedAvailable || cachedBusiness) setLoading(false)

    try {
      // Fetch all available currencies
      const { data: allCurrencies, error: allError } = await supabase
        .from('currencies')
        .select('*')
        .order('code')

      if (allError) throw allError
      setAvailableCurrencies(allCurrencies || [])
      writeLocalCache('currencies:available', allCurrencies || [])

      if (businessId) {
        // Fetch business specific currencies
        const { data: myCurrencies, error: myError } = await supabase
          .from('business_currencies')
          .select('*, currency:currencies(*)')
          .eq('user_id', businessId)
          .eq('is_active', true)
          .order('is_default', { ascending: false }) // Default first

        if (myError) throw myError

        // If no currencies configured (new user), set defaults (USD, CUP)
        if (!myCurrencies || myCurrencies.length === 0) {
          // We could auto-initialize here, but let's just return empty for now
          // or maybe initialize with USD/CUP if migration didn't run for new users?
          // For now, assume migration handled existing users. New users might need logic.
          setBusinessCurrencies([])
          writeLocalCache(`currencies:business:${businessId}`, [])
        } else {
          const mapped = myCurrencies.map(c => ({
            ...c.currency,
            is_default: c.is_default,
            business_currency_id: c.id
          }))
          setBusinessCurrencies(mapped)
          writeLocalCache(`currencies:business:${businessId}`, mapped)
        }
      }
    } catch (error) {
      // Offline/error: mostrar las monedas guardadas en vez de fallar. Solo
      // alarmar si SÍ hay conexión y no hay nada cacheado (problema real, no falta de red).
      if (!cachedAvailable) {
        const again = readLocalCache('currencies:available')
        if (again) setAvailableCurrencies(again)
      }
      if (!cachedBusiness && businessId) {
        const againBiz = readLocalCache(`currencies:business:${businessId}`)
        if (againBiz) setBusinessCurrencies(againBiz)
      }
      if (navigator.onLine && !cachedAvailable && !readLocalCache('currencies:available')) {
        toast.error('Error al cargar configuración de monedas')
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchCurrencies()
  }, [session, businessId])

  const toggleCurrency = async (currencyCode, isActive) => {
    if (!session?.user?.id || !isOwner) return

    try {
      if (isActive) {
        // Check plan limits
        if (subscription?.plan_id !== 'premium' && subscription?.plan_id !== 'ultra' && businessCurrencies.length >= 1) {
          toast.error('El Plan Inicial solo permite una moneda activa. Pasa a Negocio o Élite para usar varias monedas.')
          return
        }

        // Add currency
        const { error } = await supabase
          .from('business_currencies')
          .upsert({
            user_id: session.user.id,
            currency_code: currencyCode,
            is_active: true
          }, { onConflict: 'user_id, currency_code' })

        if (error) throw error
        toast.success(`Moneda ${currencyCode} activada`)
        await logAction({
          action: 'Activar',
          resource: 'Moneda',
          details: { currency_code: currencyCode },
          area: 'Configuración'
        })
        // Moneda nueva = falta su tasa: se reabre el aviso de la tasa del día aunque
        // hoy se hubiera pulsado «Más tarde». No bloquea la activación si falla.
        try {
          await patchBusinessFxSettings(session.user.id, businessId, { last_fx_prompt_date: null })
          queryClient.invalidateQueries({ queryKey: ['configuracion', 'general-settings'] })
        } catch { /* sin efecto: el aviso saldrá la próxima vez */ }
      } else {
        // Deactivate (remove)
        // Check if it's the default one
        const currency = businessCurrencies.find(c => c.code === currencyCode)
        if (currency?.is_default) {
          toast.error('No puedes desactivar la moneda principal')
          return
        }

        const { error } = await supabase
          .from('business_currencies')
          .delete()
          .eq('user_id', session.user.id)
          .eq('currency_code', currencyCode)

        if (error) throw error
        toast.success(`Moneda ${currencyCode} desactivada`)
        await logAction({
          action: 'Desactivar',
          resource: 'Moneda',
          details: { currency_code: currencyCode },
          area: 'Configuración'
        })
      }
      await fetchCurrencies()
    } catch (error) {
      toast.error('Error al actualizar moneda')
    }
  }

  const setMainCurrency = async (currencyCode) => {
    if (!session?.user?.id || !isOwner) return

    try {
      // Set all to false first (or update specifically)
      // Supabase doesn't support update all easily in one go without a function or multiple calls
      // We can use a transaction or just update the new default

      // Update new default
      const { error } = await supabase
        .from('business_currencies')
        .update({ is_default: true })
        .eq('user_id', session.user.id)
        .eq('currency_code', currencyCode)

      if (error) throw error

      // Update others to false
      await supabase
        .from('business_currencies')
        .update({ is_default: false })
        .eq('user_id', session.user.id)
        .neq('currency_code', currencyCode)

      toast.success(`Moneda principal actualizada a ${currencyCode}`)
      await logAction({
        action: 'Establecer Principal',
        resource: 'Moneda',
        details: { currency_code: currencyCode },
        area: 'Configuración'
      })
      await fetchCurrencies()
    } catch (error) {
      toast.error('Error al cambiar moneda principal')
    }
  }

  const formatCurrency = (amount, currencyCode) => {
    const value = Number(amount)
    const safe = Number.isFinite(value) ? value : 0
    try {
      return new Intl.NumberFormat('es-ES', {
        style: 'currency',
        currency: currencyCode || 'USD',
        minimumFractionDigits: 2
      }).format(safe)
    } catch {
      // P2.5: código de moneda no-ISO (RangeError) → fallback decimal + código.
      const decimal = new Intl.NumberFormat('es-ES', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(safe)
      return currencyCode ? `${decimal} ${currencyCode}` : decimal
    }
  }

  return (
    <CurrencyContext.Provider value={{
      availableCurrencies,
      businessCurrencies,
      loading,
      toggleCurrency,
      setMainCurrency,
      formatCurrency,
      refreshCurrencies: fetchCurrencies
    }}>
      {children}
    </CurrencyContext.Provider>
  )
}

export const useCurrency = () => useContext(CurrencyContext)
