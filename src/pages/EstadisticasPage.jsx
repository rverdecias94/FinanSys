import { useCallback } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { BarChart3, ShoppingCart, Store, TrendingUp } from 'lucide-react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useSubscription } from '@/context/SubscriptionContext'
import StoreStatsPanel from '@/components/tienda/StoreStatsPanel'
import PosStatsPanel from '@/components/mostrador/PosStatsPanel'
import ProfitStatsPanel from '@/components/stats/ProfitStatsPanel'
import { isPaidPlanId } from '@/lib/plans'
import { statsTabsFor } from '@/utils/statsAccess'

const TAB_LABELS = {
  store: { label: 'Sitio Web', Icon: Store },
  pos: { label: 'Mostrador', Icon: ShoppingCart },
  profit: { label: 'Ganancia', Icon: TrendingUp },
}

/**
 * Estadísticas del negocio: Sitio Web, Mostrador y Ganancia en pestañas.
 * Acceso: titular o quien administra (permiso `team.manage`). Mostrador y Ganancia
 * además exigen `finanzas.view`, porque sus cifras salen de las ventas de Finanzas.
 */
export default function EstadisticasPage() {
  const { businessId } = useBusiness()
  const { isOwner, hasPermission, loading } = usePermissions()
  const { subscription } = useSubscription()
  const isElite = subscription?.plan_id === 'ultra'
  const [params, setParams] = useSearchParams()
  const tabs = statsTabsFor({ isOwner, hasPermission, isElite, isPaid: isPaidPlanId(subscription?.plan_id) })
  const active = tabs.includes(params.get('tab')) ? params.get('tab') : tabs[0]

  const changeTab = useCallback((tab) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('tab', tab)
      return next
    }, { replace: true })
  }, [setParams])

  if (loading) return null
  if (tabs.length === 0) return <Navigate to="/" replace />

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <BarChart3 className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Estadísticas
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {tabs.includes('store')
            ? 'Cómo se vende por el Sitio Web y por el Mostrador'
            : 'Cómo se vende por el Mostrador'}
          {tabs.includes('profit') ? ', y cuánto ganas de verdad.' : '.'}
        </p>
      </div>

      <Tabs value={active} onValueChange={changeTab} className="space-y-5">
        {tabs.length > 1 && (
          <TabsList className="w-full sm:w-auto">
            {tabs.map((key) => {
              const { label, Icon } = TAB_LABELS[key]
              return (
                <TabsTrigger key={key} value={key} className="flex-1 gap-1.5 sm:flex-none">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {label}
                </TabsTrigger>
              )
            })}
          </TabsList>
        )}
        {tabs.includes('store') && (
          <TabsContent value="store">
            <StoreStatsPanel businessId={businessId} isOwner={Boolean(isOwner)} />
          </TabsContent>
        )}
        {tabs.includes('pos') && (
          <TabsContent value="pos">
            <PosStatsPanel businessId={businessId} />
          </TabsContent>
        )}
        {tabs.includes('profit') && (
          <TabsContent value="profit">
            <ProfitStatsPanel businessId={businessId} isElite={isElite} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  )
}
