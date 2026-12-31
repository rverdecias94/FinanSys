import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Boxes,
  PackageX,
  Receipt,
  ShoppingBag,
  TriangleAlert,
} from 'lucide-react'

/**
 * Lienzo de marca para Login/Signup: un tablero de control de ejemplo, a
 * sangre y sin marco. Datos FICTICIOS y estáticos (no consulta Supabase).
 * Un solo momento de movimiento al cargar: las cifras suben, el arco y la línea
 * se dibujan, las barras crecen y los paneles entran escalonados. Con
 * prefers-reduced-motion se ve el estado final.
 */
const INCOME = 48500
const EXPENSE = 21300
const BALANCE = INCOME - EXPENSE
const INCOME_ARC = Math.round((INCOME / (INCOME + EXPENSE)) * 100) - 1
const EXPENSE_ARC = 100 - INCOME_ARC - 3

const BARS = [38, 55, 44, 70, 62, 86, 74, 96, 68, 82]
const WEEK = '4,40 46,33 88,37 130,24 172,29 214,14 256,19 296,6'
const SALES = [
  { label: 'Cobro a cliente', amount: 5800, income: true, Icon: Banknote },
  { label: 'Venta mostrador', amount: 3200, income: true, Icon: ShoppingBag },
  { label: 'Compra insumos', amount: 1450, income: false, Icon: Receipt },
]
const STOCK = [
  { label: 'Alertas de stock', n: 26, Icon: TriangleAlert, tone: 'text-warning' },
  { label: 'Productos agotados', n: 3, Icon: PackageX, tone: 'text-destructive' },
  { label: 'Categorías', n: 12, Icon: Boxes, tone: 'opacity-70' },
]
const ROLES = ['Administrador', 'Cajero', 'Almacén']

const fmt = (n) =>
  new Intl.NumberFormat('es-ES', { useGrouping: 'always' }).format(Math.round(n))

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function useCountUp(target, duration = 1300) {
  const [value, setValue] = useState(() => (prefersReducedMotion() ? target : 0))
  useEffect(() => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      setValue(target)
      return undefined
    }
    let raf
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      setValue(target * (1 - Math.pow(1 - t, 3)))
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return value
}

function Panel({ title, className = '', delay = 0, children }) {
  return (
    <div
      className={`gestia-auth-panel gestia-auth-row rounded-xl border border-white/15 bg-[hsl(130_32%_22%)] p-4 shadow-[0_1px_2px_hsl(130_40%_8%/0.4)] ${className}`}
      style={{ animationDelay: `${delay}ms` }}
    >
      <p className="mb-3 text-[0.8125rem] font-semibold">{title}</p>
      {children}
    </div>
  )
}

Panel.propTypes = {
  title: PropTypes.string.isRequired,
  className: PropTypes.string,
  delay: PropTypes.number,
  children: PropTypes.node,
}

/**
 * Reduce el contenido para que QUEPA en la altura disponible (mínimo 55 %).
 * Así la portada se ve igual con cualquier ventana, tema o escala de pantalla:
 * en vez de ocultar paneles, se encogen todos juntos.
 */
