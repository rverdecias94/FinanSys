import { useEffect, useState } from 'react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'

/**
 * Muestra del producto para Login/Signup. Datos FICTICIOS y estáticos
 * (no consulta Supabase). Un solo momento de movimiento al cargar: las cifras
 * suben y las barras crecen. Con prefers-reduced-motion se ve el estado final.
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
  { label: 'Venta de mostrador', amount: 3200, income: true },
  { label: 'Compra de mercancía', amount: 1450, income: false },
  { label: 'Cobro a cliente', amount: 5800, income: true },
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

export function AuthShowcase() {
  const balance = useCountUp(BALANCE)
  const income = useCountUp(INCOME)
  const expense = useCountUp(EXPENSE)

  return (
    <aside
      aria-hidden="true"
      className="gestia-auth-showcase relative hidden min-h-0 flex-1 items-center justify-center overflow-hidden border-l border-border bg-primary/[0.06] px-8 py-8 lg:flex xl:px-14"
    >
      <div className="gestia-auth-showcase__dots pointer-events-none absolute inset-0" />

      <div className="relative w-full max-w-md">
        <p className="mb-6 max-w-sm text-balance text-2xl font-semibold leading-tight tracking-tight text-foreground xl:text-[1.75rem]">
          Sabe cuánto tienes en caja, cada día.
        </p>

        <div className="rounded-2xl border border-border bg-card p-5 shadow-[0_20px_50px_-30px_hsl(var(--foreground)/0.35)]">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-medium text-muted-foreground">Caja del día</p>
            <p className="text-xs text-muted-foreground">Ejemplo</p>
          </div>
          <p className="mt-1 text-4xl font-semibold tabular-nums tracking-tight text-foreground">
            {fmt(balance)}
            <span className="ml-1.5 text-base font-medium text-muted-foreground">CUP</span>
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-success/10 px-3 py-2.5">
              <p className="flex items-center gap-1 text-xs font-medium text-success">
                <ArrowUpRight className="h-3.5 w-3.5" /> Ingresos
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-success">
                +{fmt(income)}
              </p>
            </div>
            <div className="rounded-xl bg-destructive/10 px-3 py-2.5">
              <p className="flex items-center gap-1 text-xs font-medium text-destructive">
                <ArrowDownRight className="h-3.5 w-3.5" /> Gastos
              </p>
              <p className="mt-0.5 text-lg font-semibold tabular-nums text-destructive">
                −{fmt(expense)}
              </p>
            </div>
          </div>

          <div className="mt-5 flex h-24 items-end gap-2.5">
            {DAYS.map((x, idx) => (
              <div key={x.d} className="flex h-full flex-1 flex-col items-center gap-1.5">
                <div className="flex w-full flex-1 items-end justify-center gap-1">
                  <span
                    className="gestia-auth-bar w-full max-w-[0.7rem] rounded-t bg-success"
                    style={{ height: `${x.i}%`, animationDelay: `${idx * 60}ms` }}
                  />
                  <span
                    className="gestia-auth-bar w-full max-w-[0.7rem] rounded-t bg-destructive"
                    style={{ height: `${x.e}%`, animationDelay: `${idx * 60 + 30}ms` }}
                  />
                </div>
                <span className="text-[11px] text-muted-foreground">{x.d}</span>
              </div>
            ))}
          </div>
        </div>

        <ul className="relative z-10 -mt-3 ml-8 space-y-0 divide-y divide-border rounded-2xl border border-border bg-card px-4 shadow-[0_16px_40px_-30px_hsl(var(--foreground)/0.35)]">
          {MOVES.map((m) => (
            <li key={m.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="truncate text-foreground">{m.label}</span>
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
    </aside>
  )
}
