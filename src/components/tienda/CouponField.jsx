/* eslint-disable react/prop-types */
import { useState } from 'react'
import { Loader2, Tag, X } from 'lucide-react'
import { normalizeCouponCode } from '@/utils/storeOffers'

/**
 * Cupón del carrito. `code` = cupón puesto (se aplique o no); `quote` = respuesta del servidor.
 * El descuento lo calcula el servidor: aquí solo se escribe el código y se muestra el resultado.
 */
export default function CouponField({ code, quote, checking, failed, onApply, onRemove, onRetry }) {
  const [draft, setDraft] = useState('')
  const draftCode = normalizeCouponCode(draft)
  const apply = () => { if (draftCode.length >= 4) { onApply(draftCode); setDraft('') } }

  if (code) {
    const applied = !checking && !failed && quote?.coupon
    const problem = failed ? 'No se pudo comprobar el cupón. Revisa tu conexión.' : quote?.coupon_error
    return (
      <div className="space-y-1.5 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
        <div className="tienda-accent-soft flex min-h-11 items-center gap-2 rounded-xl px-3 py-1.5">
          {checking
            ? <Loader2 className="tienda-muted h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            : <Tag className="h-4 w-4 shrink-0" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />}
          <p className="tienda-ink min-w-0 flex-1 truncate text-sm">
            Cupón <strong>{code}</strong>
            <span className="tienda-muted" role="status">
              {checking ? ' · comprobando…' : applied ? ' · aplicado' : ' · no aplicado'}
            </span>
          </p>
          {failed && !checking && (
            <button type="button" className="tienda-accent h-9 shrink-0 px-2 text-xs font-semibold" onClick={onRetry}>
              Reintentar
            </button>
          )}
          <button
            type="button" onClick={onRemove} aria-label="Quitar cupón"
            className="tienda-muted flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {!checking && problem && <p className="text-sm font-medium text-red-600" role="alert">{problem}</p>}
      </div>
    )
  }

  return (
    <div className="space-y-1.5 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
      <label htmlFor="cart-coupon" className="tienda-ink text-sm font-medium">
        ¿Tienes un cupón? <span className="tienda-muted font-normal">(opcional)</span>
      </label>
      <div className="flex gap-2">
        <input
          id="cart-coupon"
          className="tienda-ink h-11 min-w-0 flex-1 rounded-xl border bg-white px-3.5 text-[15px] uppercase outline-none placeholder:normal-case placeholder:text-stone-400"
          style={{ borderColor: 'var(--store-border)' }}
          placeholder="Escribe el código"
          autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={30}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          // Enter aplica el cupón; no envía el pedido.
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply() } }}
        />
        <button
          type="button" onClick={apply} disabled={draftCode.length < 4}
          className="tienda-btn-outline h-11 shrink-0 px-4 text-sm font-semibold disabled:opacity-50"
        >
          Aplicar
        </button>
      </div>
    </div>
  )
}
