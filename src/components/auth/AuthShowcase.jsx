import { useEffect, useState } from 'react'

/**
 * Lienzo de marca para Login/Signup: el cierre del día escrito como un libro
 * de caja, a sangre y sin tarjetas. Datos FICTICIOS y estáticos (no consulta
 * Supabase). Un solo momento de movimiento al cargar: la cifra sube, la barra
 * se reparte y los renglones entran. Con prefers-reduced-motion se ve el
 * estado final.
 */
const INCOME = 48500
const EXPENSE = 21300
const BALANCE = INCOME - EXPENSE
const INCOME_PCT = Math.round((INCOME / (INCOME + EXPENSE)) * 100)

const ENTRIES = [
  { label: 'Cobro a cliente', when: '10:42', amount: 5800, income: true },
  { label: 'Venta de mostrador', when: '09:58', amount: 3200, income: true },
  { label: 'Compra de mercancía', when: '09:15', amount: 1450, income: false },
  { label: 'Pago de nómina', when: '08:30', amount: 2100, income: false },
]

const PAD = 'px-10 xl:px-16'

const fmt = (n) =>
  new Intl.NumberFormat('es-ES', { useGrouping: 'always' }).format(Math.round(n))

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

function useCountUp(target, duration = 1200) {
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

  return (
    <aside
      aria-hidden="true"
      className="gestia-auth-canvas relative hidden min-h-0 flex-1 flex-col overflow-hidden py-12 xl:py-16 lg:flex"
    >
      <header className={PAD}>
        <h2 className="gestia-auth-canvas__title max-w-[16ch] text-balance font-semibold leading-[1.08] tracking-tight">
          Cierra el día sabiendo cuánto hay en caja.
        </h2>
      </header>

      <div className={`gestia-auth-canvas__figure mt-auto ${PAD}`}>
        <div className="flex items-baseline justify-between gap-4 text-sm font-medium opacity-70">
          <span>Caja de hoy</span>
          <span>Ejemplo</span>
        </div>
        <p className="gestia-auth-canvas__amount mt-1 font-semibold tabular-nums leading-none tracking-tight">
          {fmt(balance)}
          <span className="ml-2 align-baseline text-[0.3em] font-medium opacity-70">CUP</span>
        </p>

        <div className="mt-7 flex h-2 w-full overflow-hidden rounded-full bg-white/15">
          <span
            className="gestia-auth-fill block h-full bg-success"
            style={{ width: `${INCOME_PCT}%` }}
          />
          <span
            className="gestia-auth-fill block h-full bg-destructive"
            style={{ width: `${100 - INCOME_PCT}%`, animationDelay: '120ms' }}
          />
        </div>
        <div className="mt-2.5 flex w-full items-baseline justify-between text-sm">
          <span className="font-semibold tabular-nums text-success">
            +{fmt(INCOME)} <span className="font-normal opacity-70">ingresos</span>
          </span>
          <span className="font-semibold tabular-nums text-destructive">
            −{fmt(EXPENSE)} <span className="font-normal opacity-70">gastos</span>
          </span>
        </div>
      </div>

      <ul className="gestia-auth-canvas__ledger mt-10 border-t border-white/15">
        {ENTRIES.map((e, idx) => (
          <li
            key={e.label}
            className={`gestia-auth-row flex items-baseline gap-4 border-b border-white/15 py-3 last:border-b-0 ${PAD}`}
            style={{ animationDelay: `${500 + idx * 90}ms` }}
          >
            <span className="w-12 shrink-0 text-sm tabular-nums opacity-60">{e.when}</span>
            <span className="min-w-0 flex-1 truncate text-[0.9375rem]">{e.label}</span>
            <span
              className={`shrink-0 text-[0.9375rem] font-semibold tabular-nums ${e.income ? 'text-success' : 'text-destructive'}`}
            >
              {e.income ? '+' : '−'}
              {fmt(e.amount)}
            </span>
          </li>
        ))}
      </ul>
    </aside>
  )
}
