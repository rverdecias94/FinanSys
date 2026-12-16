import { useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, Check, Receipt } from 'lucide-react'

/**
 * Panel de producto para Login/Signup. Datos FICTICIOS y estáticos
 * (no consulta Supabase). Un solo momento de movimiento al cargar: las cifras
 * suben, las barras crecen y las tarjetas flotantes aparecen. Con
 * prefers-reduced-motion se ve el estado final.
 */
const INCOME = 48500
const EXPENSE = 21300
const BALANCE = INCOME - EXPENSE
const DAYS = [
  { d: 'L', i: 52, e: 30 },
  { d: 'M', i: 64, e: 38 },
  { d: 'X', i: 40, e: 46 },
  { d: 'J', i: 78, e: 34 },
  { d: 'V', i: 92, e: 50 },
  { d: 'S', i: 100, e: 42 },
  { d: 'D', i: 70, e: 28 },
]
const MOVES = [
  { label: 'Venta de mostrador', when: 'Hoy, 10:42', amount: 3200, income: true },
  { label: 'Compra de mercancía', when: 'Hoy, 09:15', amount: 1450, income: false },
]

const fmt = (n) => new Intl.NumberFormat('es-ES', { useGrouping: 'always' }).format(Math.round(n))

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function useCountUp(target, duration = 1100) {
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

const CARD =
  'rounded-2xl bg-card text-card-foreground shadow-[0_24px_50px_-24px_hsl(0_0%_0%/0.55)]'

export function AuthShowcase() {
  const balance = useCountUp(BALANCE)
  const income = useCountUp(INCOME)
  const expense = useCountUp(EXPENSE)

  return (
    <aside
      aria-hidden="true"
      className="gestia-auth-showcase relative flex min-h-0 w-full flex-col overflow-hidden rounded-[1.5rem] bg-primary px-8 py-8 text-primary-foreground xl:px-12 xl:py-10"
    >
      <div className="gestia-auth-showcase__dots pointer-events-none absolute inset-0" />

      <div className="relative max-w-md">
        <p className="text-balance text-[1.7rem] font-semibold leading-[1.15] tracking-tight xl:text-4xl">
          Sabe cuánto tienes en caja, cada día.
        </p>
        <p className="mt-3 max-w-sm text-sm leading-relaxed text-primary-foreground/75">
          Ventas, compras y cobros en un solo lugar, para decidir con números claros.
        </p>
      </div>

      <div className="relative mx-auto mt-6 flex min-h-0 w-full max-w-[26rem] flex-1 items-center">
        <div className="relative w-full">
          {/* Tarjeta principal */}
          <div className={`${CARD} gestia-auth-pop p-5`} style={{ animationDelay: '0ms' }}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium text-muted-foreground">Caja del día</p>
              <p className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                Ejemplo
              </p>
            </div>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight xl:text-4xl">
              {fmt(balance)}
              <span className="ml-1.5 text-base font-medium text-muted-foreground">CUP</span>
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-success/10 px-3 py-2">
                <p className="flex items-center gap-1 text-xs font-medium text-success">
                  <ArrowUpRight className="h-3.5 w-3.5" /> Ingresos
                </p>
                <p className="mt-0.5 text-base font-semibold tabular-nums text-success">
                  +{fmt(income)}
                </p>
              </div>
              <div className="rounded-xl bg-destructive/10 px-3 py-2">
                <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                  <ArrowDownRight className="h-3.5 w-3.5" /> Gastos
                </p>
                <p className="mt-0.5 text-base font-semibold tabular-nums text-destructive">
                  −{fmt(expense)}
                </p>
              </div>
            </div>

            <div className="gestia-auth-showcase__chart mt-4 flex h-20 items-end gap-2.5">
              {DAYS.map((x, idx) => (
                <div key={x.d} className="flex h-full flex-1 flex-col items-center gap-1">
                  <div className="flex w-full flex-1 items-end justify-center gap-1">
                    <span
                      className="gestia-auth-bar w-full max-w-[0.65rem] rounded-t bg-success"
                      style={{ height: `${x.i}%`, animationDelay: `${idx * 60}ms` }}
                    />
                    <span
                      className="gestia-auth-bar w-full max-w-[0.65rem] rounded-t bg-destructive"
                      style={{ height: `${x.e}%`, animationDelay: `${idx * 60 + 30}ms` }}
                    />
                  </div>
                  <span className="text-[11px] text-muted-foreground">{x.d}</span>
                </div>
              ))}
            </div>

            <ul className="gestia-auth-showcase__moves mt-4 divide-y divide-border border-t border-border">
              {MOVES.map((m) => (
                <li key={m.label} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{m.label}</span>
                    <span className="block text-[11px] text-muted-foreground">{m.when}</span>
                  </span>
                  <span
                    className={`shrink-0 font-semibold tabular-nums ${m.income ? 'text-success' : 'text-destructive'}`}
                  >
                    {m.income ? '+' : '−'}
                    {fmt(m.amount)}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {/* Tarjeta flotante: cobro recibido (borde derecho) */}
          <div
            className={`${CARD} gestia-auth-pop gestia-auth-showcase__float absolute -right-4 top-6 flex items-center gap-3 px-4 py-3 xl:-right-8`}
            style={{ animationDelay: '500ms' }}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
              <Check className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Cobro recibido</span>
              <span className="block text-xs font-semibold tabular-nums text-success">+5 800</span>
            </span>
          </div>

          {/* Tarjeta flotante: comprobante (borde izquierdo) */}
          <div
            className={`${CARD} gestia-auth-pop gestia-auth-showcase__float absolute -bottom-9 -left-4 flex items-center gap-3 px-4 py-3 xl:-left-8`}
            style={{ animationDelay: '700ms' }}
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Receipt className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Comprobante listo</span>
              <span className="block text-xs text-muted-foreground">Venta 0042</span>
            </span>
          </div>
        </div>
      </div>
    </aside>
  )
}
