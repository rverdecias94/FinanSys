import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import PropTypes from 'prop-types'
import { format } from 'date-fns'
import { es } from 'date-fns/locale'
import { Clock, ChevronRight, Inbox, TrendingDown, TrendingUp } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { listDrilldownTransactions } from '@/services/finanzas'
import { parseCalendarDate } from '@/utils/calendarDate'
import {
  categoryBreakdown, filterDrilldownRows, openAmount, summarizeByCurrency,
} from '@/utils/drilldown'

const VISIBLE_PAGE_SIZE = 20
const EMPTY_ROWS = []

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

function SummaryTile({ label, value, tone = 'default', hint }) {
  const toneClass = tone === 'success'
    ? 'text-success'
    : tone === 'destructive'
      ? 'text-destructive'
      : tone === 'warning'
        ? 'text-warning'
        : 'text-foreground'

  return (
    <div className="min-w-0 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        {tone === 'warning' && <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />}
        <span className="truncate">{label}</span>
      </div>
      <div className={`mt-1 break-words text-sm font-semibold tabular-nums sm:text-base ${toneClass}`}>{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div> : null}
    </div>
  )
}

SummaryTile.propTypes = {
  label: PropTypes.string.isRequired,
  value: PropTypes.node.isRequired,
  tone: PropTypes.oneOf(['default', 'success', 'destructive', 'warning']),
  hint: PropTypes.string,
}

function CurrencySummary({ code, summary, type, formatCurrency }) {
  const money = (value) => formatCurrency(value, code)

  if (type === 'income') {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <SummaryTile label="Total ingresos" value={`+ ${money(summary.income)}`} tone="success" />
        <SummaryTile label="Ya cobrado" value={money(summary.settledIncome)} />
        <SummaryTile label="Por cobrar" value={money(summary.pendingIncome)} tone="warning" />
      </div>
    )
  }

  if (type === 'expense') {
    return (
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <SummaryTile label="Total gastos" value={`− ${money(summary.expense)}`} tone="destructive" />
        <SummaryTile label="Ya pagado" value={money(summary.settledExpense)} />
        <SummaryTile label="Por pagar" value={money(summary.pendingExpense)} tone="warning" />
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <SummaryTile label="Ingresos" value={`+ ${money(summary.income)}`} tone="success" />
      <SummaryTile label="Gastos" value={`− ${money(summary.expense)}`} tone="destructive" />
      <SummaryTile
        label="Balance neto"
        value={money(summary.net)}
        tone={summary.net >= 0 ? 'success' : 'destructive'}
        hint={summary.pendingIncome > 0 || summary.pendingExpense > 0
          ? `Ya cobrado y pagado: ${money(summary.settledNet)}`
          : null}
      />
    </div>
  )
}

CurrencySummary.propTypes = {
  code: PropTypes.string.isRequired,
  summary: PropTypes.shape({
    income: PropTypes.number,
    settledIncome: PropTypes.number,
    pendingIncome: PropTypes.number,
    expense: PropTypes.number,
    settledExpense: PropTypes.number,
    pendingExpense: PropTypes.number,
    net: PropTypes.number,
    settledNet: PropTypes.number,
  }).isRequired,
  type: PropTypes.string.isRequired,
  formatCurrency: PropTypes.func.isRequired,
}

