/* eslint-disable react/prop-types */
import { useMemo } from 'react'
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  LabelList,
  ResponsiveContainer,
} from 'recharts'

/**
 * Gráfica "Por categoría" del panel: barras horizontales ordenadas de mayor a
 * menor por valor. Reemplaza al donut, que con muchas categorías no se leía y
 * cuyo tooltip se salía de la tarjeta.
 *
 * - Color por tipo (ingresos verdes / gastos rojos-naranjas) vía `fill` que ya
 *   trae cada item, para respetar la semántica y el modo claro/oscuro.
 * - Accesibilidad daltonismo: el tipo se indica además con un signo +/− (verde
 *   ingreso / rojo gasto) en la etiqueta del eje Y y en el valor de cada barra.
 * - Sin recortes: los nombres largos se truncan con "…" (completos en el
 *   tooltip) y el tooltip queda dentro de la tarjeta.
 * - Móvil: altura adecuada por barra y scroll vertical si hay muchas, sin
 *   desbordar en horizontal.
 *
 * @param {{name:string,type:'income'|'expense',value:number,fill:string}[]} data
 */
export function CategoryDistributionBars({ data = [], currency, formatCurrency, isMobile = false, chartAnim = {} }) {
  // Orden mayor→menor por valor. `uid` evita colisiones en el eje de categorías
  // cuando una misma categoría aparece como ingreso y como gasto (mismo `name`).
  const chartData = useMemo(
    () =>
      [...data]
        .sort((a, b) => b.value - a.value)
        .map((d, i) => ({ ...d, uid: `${d.type}-${i}` })),
    [data],
  )

  const rowH = isMobile ? 34 : 28
  const chartHeight = Math.max(chartData.length * rowH + 16, 140)

  const fmt = (value) => (typeof formatCurrency === 'function' ? formatCurrency(value, currency) : String(value))

  // Etiqueta del eje Y: nombre truncado (completo en el tooltip) con signo +/−
  // coloreado para distinguir el tipo sin depender solo del color.
  const renderTick = ({ x, y, index }) => {
    const entry = chartData[index]
    if (!entry) return null
    const isIncome = entry.type === 'income'
    const maxChars = isMobile ? 12 : 18
    const label = entry.name && entry.name.length > maxChars ? `${entry.name.slice(0, maxChars - 1)}…` : entry.name
    return (
      <text x={x} y={y} dy={4} textAnchor="end" fontSize={isMobile ? 11 : 12} fill="hsl(var(--muted-foreground))">
        <tspan fill={isIncome ? 'hsl(var(--success))' : 'hsl(var(--destructive))'} fontWeight={700}>
          {isIncome ? '+' : '−'}{' '}
        </tspan>
        {label}
      </text>
    )
  }

  // Valor al final de la barra, con signo y color por tipo.
  const renderValue = ({ x, y, width, height, index }) => {
    const entry = chartData[index]
    if (!entry || x == null || width == null) return null
    const isIncome = entry.type === 'income'
    return (
      <text
        x={x + width + 6}
        y={y + height / 2}
        dy={4}
        textAnchor="start"
        fontSize={isMobile ? 10 : 11}
        fontWeight={600}
        fill={isIncome ? 'hsl(var(--success))' : 'hsl(var(--destructive))'}
      >
        {isIncome ? '+' : '−'}
        {fmt(entry.value)}
      </text>
    )
  }

  return (
    <div className="w-full overflow-x-hidden overflow-y-auto" style={{ maxHeight: isMobile ? 360 : 440 }}>
      <ResponsiveContainer width="100%" height={chartHeight}>
        <BarChart
          layout="vertical"
          data={chartData}
          margin={{ top: 4, right: isMobile ? 92 : 108, bottom: 4, left: 4 }}
          barCategoryGap={isMobile ? '26%' : '22%'}
        >
          <CartesianGrid horizontal={false} strokeDasharray="3 3" className="stroke-muted" />
          {/* Headroom: ninguna barra llega al borde, así la etiqueta de valor cabe sin recortarse. */}
          <XAxis type="number" hide domain={[0, (dataMax) => (dataMax > 0 ? dataMax * 1.12 : 1)]} />
          <YAxis
            type="category"
            dataKey="uid"
            width={isMobile ? 104 : 158}
            interval={0}
            tickLine={false}
            axisLine={false}
            tick={renderTick}
          />
          <Tooltip
            cursor={{ fill: 'hsl(var(--muted))', fillOpacity: 0.3 }}
            contentStyle={{
              borderRadius: '5px',
              backgroundColor: 'hsl(var(--card))',
              color: 'hsl(var(--card-foreground))',
              border: '1px solid hsl(var(--border))',
              boxShadow: '0 8px 30px rgba(0,0,0,0.18)',
            }}
            itemStyle={{ color: 'hsl(var(--card-foreground))' }}
            labelStyle={{ color: 'hsl(var(--card-foreground))', fontWeight: 600 }}
            labelFormatter={(_label, payload) => payload?.[0]?.payload?.name || ''}
            formatter={(value, _name, item) => [fmt(value), item?.payload?.type === 'income' ? 'Ingreso' : 'Gasto']}
          />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={isMobile ? 22 : 26} {...chartAnim}>
            {chartData.map((entry) => (
              <Cell key={entry.uid} fill={entry.fill} />
            ))}
            <LabelList dataKey="value" content={renderValue} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
