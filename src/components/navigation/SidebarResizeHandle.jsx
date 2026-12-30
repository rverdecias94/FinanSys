/* eslint-disable react/prop-types */
import {
  SIDEBAR_PCT_DEFAULT,
  SIDEBAR_PCT_MAX,
  SIDEBAR_PCT_MIN,
  clampSidebarPct,
  pctFromPointer,
} from '@/utils/sidebarWidth'

/**
 * Barra de arrastre en el borde derecho del sidebar (solo escritorio, expandido).
 * Ratón/táctil: arrastrar. Teclado: ← → (1 %), Mayús (5 %), Inicio/Fin. Doble clic: restablece.
 */
export function SidebarResizeHandle({ pct, onChange, onDragChange }) {
  const onPointerDown = (e) => {
    if (e.button !== undefined && e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    onDragChange(true)
  }
  const onPointerMove = (e) => {
    if (!e.currentTarget.hasPointerCapture?.(e.pointerId)) return
    onChange(pctFromPointer(e.clientX, window.innerWidth))
  }
  const endDrag = (e) => {
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    onDragChange(false)
  }
  const onKeyDown = (e) => {
    const step = e.shiftKey ? 5 : 1
    if (e.key === 'ArrowRight') onChange(clampSidebarPct(pct + step))
    else if (e.key === 'ArrowLeft') onChange(clampSidebarPct(pct - step))
    else if (e.key === 'Home') onChange(SIDEBAR_PCT_MIN)
    else if (e.key === 'End') onChange(SIDEBAR_PCT_MAX)
    else return
    e.preventDefault()
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Ancho del menú lateral"
      aria-valuemin={SIDEBAR_PCT_MIN}
      aria-valuemax={SIDEBAR_PCT_MAX}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={`${Math.round(pct)} % del ancho de la ventana`}
      tabIndex={0}
      title="Arrastra para cambiar el ancho (doble clic para restablecer)"
      className="group absolute inset-y-0 -right-1 z-20 hidden w-2 cursor-col-resize touch-none select-none lg:block"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={() => onChange(SIDEBAR_PCT_DEFAULT)}
      onKeyDown={onKeyDown}
    >
      <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-transparent transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary group-active:bg-primary" />
    </div>
  )
}