function useFitScale() {
  const canvasRef = useRef(null)
  const contentRef = useRef(null)
  const [scale, setScale] = useState(1)

  useEffect(() => {
    const canvas = canvasRef.current
    const content = contentRef.current
    if (!canvas || !content || typeof ResizeObserver === 'undefined') return undefined
    const fit = () => {
      const cs = getComputedStyle(canvas)
      const avail = canvas.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      const natural = content.offsetHeight // el transform no altera offsetHeight
      if (!avail || !natural) return
      setScale(Math.max(0.55, Math.min(1, avail / natural)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(canvas)
    ro.observe(content)
    return () => ro.disconnect()
  }, [])

  return { canvasRef, contentRef, scale }
}

export function AuthShowcase() {
  const { canvasRef, contentRef, scale } = useFitScale()
  const balance = useCountUp(BALANCE)
  const income = useCountUp(INCOME)
  const expense = useCountUp(EXPENSE)

  return (
    <aside
      ref={canvasRef}
      aria-hidden="true"
      className="gestia-auth-canvas relative hidden min-h-0 min-w-0 flex-1 flex-col items-center justify-center overflow-hidden px-8 py-10 lg:flex xl:px-12"
    >
      <div className="gestia-auth-canvas__grid pointer-events-none absolute inset-0" />
      <svg
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 w-full"
        viewBox="0 0 400 200"
        preserveAspectRatio="none"
        fill="none"
      >
        <path
          d="M0 190 C80 180 120 150 190 140 S320 90 400 20"
          stroke="hsl(var(--success) / 0.35)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      <div
        ref={contentRef}
        className="relative w-full min-w-0 max-w-[44rem]"
        style={{ transform: `scale(${scale})`, transformOrigin: 'center' }}
      >
        <header className="text-center">
          <h2 className="gestia-auth-canvas__title mx-auto max-w-[24ch] text-balance font-semibold leading-[1.12] tracking-tight">
            Control total de tu flujo de caja, inventario y finanzas en tiempo real
          </h2>
        </header>

        <div className="gestia-auth-canvas__bento mt-9 grid grid-cols-5 gap-3">
          <Panel title="Caja del día" className="col-span-5 xl:col-span-3 xl:row-span-2" delay={0}>
            <div className="relative mx-auto w-full max-w-[17rem]">
              <svg viewBox="0 0 200 112" className="block w-full" fill="none">
                <path
                  d="M20 100 A80 80 0 0 1 180 100"
                  pathLength="100"
                  stroke="hsl(0 0% 100% / 0.12)"
                  strokeWidth="13"
                  strokeLinecap="round"
                />
                <path
                  d="M20 100 A80 80 0 0 1 180 100"
                  pathLength="100"
                  stroke="hsl(var(--success))"
                  strokeWidth="13"
                  strokeLinecap="round"
                  className="gestia-auth-arc"
                  style={{ '--dash': `${INCOME_ARC} 101` }}
                />
                <path
                  d="M20 100 A80 80 0 0 1 180 100"
                  pathLength="100"
                  stroke="hsl(var(--destructive))"
                  strokeWidth="13"
                  strokeLinecap="round"
                  strokeDashoffset={-(INCOME_ARC + 3)}
                  className="gestia-auth-arc"
                  style={{ '--dash': `${EXPENSE_ARC} 101`, animationDelay: '500ms' }}
                />
              </svg>
              <div className="absolute inset-x-0 bottom-0 text-center">
                <p className="text-[1.6rem] font-semibold tabular-nums leading-none tracking-tight">
                  {fmt(balance)}
                  <span className="ml-1 text-xs font-medium opacity-70">CUP</span>
                </p>
                <p className="mt-1 text-xs font-medium text-success">+18,4 % hoy</p>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="flex items-center gap-1 text-xs opacity-70">
                  <ArrowUpRight className="h-3.5 w-3.5 text-success" /> Ingresos
                </p>
                <p className="font-semibold tabular-nums text-success">+{fmt(income)}</p>
              </div>
              <div className="text-right">
                <p className="flex items-center justify-end gap-1 text-xs opacity-70">
                  Gastos <ArrowDownRight className="h-3.5 w-3.5 text-destructive" />
                </p>
                <p className="font-semibold tabular-nums text-destructive">−{fmt(expense)}</p>
              </div>
            </div>

            <div className="mt-3 flex h-14 items-end gap-1.5">
              {BARS.map((h, i) => (
                <span
                  key={i}
                  className="gestia-auth-bar flex-1 rounded-t-sm bg-success/80"
                  style={{ height: `${h}%`, animationDelay: `${300 + i * 50}ms` }}
                />
              ))}
            </div>
          </Panel>

          <Panel title="Inventario y almacén" className="col-span-2 hidden xl:block" delay={120}>
            <ul className="space-y-2.5">
              {STOCK.map(({ label, n, Icon, tone }) => (
                <li key={label} className="flex items-center gap-2.5 text-sm">
                  <Icon className={`h-4 w-4 shrink-0 ${tone}`} />
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <span className="font-semibold tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Ventas de mostrador y tienda" className="col-span-2 hidden xl:block" delay={240}>
            <ul className="space-y-2.5">
              {SALES.map(({ label, amount, income: isIncome, Icon }) => (
                <li key={label} className="flex items-center gap-2.5 text-sm">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10">
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{label}</span>
                  <span
                    className={`font-semibold tabular-nums ${isIncome ? 'text-success' : 'text-destructive'}`}
                  >
                    {isIncome ? '+' : '−'}
                    {fmt(amount)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Roles y equipo" className="gestia-auth-canvas__row3 col-span-2 hidden xl:block" delay={360}>
            <div className="flex flex-wrap gap-2">
              {ROLES.map((r) => (
                <span key={r} className="rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-xs">
                  {r}
                </span>
              ))}
            </div>
          </Panel>

          <Panel title="Flujo de caja semanal" className="gestia-auth-canvas__row3 col-span-3 hidden xl:block" delay={480}>
            <svg viewBox="0 0 300 48" preserveAspectRatio="none" className="h-12 w-full" fill="none">
              <polyline
                points={WEEK}
                pathLength="100"
                stroke="hsl(var(--success))"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="gestia-auth-line"
              />
            </svg>
          </Panel>
        </div>
      </div>
    </aside>
  )
}
