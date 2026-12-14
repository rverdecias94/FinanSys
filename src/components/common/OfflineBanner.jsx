import { useEffect, useRef, useState } from 'react'
import { WifiOff, Wifi, RefreshCw } from 'lucide-react'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { usePendingMutationsCount } from '@/hooks/usePendingMutationsCount'
import { useOfflineCacheMeta } from '@/hooks/useOfflineCacheMeta'
import { formatCacheAgeLabel } from '@/offline/cacheMeta'
import { notify } from '@/services/notifications'
import { cn } from '@/lib/utils'

export const SYNC_TOAST_ID = 'gestia-sync-outbox'

const TONES = {
  warning: 'border-warning/50 lg:border-warning/30 lg:bg-warning/10 lg:coarse:border-warning/50',
  success: 'border-success/50 lg:border-success/30 lg:bg-success/10 lg:coarse:border-success/50',
  primary: 'border-primary/40 lg:border-primary/20 lg:bg-primary/5 lg:coarse:border-primary/40',
}

/**
 * Contenedor del aviso de conexión.
 * - Teléfono y tablet (táctil): píldora FLOTANTE (position: fixed) justo encima de la barra
 *   inferior. No ocupa espacio en el flujo, así que al perder/recuperar la red NADA se mueve.
 * - Escritorio (puntero fino): franja de ancho completo arriba, como siempre.
 */
function BannerShell({ tone, className, children }) {
  return (
    <div
      className={cn(
        'pointer-events-none fixed inset-x-0 bottom-[calc(var(--bottom-nav-clearance)-1.25rem)] z-30 flex justify-center px-4',
        'lg:pointer-events-auto lg:static lg:z-auto lg:block lg:px-0',
        'lg:coarse:pointer-events-none lg:coarse:fixed lg:coarse:bottom-4 lg:coarse:z-30 lg:coarse:flex lg:coarse:justify-center lg:coarse:px-4',
      )}
    >
      <div
        role="status"
        aria-live="polite"
        className={cn(
          'pointer-events-auto flex max-w-md items-center justify-center gap-2 rounded-2xl border bg-card px-3.5 py-2 text-center text-xs text-foreground shadow-lg',
          'motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2 motion-safe:duration-200',
          'lg:w-full lg:max-w-none lg:rounded-none lg:border-x-0 lg:border-t-0 lg:bg-transparent lg:py-1.5 lg:text-sm lg:shadow-none',
          'lg:coarse:w-auto lg:coarse:max-w-md lg:coarse:rounded-2xl lg:coarse:border lg:coarse:bg-card lg:coarse:py-2 lg:coarse:text-xs lg:coarse:shadow-lg',
          TONES[tone],
          className,
        )}
      >
        {children}
      </div>
    </div>
  )
}

/**
 * Banner global de conexión (Capa B/C):
 * - Offline (ámbar): sin red + pendientes / copia local honesta
 * - Reconexión (verde): flash ~3.5s "Vuelves a tener conexión"
 * - Sync (primario): cola en curso
 * Toast loading mientras sync; success al vaciar la cola (mismo id → reemplaza).
 */
export function OfflineBanner() {
  const online = useOnlineStatus()
  const pending = usePendingMutationsCount()
  const cacheMeta = useOfflineCacheMeta()
  const [reconnectedFlash, setReconnectedFlash] = useState(false)
  const wasOnlineRef = useRef(online)
  const syncToastActiveRef = useRef(false)

  // Flash verde al pasar de offline → online
  useEffect(() => {
    const wasOnline = wasOnlineRef.current
    wasOnlineRef.current = online
    if (wasOnline || !online) return undefined

    setReconnectedFlash(true)
    const t = window.setTimeout(() => setReconnectedFlash(false), 3500)
    return () => window.clearTimeout(t)
  }, [online])

  // Toast de sincronización (persiste mientras haya cola online)
  useEffect(() => {
    if (online && pending > 0) {
      if (!syncToastActiveRef.current) {
        syncToastActiveRef.current = true
        notify.loading(
          pending === 1
            ? 'Sincronizando 1 operación…'
            : `Sincronizando ${pending} operaciones…`,
          { id: SYNC_TOAST_ID },
        )
      } else {
        notify.loading(
          pending === 1
            ? 'Sincronizando 1 operación…'
            : `Sincronizando ${pending} operaciones…`,
          { id: SYNC_TOAST_ID },
        )
      }
      return undefined
    }

    if (online && pending === 0 && syncToastActiveRef.current) {
      syncToastActiveRef.current = false
      // Importante: NO reutilizar el id del toast.loading (duration: Infinity).
      // Sonner puede heredar Infinity y el success nunca se cierra.
      notify.dismiss(SYNC_TOAST_ID)
      notify.success('Datos sincronizados correctamente', { duration: 3200 })
      return undefined
    }

    if (!online && syncToastActiveRef.current) {
      syncToastActiveRef.current = false
      notify.dismiss(SYNC_TOAST_ID)
    }
    return undefined
  }, [online, pending])

  if (!online) {
    const age = formatCacheAgeLabel(cacheMeta.updatedAt)
    let message
    if (pending > 0) {
      message = `Sin conexión · ${pending} pendiente${pending === 1 ? '' : 's'} de sincronizar`
    } else if (cacheMeta.hasData) {
      message = age
        ? `Sin conexión · mostrando datos guardados (${age})`
        : 'Sin conexión · mostrando datos guardados'
    } else {
      message = 'Sin conexión · aún no hay copia local de tus datos en este dispositivo'
    }
    return (
      <BannerShell tone="warning">
        <WifiOff className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span>{message}</span>
      </BannerShell>
    )
  }

  if (reconnectedFlash) {
    return (
      <BannerShell tone="success">
        <Wifi className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        <span>
          {pending > 0
            ? 'Vuelves a tener conexión · sincronizando lo pendiente…'
            : 'Vuelves a tener conexión'}
        </span>
      </BannerShell>
    )
  }

  if (pending > 0) {
    return (
      <BannerShell tone="primary">
        <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
        <span>
          Sincronizando {pending} operaci{pending === 1 ? 'ón' : 'ones'}…
        </span>
      </BannerShell>
    )
  }

  return null
}
