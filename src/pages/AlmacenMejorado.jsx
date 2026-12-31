import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { onlineManager, useIsRestoring, useQuery, useQueryClient } from '@tanstack/react-query'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { prefetchWarehouseSnapshot } from '@/offline/prefetchReadSnapshots'
import { CardsBodySkeleton } from '@/components/common/pageSkeletons'
import {
  Package,
  Boxes,
  FileText,
  Bell,
  History,
} from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { SectionSwitcher } from '@/components/navigation/SectionSwitcher'

// P0-002/008: ubicaciones/FEFO no cableados → ocultos hasta tener stock_balances.
// Comprobantes y Alertas son avanzadas: solo quien puede mover stock (warehouse.move).
const ALMACEN_SECTIONS = [
  { value: 'products', label: 'Productos', icon: Boxes },
  { value: 'movements', label: 'Movimientos', icon: History },
  { value: 'documents', label: 'Comprobantes', icon: FileText, requiresMove: true },
  { value: 'insights', label: 'Alertas', icon: Bell, requiresMove: true },
]

export function visibleAlmacenSections(canMove) {
  return ALMACEN_SECTIONS.filter((s) => !s.requiresMove || canMove)
}
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { PermissionGuard, usePermissionCheck } from '@/components/common/PermissionGuard'
import { AlmacenDashboard } from '@/components/almacen/AlmacenDashboard'
import { PlanLimitFeedback } from '@/components/common/PlanLimitFeedback'
import { ExportButton } from '@/components/common/ExportButton'
import { ProductList } from '@/components/almacen/ProductList'
import { MovementList } from '@/components/almacen/MovementList'
import { DocumentList } from '@/components/almacen/DocumentList'
import { WarehouseInsightsPanel } from '@/components/almacen/WarehouseInsightsPanel'
import { WarehouseOperationModal } from '@/components/almacen/WarehouseOperationModal'
import { ReceiveGoodsModal } from '@/components/almacen/ReceiveGoodsModal'
import { MovementModal } from '@/components/almacen/MovementModal'
import { RegisterOperationWizard } from '@/components/almacen/RegisterOperationWizard'
import { WarehouseActionsBar } from '@/components/almacen/WarehouseActionsBar'
import { ReplacementMarginPanel } from '@/components/almacen/ReplacementMarginPanel'
import { notify } from '@/services/notifications'
import {
  listProductsForSelection,
  exportProducts,
  getProductCategories,
  getAlmacenStats
} from '@/services/almacen'

