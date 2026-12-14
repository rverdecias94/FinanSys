/* eslint-disable react/prop-types */
import { cn } from '@/lib/utils'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ExportButton } from '@/components/common/ExportButton'
import { STATS_PERIODS, periodLabel } from '@/utils/statsCommon'
import { formatCatalogPrice } from '@/utils/publicCatalog'

/** Selector de periodo: 7 / 30 / 90 días (píldoras de 40 px, 44 en táctil). */
export function PeriodPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Periodo" className="flex items-center gap-1.5">
      {STATS_PERIODS.map((d) => {
        const active = d === value
        return (
          <button
            key={d}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(d)}
            className={cn(
              'inline-flex h-10 shrink-0 items-center rounded-full border px-3 text-sm sm:px-3.5 transition-colors coarse:h-11',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              active
                ? 'border-primary bg-primary/10 font-semibold text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            {periodLabel(d)}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Barra superior igual en Sitio Web y Mostrador: descripción a la izquierda y, a la derecha,
 * periodo (7/30/90 días) + descarga en Excel. En móvil se apila.
 */
export function StatsToolbar({ description, period, onPeriod, onExport, exportDisabled }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-muted-foreground">{description}</p>
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={onPeriod} />
        <ExportButton
          format="excel"
          label="Excel"
          onClick={onExport}
          disabled={exportDisabled}
          className="h-10 rounded-full px-3.5 coarse:h-11"
          aria-label={`Descargar estadísticas (${periodLabel(period).toLowerCase()}) en Excel`}
        />
      </div>
    </div>
  )
}

/** Tarjeta de cifra clave. `value` puede ser texto o varias líneas (una por moneda). */
export function KpiCard({ label, value, hint, icon: Icon }) {
  return (
    <Card className="min-w-0">
      <CardContent className="space-y-1 p-3.5 sm:p-4">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className="truncate">{label}</span>
        </div>
        <div className="min-w-0 text-xl font-bold leading-tight tabular-nums sm:text-2xl">{value}</div>
        {hint && <p className="text-xs leading-snug text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  )
}

/** Una línea por moneda: «1 234,00 USD». Sin datos → «—». */
export function CurrencyLines({ entries, pick = 'value' }) {
  if (!entries?.length) return <span className="text-muted-foreground">—</span>
  return (
    <div className="space-y-0.5">
      {entries.map((e) => (
        <div key={e.currency} className="truncate text-base font-bold sm:text-lg">
          {formatCatalogPrice(e[pick], e.currency)}
        </div>
      ))}
    </div>
  )
}

/**
 * Cambio de ventas frente al periodo anterior, una línea por moneda.
 * Subida en verde con «+», bajada en rojo con «−» (el signo acompaña al color).
 */
export function TrendLines({ entries }) {
  if (!entries?.length) return <span className="text-muted-foreground">—</span>
  return (
    <div className="space-y-0.5">
      {entries.map((e) => {
        let text = 'Nuevo'
        let tone = 'text-muted-foreground'
        if (e.pct != null) {
          const rounded = Math.round(e.pct * 100)
          if (rounded > 0) { text = `+${rounded} %`; tone = 'text-success' }
          else if (rounded < 0) { text = `−${Math.abs(rounded)} %`; tone = 'text-destructive' }
          else { text = '0 %' }
        }
        return (
          <div key={e.currency} className="flex items-baseline gap-2 text-base font-bold sm:text-lg">
            <span className="text-xs font-medium text-muted-foreground">{e.currency}</span>
            <span className={cn('truncate', tone)}>{text}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Tarjeta con título para agrupar una gráfica o lista. */
export function StatsCard({ title, subtitle, children, className }) {
  return (
    <Card className={cn('min-w-0', className)}>
      <CardHeader className="space-y-0.5 p-4 pb-2">
        <CardTitle className="text-sm font-semibold">{title}</CardTitle>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </CardHeader>
      <CardContent className="p-4 pt-2">{children}</CardContent>
    </Card>
  )
}

/** Lista de barras horizontales (nombre · barra · valor). Sin recortes: el nombre se trunca. */
export function BarList({ rows, empty = 'Sin datos en este periodo.' }) {
  if (!rows?.length) return <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate" title={r.label}>{r.label}</span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{r.display ?? r.value}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(4, (r.value / max) * 100)}%` }} />
          </div>
          {r.sub && <p className="truncate text-xs text-muted-foreground">{r.sub}</p>}
        </li>
      ))}
    </ul>
  )
}

/**
 * Columnas (por día o por hora). `data` = [{ key, value }]. `labelOf(key)` da el texto del tooltip;
 * `axis` = [{ at: índice, text }] son las marcas bajo el eje. Accesible vía aria-label resumen.
 */
export function Columns({ data, labelOf, axis, unit = 'pedidos', unitOne = 'pedido', summary }) {
  const max = Math.max(...data.map((d) => d.value), 1)
  const total = data.reduce((s, d) => s + d.value, 0)
  if (total === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Sin datos en este periodo.</p>
  return (
    <div>
      <div role="img" aria-label={summary} className="flex h-28 items-end gap-px">
        {data.map((d) => (
          <div
            key={d.key}
            title={`${labelOf(d.key)}: ${d.value} ${d.value === 1 ? unitOne : unit}`}
            className="flex h-full min-w-0 flex-1 items-end"
          >
            <div
              className={cn('w-full rounded-t-sm', d.value > 0 ? 'bg-primary' : 'bg-muted')}
              style={{ height: d.value > 0 ? `${Math.max(6, (d.value / max) * 100)}%` : '2px' }}
            />
          </div>
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[11px] text-muted-foreground" aria-hidden="true">
        {axis.map((a) => (
          <span
            key={a.at}
            className="absolute -translate-x-1/2 whitespace-nowrap first:translate-x-0 last:-translate-x-full"
            style={{ left: `${((a.at + 0.5) / data.length) * 100}%` }}
          >
            {a.text}
          </span>
        ))}
      </div>
    </div>
  )
}
