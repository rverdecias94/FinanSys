/* eslint-disable react/prop-types */
// Drill-down de los totales de Finanzas (A.3): al tocar Total Ingresos, Total
// Gastos o Balance Neto se abre esta ventana con lo que compone esa cifra:
// resumen por moneda, desglose por categoría y la lista de transacciones.
// Usa los MISMOS filtros que la tarjeta (sin anuladas) para que cuadre siempre.
import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { TrendingUp, TrendingDown, Clock, ChevronRight, Inbox } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { listDrilldownTransactions, DRILLDOWN_MAX_ROWS } from '@/services/finanzas'
import {
  categoryBreakdown, filterDrilldownRows, openAmount, summarizeByCurrency,
} from '@/utils/drilldown'

const PAGE = 20

const TITLES = {
  income: 'Detalle de ingresos',
  expense: 'Detalle de gastos',
  net: 'Detalle del balance neto',
}

function statusLabels(type) {
  if (type === 'income') return { settled: 'Cobradas', pending: 'Por cobrar' }
  if (type === 'expense') return { settled: 'Pagadas', pending: 'Por pagar' }
  return { settled: 'Liquidadas', pending: 'Pendientes' }
}

function SummaryTile({ label, value, tone = 'default', hint, wide = false }) {
  const toneClass = tone === 'success' ? 'text-success' : tone === 'destructive' ? 'text-destructive' : 'text-foreground'
  return (
    <div className={`min-w-0 rounded-lg border bg-muted/30 p-3 ${wide ? 'col-span-2 sm:col-span-1' : ''}`}>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        {tone === 'warning' && <Clock className="h-3 w-3 shrink-0 text-warning" aria-hidden="true" />}
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-1 break-words font-semibold tabular-nums ${wide ? 'text-base' : 'text-sm sm:text-base'} ${toneClass}`}>{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  )
}

// El formato de moneda une número y código con espacio duro; en tarjetas
// estrechas dejamos que el código («CUP») pase a la línea siguiente entero.
const softCode = (str) => String(str).replace(/[\u00a0\u202f](?=[^\d\s,.-])/g, ' ')

function CurrencySummary({ code, s, type, formatCurrency }) {
  const f = (v) => softCode(formatCurrency(v, code))
  if (type === 'income') {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <SummaryTile wide label="Total ingresos" value={`+\u00a0${f(s.income)}`} tone="success" />
        <SummaryTile label="Ya cobrado" value={f(s.settledIncome)} />
        <SummaryTile label="Por cobrar" value={f(s.pendingIncome)} tone="warning" />
      </div>
    )
  }
  if (type === 'expense') {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <SummaryTile wide label="Total gastos" value={`−\u00a0${f(s.expense)}`} tone="destructive" />
        <SummaryTile label="Ya pagado" value={f(s.settledExpense)} />
        <SummaryTile label="Por pagar" value={f(s.pendingExpense)} tone="warning" />
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <SummaryTile label="Ingresos" value={`+\u00a0${f(s.income)}`} tone="success" />
      <SummaryTile label="Gastos" value={`−\u00a0${f(s.expense)}`} tone="destructive" />
      <SummaryTile
        wide
        label="Balance neto"
        value={f(s.net)}
        tone={s.net >= 0 ? 'success' : 'destructive'}
        hint={(s.pendingIncome > 0 || s.pendingExpense > 0) ? `Ya cobrado y pagado: ${f(s.settledNet)}` : null}
      />
    </div>
  )
}

function CategoryBars({ list, type, code, formatCurrency }) {
  // Animación de entrada: las barras crecen desde 0 tras montar.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(id)
  }, [])
  const bar = type === 'income' ? 'bg-success' : 'bg-destructive'
  return (
    <ul className="space-y-2.5">
      {list.map((c) => (
        <li key={c.category} className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">
              {c.category}
              <span className="ml-1 text-xs text-muted-foreground">({c.count})</span>
            </span>
            <span className="shrink-0 tabular-nums font-medium">
              {formatCurrency(c.amount, code)}
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">{Math.round(c.pct)}%</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div
              className={`h-full rounded-full ${bar} transition-[width] duration-700 ease-out`}
              style={{ width: ready ? `${Math.max(c.pct, 1)}%` : '0%' }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

function TxRow({ tx, formatCurrency, onView }) {
  const isIncome = tx.type === 'income'
  const open = openAmount(tx)
  const pendingLabel = isIncome ? 'Por cobrar' : 'Por pagar'
  return (
    <li>
      <button
        type="button"
        onClick={() => onView?.(tx)}
        className="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className={`shrink-0 rounded-full p-2 ${isIncome ? 'bg-success/10' : 'bg-destructive/10'}`}>
          {isIncome
            ? <TrendingUp className="h-4 w-4 text-success" aria-hidden="true" />
            : <TrendingDown className="h-4 w-4 text-destructive" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium">{tx.description || tx.category || 'Sin descripción'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{tx.date ? format(new Date(tx.date), 'd MMM yyyy', { locale: es }) : ''}</span>
            {tx.category ? <Badge variant="outline" className="max-w-[10rem] truncate px-1.5 py-0 text-[11px] font-normal">{tx.category}</Badge> : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`whitespace-nowrap text-sm font-semibold tabular-nums ${isIncome ? 'text-success' : 'text-destructive'}`}>
            {isIncome ? '+' : '−'} {formatCurrency(tx.amount, tx.currency)}
          </span>
          {open > 0 && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3 text-warning" aria-hidden="true" />
              {tx.status === 'partial' ? `Falta ${formatCurrency(open, tx.currency)}` : pendingLabel}
            </span>
          )}
        </div>
        <ChevronRight className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
      </button>
    </li>
  )
}

export function TotalDrilldownDialog({
  open,
  onOpenChange,
  kind = 'income',
  filters = {},
  periodLabel,
  userId,
  businessId,
  formatCurrency,
  onView,
}) {
  const [netType, setNetType] = useState('all')
  const [status, setStatus] = useState('all')
  const [visible, setVisible] = useState(PAGE)

  // Al abrir otra tarjeta, reiniciar selectores.
  useEffect(() => {
    if (open) {
      setNetType('all')
      setStatus('all')
      setVisible(PAGE)
    }
  }, [open, kind])

  useEffect(() => { setVisible(PAGE) }, [status, netType])

  const type = kind === 'net' ? netType : kind
  const fetchType = kind === 'net' ? undefined : kind

  const { data: rows = [], isLoading, isError } = useQuery({
    queryKey: ['finance-drilldown', {
      userId: businessId || userId, kind: fetchType || 'all', ...filters,
    }],
    queryFn: () => listDrilldownTransactions({ userId, businessId, type: fetchType, ...filters }),
    enabled: open && !!userId,
    staleTime: 0,
  })

  const scoped = useMemo(() => filterDrilldownRows(rows, { type }), [rows, type])
  const summary = useMemo(() => summarizeByCurrency(scoped), [scoped])
  const categories = useMemo(
    () => (type === 'all' ? null : categoryBreakdown(scoped, type)),
    [scoped, type],
  )
  const list = useMemo(() => filterDrilldownRows(scoped, { status }), [scoped, status])
  const currencies = Object.keys(summary).sort()
  const labels = statusLabels(type)
  const truncated = rows.length >= DRILLDOWN_MAX_ROWS

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1rem)] max-w-2xl gap-5 rounded-lg p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{TITLES[kind]}</DialogTitle>
          <DialogDescription>
            {periodLabel ? `${periodLabel} · ` : ''}con los filtros que tienes puestos. Las anuladas no cuentan.
          </DialogDescription>
        </DialogHeader>

        {kind === 'net' && (
          <Tabs value={netType} onValueChange={setNetType}>
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="all">Todo</TabsTrigger>
              <TabsTrigger value="income">Ingresos</TabsTrigger>
              <TabsTrigger value="expense">Gastos</TabsTrigger>
            </TabsList>
          </Tabs>
        )}

        {isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Skeleton className="col-span-2 h-16 sm:col-span-1" /><Skeleton className="h-16" /><Skeleton className="h-16" />
            </div>
            <Skeleton className="h-24" />
            <Skeleton className="h-14" /><Skeleton className="h-14" />
          </div>
        ) : isError ? (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            No se pudo cargar el detalle. Revisa la conexión e inténtalo de nuevo.
          </p>
        ) : scoped.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            <Inbox className="h-6 w-6" aria-hidden="true" />
            No hay movimientos en este período con estos filtros.
          </div>
        ) : (
          <>
            {/* 1. Resumen por moneda */}
            <section className="space-y-3" aria-label="Resumen">
              {currencies.map((code) => (
                <div key={code} className="space-y-1.5">
                  {currencies.length > 1 && <div className="text-xs font-semibold text-muted-foreground">{code}</div>}
                  <CurrencySummary code={code} s={summary[code]} type={type} formatCurrency={formatCurrency} />
                </div>
              ))}
            </section>

            {/* 2. Por categoría (solo ingresos o gastos) */}
            {categories && Object.keys(categories).length > 0 && (
              <section className="space-y-3" aria-label="Por categoría">
                <h3 className="text-sm font-semibold">Por categoría</h3>
                {Object.keys(categories).sort().map((code) => (
                  <div key={code} className="space-y-2">
                    {currencies.length > 1 && <div className="text-xs font-semibold text-muted-foreground">{code}</div>}
                    <CategoryBars list={categories[code]} type={type} code={code} formatCurrency={formatCurrency} />
                  </div>
                ))}
              </section>
            )}

            {/* 3. Lista de transacciones */}
            <section className="space-y-3" aria-label="Transacciones">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <h3 className="text-sm font-semibold">Transacciones</h3>
                <Tabs value={status} onValueChange={setStatus}>
                  <TabsList className="grid h-9 w-full grid-cols-3 sm:w-auto">
                    <TabsTrigger value="all" className="px-2 text-xs sm:px-3">Todas</TabsTrigger>
                    <TabsTrigger value="settled" className="px-2 text-xs sm:px-3">{labels.settled}</TabsTrigger>
                    <TabsTrigger value="pending" className="px-2 text-xs sm:px-3">{labels.pending}</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              {list.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                  Nada en «{status === 'pending' ? labels.pending : labels.settled}».
                </p>
              ) : (
                <>
                  <ul className="space-y-2">
                    {list.slice(0, visible).map((tx) => (
                      <TxRow key={tx.id} tx={tx} formatCurrency={formatCurrency} onView={onView} />
                    ))}
                  </ul>
                  <div className="flex flex-col items-center gap-2 pt-1 text-xs text-muted-foreground">
                    <span>Mostrando {Math.min(visible, list.length)} de {list.length}</span>
                    {visible < list.length && (
                      <Button variant="outline" size="sm" onClick={() => setVisible((v) => v + PAGE)}>
                        Ver más
                      </Button>
                    )}
                    {truncated && <span>Solo se cargan las {DRILLDOWN_MAX_ROWS} más recientes. Acota el período.</span>}
                  </div>
                </>
              )}
            </section>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default TotalDrilldownDialog
