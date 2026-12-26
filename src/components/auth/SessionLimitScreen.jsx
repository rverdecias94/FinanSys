/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react'
import { MonitorSmartphone } from 'lucide-react'
import { AuthShell } from '@/components/auth/AuthShell'
import { Button } from '@/components/ui/button'
import { sessionLastSeen } from '@/utils/sessionTime'

const CANCEL = 'cancel'
const DISCARD = 'discard'

/**
 * Tope de dispositivos lleno: muestra los abiertos y deja cerrar uno para entrar aquí.
 * `sessions` puede traer más filas que `cap` (p. ej. si se bajó el cupo).
 * `unsynced`: al cancelar se perdería trabajo sin subir; pide confirmar con `onKeep` / `onDiscard`.
 */
export function SessionLimitScreen({
  cap,
  sessions,
  inactivityMinutes,
  onCloseAndEnter,
  onCancel,
  unsynced = false,
  onKeep,
  onDiscard,
  busy = false,
  error = null,
}) {
  const messageRef = useRef(null)
  const errorRef = useRef(null)
  const keepRef = useRef(null)
  const [pressed, setPressed] = useState(null)

  // Al aparecer, al cambiar la lista (el botón pulsado ya no existe), al fallar y al confirmar.
  useEffect(() => {
    const target = keepRef.current || errorRef.current || messageRef.current
    target?.focus()
  }, [sessions, error, unsynced])

  const press = (key, action) => () => {
    setPressed(key)
    action()
  }

  return (
    // El mensaje no va en `subtitle`: AuthShell lo oculta en pantallas bajas.
    <AuthShell title="Iniciar sesión" subtitle={null}>
      <div className="space-y-4">
        <p ref={messageRef} tabIndex={-1} className="text-sm leading-relaxed text-foreground outline-none">
          {cap === 1 ? (
            'Esta cuenta ya está abierta en otro dispositivo. Ciérralo para entrar aquí.'
          ) : (
            <>
              Esta cuenta ya usa sus <strong className="font-semibold">{cap} dispositivos</strong>. Cierra uno para
              entrar aquí.
            </>
          )}
        </p>

        {error && (
          <div
            ref={errorRef}
            role="alert"
            tabIndex={-1}
            className="rounded-lg border border-destructive/20 bg-destructive/10 p-2.5 text-sm font-medium text-destructive outline-none"
          >
            {error}
          </div>
        )}

        <ul className="space-y-3">
          {sessions.map(({ id, device_label, last_seen_at }) => {
            const device = device_label || 'Dispositivo'
            const lastSeen = sessionLastSeen(last_seen_at)
            return (
              <li key={id} className="space-y-3 rounded-lg border border-border bg-card p-3 text-card-foreground">
                <div className="flex items-center gap-3">
                  <MonitorSmartphone className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium" title={device}>
                      {device}
                    </p>
                    <p className="text-xs text-muted-foreground">{lastSeen}</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11 w-full border-foreground/25 font-semibold"
                  aria-label={`Cerrar esta y entrar: ${[device, lastSeen].filter(Boolean).join(', ')}`}
                  disabled={busy}
                  loading={busy && pressed === id}
                  onClick={press(id, () => onCloseAndEnter(id))}
                >
                  Cerrar esta y entrar
                </Button>
              </li>
            )
          })}
        </ul>

        <p className="text-xs leading-relaxed text-muted-foreground">
          {cap === 1
            ? `Si quedó colgada, se libera sola a los ${inactivityMinutes} min.`
            : `Si las otras están colgadas, se liberan solas a los ${inactivityMinutes} min.`}
        </p>

        {unsynced ? (
          <div className="space-y-3 rounded-lg border border-warning/30 bg-warning/10 p-3">
            <p role="alert" className="text-sm leading-relaxed text-foreground">
              En este dispositivo quedan ventas o cambios sin subir. Si sales ahora, se perderán.
            </p>
            <Button ref={keepRef} type="button" className="h-11 w-full" disabled={busy} onClick={onKeep}>
              Volver
            </Button>
            <Button
              type="button"
              variant="destructive"
              className="h-11 w-full"
              disabled={busy}
              loading={busy && pressed === DISCARD}
              onClick={press(DISCARD, onDiscard)}
            >
              Salir y perderlos
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full"
            disabled={busy}
            loading={busy && pressed === CANCEL}
            onClick={press(CANCEL, onCancel)}
          >
            Cancelar
          </Button>
        )}
      </div>
    </AuthShell>
  )
}