function CategoryBreakdown({ entries, type, code, formatCurrency }) {
  const barColor = type === 'income' ? 'bg-success' : 'bg-destructive'

  return (
    <ul className="space-y-2.5">
      {entries.map((entry) => (
        <li key={entry.category} className="min-w-0">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate">
              {entry.category}
              <span className="ml-1 text-xs text-muted-foreground">({entry.count})</span>
            </span>
            <span className="shrink-0 font-medium tabular-nums">
              {formatCurrency(entry.amount, code)}
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">{Math.round(entry.pct)}%</span>
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(entry.pct, 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

CategoryBreakdown.propTypes = {
  entries: PropTypes.arrayOf(PropTypes.shape({
    category: PropTypes.string.isRequired,
    count: PropTypes.number.isRequired,
    amount: PropTypes.number.isRequired,
    pct: PropTypes.number.isRequired,
  })).isRequired,
  type: PropTypes.string.isRequired,
  code: PropTypes.string.isRequired,
  formatCurrency: PropTypes.func.isRequired,
}

function TransactionRow({ transaction, formatCurrency, onView }) {
  const income = transaction.type === 'income'
  const outstanding = openAmount(transaction)
  const date = parseCalendarDate(transaction.date)

  return (
    <li>
      <button
        type="button"
        onClick={() => onView?.(transaction)}
        className="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className={`shrink-0 rounded-full p-2 ${income ? 'bg-success/10' : 'bg-destructive/10'}`}>
          {income
            ? <TrendingUp className="h-4 w-4 text-success" aria-hidden="true" />
            : <TrendingDown className="h-4 w-4 text-destructive" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium">{transaction.description || transaction.category || 'Sin descripción'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>{date ? format(date, 'd MMM yyyy', { locale: es }) : ''}</span>
            {transaction.category
              ? <Badge variant="outline" className="max-w-[10rem] truncate px-1.5 py-0 text-[11px] font-normal">{transaction.category}</Badge>
              : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className={`whitespace-nowrap text-sm font-semibold tabular-nums ${income ? 'text-success' : 'text-destructive'}`}>
            {income ? '+' : '−'} {formatCurrency(transaction.amount, transaction.currency)}
          </span>
          {outstanding > 0 && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3 text-warning" aria-hidden="true" />
              {transaction.status === 'partial'
                ? `Falta ${formatCurrency(outstanding, transaction.currency)}`
                : income ? 'Por cobrar' : 'Por pagar'}
            </span>
          )}
        </div>
        <ChevronRight className="hidden h-4 w-4 shrink-0 text-muted-foreground sm:block" aria-hidden="true" />
      </button>
    </li>
  )
}

TransactionRow.propTypes = {
  transaction: PropTypes.shape({
    type: PropTypes.string.isRequired,
    date: PropTypes.string,
    description: PropTypes.string,
    category: PropTypes.string,
    amount: PropTypes.number.isRequired,
    currency: PropTypes.string.isRequired,
    status: PropTypes.string,
    paid_amount: PropTypes.number,
  }).isRequired,
  formatCurrency: PropTypes.func.isRequired,
  onView: PropTypes.func,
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
  const [visibleCount, setVisibleCount] = useState(VISIBLE_PAGE_SIZE)
  const type = kind === 'net' ? netType : kind
  const queryType = kind === 'net' ? undefined : kind

  useEffect(() => {
    if (!open) return
    setNetType('all')
    setStatus('all')
    setVisibleCount(VISIBLE_PAGE_SIZE)
  }, [open, kind])

  useEffect(() => {
    setVisibleCount(VISIBLE_PAGE_SIZE)
  }, [status, netType])

  const query = useQuery({
    queryKey: ['finance-drilldown', { businessId: businessId || userId, kind: queryType || 'all', ...filters }],
    queryFn: () => listDrilldownTransactions({ userId, businessId, type: queryType, ...filters }),
    enabled: open && Boolean(userId || businessId),
    staleTime: 0,
  })
  const rows = query.data || EMPTY_ROWS
  const scopedRows = useMemo(() => filterDrilldownRows(rows, { type }), [rows, type])
  const summary = useMemo(() => summarizeByCurrency(scopedRows), [scopedRows])
  const categories = useMemo(
    () => (type === 'all' ? null : categoryBreakdown(scopedRows, type)),
    [scopedRows, type],
  )
  const visibleRows = useMemo(
    () => filterDrilldownRows(scopedRows, { status }),
    [scopedRows, status],
  )
  const currencies = Object.keys(summary).sort()
  const labels = statusLabels(type)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] w-[calc(100%-1rem)] max-w-2xl gap-5 overflow-y-auto rounded-lg p-4 sm:p-6">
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

        {query.isLoading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="col-span-2 h-16 sm:col-span-1" />
            </div>
            <Skeleton className="h-24" />
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : query.isError ? (
          <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            No se pudo cargar el detalle. Revisa la conexión e inténtalo de nuevo.
          </p>
        ) : scopedRows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            <Inbox className="h-6 w-6" aria-hidden="true" />
            No hay movimientos en este período con estos filtros.
          </div>
        ) : (
          <>
            <section className="space-y-3" aria-label="Resumen">
              {currencies.map((currency) => (
                <div key={currency} className="space-y-1.5">
                  {currencies.length > 1 && <div className="text-xs font-semibold text-muted-foreground">{currency}</div>}
                  <CurrencySummary
                    code={currency}
                    summary={summary[currency]}
                    type={type}
                    formatCurrency={formatCurrency}
                  />
                </div>
              ))}
            </section>

            {categories && Object.keys(categories).length > 0 && (
              <section className="space-y-3" aria-label="Por categoría">
                <h3 className="text-sm font-semibold">Por categoría</h3>
                {Object.keys(categories).sort().map((currency) => (
                  <div key={currency} className="space-y-2">
                    {currencies.length > 1 && <div className="text-xs font-semibold text-muted-foreground">{currency}</div>}
                    <CategoryBreakdown
                      entries={categories[currency]}
                      type={type}
                      code={currency}
                      formatCurrency={formatCurrency}
                    />
                  </div>
                ))}
              </section>
            )}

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

              {visibleRows.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                  Nada en «{status === 'pending' ? labels.pending : labels.settled}».
                </p>
              ) : (
                <>
                  <ul className="space-y-2">
                    {visibleRows.slice(0, visibleCount).map((transaction) => (
                      <TransactionRow
                        key={transaction.id}
                        transaction={transaction}
                        formatCurrency={formatCurrency}
                        onView={onView}
                      />
                    ))}
                  </ul>
                  <div className="flex flex-col items-center gap-2 pt-1 text-xs text-muted-foreground">
                    <span>Mostrando {Math.min(visibleCount, visibleRows.length)} de {visibleRows.length}</span>
                    {visibleCount < visibleRows.length && (
                      <Button variant="outline" size="sm" onClick={() => setVisibleCount((count) => count + VISIBLE_PAGE_SIZE)}>
                        Ver más
                      </Button>
                    )}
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

TotalDrilldownDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onOpenChange: PropTypes.func.isRequired,
  kind: PropTypes.oneOf(['income', 'expense', 'net']),
  filters: PropTypes.object,
  periodLabel: PropTypes.string,
  userId: PropTypes.string,
  businessId: PropTypes.string,
  formatCurrency: PropTypes.func.isRequired,
  onView: PropTypes.func,
}

export default TotalDrilldownDialog
