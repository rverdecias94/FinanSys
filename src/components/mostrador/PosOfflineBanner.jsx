import { CloudOff, WifiOff } from 'lucide-react'

/**
 * Aviso del Mostrador sin conexión / con ventas en cola. Mismo lenguaje visual que
 * PendingSyncRow (borde ámbar + icono + texto: no depende solo del color).
 * Honesto: sin red el stock mostrado es el de la última carga y no se valida.
 */
export default function PosOfflineBanner({ online, queued }) {
  if (online && queued <= 0) return null
  return (
    <div
      role="status"
      className="flex items-start gap-2 rounded-xl border border-warning/40 border-l-4 border-l-warning bg-warning/5 px-3 py-2.5 text-sm"
    >
      {online
        ? <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        : <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />}
      <div className="min-w-0 space-y-0.5">
        {!online && (
          <p>
            <span className="font-semibold text-warning">Sin conexión.</span>{' '}
            <span className="text-muted-foreground">
              Puedes seguir cobrando: las ventas se guardan y se confirman al reconectar. El stock
              mostrado es el de la última carga y no se valida hasta entonces.
            </span>
          </p>
        )}
        {queued > 0 && (
          <p className="text-muted-foreground">
            <span className="font-semibold text-warning">
              {queued === 1 ? '1 venta pendiente' : `${queued} ventas pendientes`} de sincronizar.
            </span>{' '}
            {online ? 'Sincronizando…' : 'Se subirán al volver la conexión.'}
          </p>
        )}
      </div>
    </div>
  )
}