export default function AlmacenMejorado() {
  const { session } = useSession()
  const { businessId, loading: businessLoading } = useBusiness()
  const { canView, hasPermission } = usePermissionCheck()
  const queryClient = useQueryClient()
  const online = useOnlineStatus()
  const isRestoring = useIsRestoring()

  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState(() => {
    const t = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') : null
    return ['products', 'movements', 'documents', 'insights'].includes(t) ? t : 'products'
  })
  const [opMode, setOpMode] = useState(null)
  const [wizardOpen, setWizardOpen] = useState(false)
  const [createRequested, setCreateRequested] = useState(false)
  // Producto recién creado que se quiere recibir de inmediato (viene del aviso «Recibir ahora»).
  const [receiveProductId, setReceiveProductId] = useState(null)
  // Productos y proveedor que llegan desde «Qué comprar» ({ productIds, partner }).
  const [receiveList, setReceiveList] = useState(null)
  const [receivedCount, setReceivedCount] = useState(0)

  const userId = session?.user?.id

  useEffect(() => {
    if (!online || !userId || !businessId || businessLoading || isRestoring) return undefined
    let cancelled = false
    queueMicrotask(() => {
      if (!cancelled) void prefetchWarehouseSnapshot(queryClient, { userId, businessId })
    })
    return () => { cancelled = true }
  }, [online, userId, businessId, businessLoading, isRestoring, queryClient])

  const refreshWarehouse = () => {
    queryClient.invalidateQueries({ queryKey: ['warehouse'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  // Un producto nuevo nace con stock 0: se ofrece cargarlo con «Recibir» (comprobante y costo).
  const handleProductCreated = (product) => {
    const id = product?.id
    if (id == null || product?._pending || String(id).startsWith('pending-')) return
    if (!hasPermission('warehouse.move') || !onlineManager.isOnline()) return
    notify.success('Producto creado con stock 0', {
      description: 'Carga su stock con «Recibir».',
      duration: 12000,
      action: {
        label: 'Recibir ahora',
        onClick: () => { setReceiveProductId(id); setOpMode('receipt') },
      },
    })
  }

  const handleExportProducts = async () => {
    try {
      await exportProducts(businessId || userId)
      notify.success('Exportación iniciada')
    } catch {
      notify.error('Error al exportar productos')
    }
  }

  const effectiveBusinessKey = businessId || userId

  const { data: statsData, isLoading: isLoadingStats } = useQuery({
    queryKey: ['warehouse', 'stats', effectiveBusinessKey],
    queryFn: () => getAlmacenStats(userId, businessId),
    enabled: !!userId && canView('warehouse'),
  })

  const { data: categoriesData } = useQuery({
    queryKey: ['warehouse', 'productCategories'],
    queryFn: () => getProductCategories(),
    enabled: canView('warehouse'),
    staleTime: 5 * 60 * 1000,
  })

  const { data: productsSelectionData } = useQuery({
    queryKey: ['warehouse', 'productsSelection', effectiveBusinessKey],
    queryFn: () => listProductsForSelection({ userId, businessId, limit: 5000 }),
    enabled: !!userId && canView('warehouse'),
    staleTime: 5 * 60 * 1000,
  })

  const categories = categoriesData ?? []
  const productsForSelection = productsSelectionData ?? []
  const canMove = hasPermission('warehouse.move')
  const canCreate = hasPermission('warehouse.create')
  const sections = visibleAlmacenSections(canMove)
  const activeTab = sections.some((s) => s.value === tab) ? tab : 'products'

  useEffect(() => {
    const t = searchParams.get('tab')
    if (t && sections.some((s) => s.value === t)) setTab(t)
  }, [searchParams, sections])

  if (!canView('warehouse')) {
    return (
      <div className="flex items-center justify-center h-96">
        <Card className="p-6 text-center">
          <CardContent>
            <Package className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">Acceso Restringido</h3>
            <p className="text-muted-foreground">
              No tienes permisos para acceder al módulo de Almacén.
            </p>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-3">
          <div className="p-2 bg-primary/10 rounded-lg">
            <Package className="w-8 h-8 text-primary" />
          </div>
          <div>
            Almacén
            <p className="mt-1 text-sm font-normal text-muted-foreground">
              Productos que compras y vendes, con stock y costo.
            </p>
            <PlanLimitFeedback metric="products" label="Productos" className="mt-1" />
          </div>
        </h1>

        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <PermissionGuard permission="warehouse.export">
            <ExportButton
              format="excel"
              label="Exportar"
              size="default"
              onClick={handleExportProducts}
              className="h-11 w-full justify-center sm:w-auto"
            />
          </PermissionGuard>
        </div>
      </div>

      <ReplacementMarginPanel onApplied={refreshWarehouse} />

      {(canMove || canCreate) && (
        <WarehouseActionsBar
          canMove={canMove}
          canCreate={canCreate}
          onWizard={() => setWizardOpen(true)}
          onAction={(mode) => { setReceiveProductId(null); setOpMode(mode) }}
          onCreateProduct={() => { setTab('products'); setCreateRequested(true) }}
        />
      )}

      <AlmacenDashboard stats={statsData} loading={isRestoring || isLoadingStats} />

      <Tabs value={activeTab} onValueChange={setTab} className="space-y-4">
        <SectionSwitcher
          value={activeTab}
          onValueChange={setTab}
          options={sections}
          label="Vista"
        />

        <TabsContent value="products">
          {isRestoring ? <CardsBodySkeleton cards={4} /> : (
            <ProductList
              userId={userId}
              businessId={businessId}
              enabled={canView('warehouse')}
              onRefresh={refreshWarehouse}
              onProductCreated={handleProductCreated}
              categories={categories}
              online={online}
              createRequested={createRequested}
              onCreateHandled={() => setCreateRequested(false)}
            />
          )}
        </TabsContent>

        <TabsContent value="movements">
          {isRestoring ? <CardsBodySkeleton cards={4} /> : (
            <MovementList
              userId={userId}
              businessId={businessId}
              enabled={canView('warehouse')}
              products={productsForSelection}
              onRefresh={refreshWarehouse}
              online={online}
            />
          )}
        </TabsContent>

        {canMove && (
        <TabsContent value="documents">
          <DocumentList
            userId={userId}
            businessId={businessId}
            enabled={canView('warehouse')}
            onRefresh={refreshWarehouse}
          />
        </TabsContent>
        )}

        {canMove && (
        <TabsContent value="insights">
          <WarehouseInsightsPanel
            userId={userId}
            businessId={businessId}
            products={productsForSelection}
            enabled={canView('warehouse')}
            onReceive={(list) => { setReceiveProductId(null); setReceiveList(list); setOpMode('receipt') }}
            receivedCount={receivedCount}
          />
        </TabsContent>
        )}
      </Tabs>

      <RegisterOperationWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        online={online}
        onChoose={(mode) => { setWizardOpen(false); setReceiveProductId(null); setOpMode(mode) }}
      />

      <ReceiveGoodsModal
        open={opMode === 'receipt'}
        onOpenChange={(o) => { if (!o) { setOpMode(null); setReceiveProductId(null); setReceiveList(null) } }}
        initialProductId={receiveProductId}
        initialProductIds={receiveList?.productIds}
        initialPartner={receiveList?.partner}
        products={productsForSelection}
        onSuccess={() => { setReceivedCount((n) => n + 1); refreshWarehouse() }}
      />
      <MovementModal
        open={opMode === 'quick'}
        onOpenChange={(o) => { if (!o) setOpMode(null) }}
        products={productsForSelection}
        onSuccess={() => { setOpMode(null); refreshWarehouse() }}
      />
      <WarehouseOperationModal
        open={['issue', 'adjustment', 'count'].includes(opMode)}
        onOpenChange={(o) => { if (!o) setOpMode(null) }}
        mode={['issue', 'adjustment', 'count'].includes(opMode) ? opMode : 'issue'}
        products={productsForSelection}
        onSuccess={refreshWarehouse}
      />
    </div>
  )
}
