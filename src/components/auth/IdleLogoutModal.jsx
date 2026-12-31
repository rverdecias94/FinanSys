/* eslint-disable react/prop-types */
import { useEffect, useRef } from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogOverlay, DialogPortal } from '@/components/ui/dialog'
import { WARNING_SECONDS } from '@/hooks/useIdleLogout'

const RADIUS = 34
const CIRCUMFERENCE = 2 * Math.PI * RADIUS
/** El toque que despierta la app hace salir el aviso y su «clic» cae sobre él: no cuenta para salir. */
const ARM_MS = 500

const keep = (event) => event.preventDefault()

const message = (seconds) => (
  <>
    Llevas un rato sin actividad. Por tu seguridad cerraremos la sesión en{' '}
    <strong className="font-semibold tabular-nums text-foreground">{seconds} s</strong>.
  </>
)

function CountdownRing({ secondsLeft }) {
  return (
    <div className="relative mx-auto h-20 w-20" aria-hidden="true">
      <svg viewBox="0 0 80 80" className="h-full w-full -rotate-90">
        <circle cx="40" cy="40" r={RADIUS} fill="none" strokeWidth="6" className="stroke-muted" />
        <circle
          cx="40"
          cy="40"
          r={RADIUS}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - secondsLeft / WARNING_SECONDS)}
          className="stroke-warning transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none"
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-2xl font-bold tabular-nums">
        {secondsLeft}
      </span>
    </div>
  )
}

/**
 * Aviso de cierre por inactividad: hoja inferior en móvil, centrado en escritorio. Solo se sale de él
 * con sus botones. `unsynced`: salir ahora perdería trabajo y hay que confirmarlo.
 */
export function IdleLogoutModal({ open, secondsLeft, unsynced = false, busy = false, onStay, onLeave }) {
  const stayRef = useRef(null)
  const openedAt = useRef(0)

  useEffect(() => {
    if (open) openedAt.current = Date.now()
  }, [open, unsynced])

  const armed = (action) => () => {
    if (Date.now() - openedAt.current >= ARM_MS) action()
  }

  // Al pasar a la confirmación el botón con foco desaparece.
  useEffect(() => {
    if (open) stayRef.current?.focus()
  }, [open, unsynced])

  return (
    <Dialog open={open}>
      <DialogPortal>
        <DialogOverlay className="z-[100]" />
        <DialogPrimitive.Content
          role="alertdialog"
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            stayRef.current?.focus()
          }}
          onEscapeKeyDown={keep}
          onPointerDownOutside={keep}
          onInteractOutside={keep}
          className="fixed inset-x-0 bottom-0 z-[100] max-h-[90dvh] space-y-4 overflow-y-auto rounded-t-2xl border border-border bg-background p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center shadow-2xl data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-8 motion-reduce:animate-none sm:inset-0 sm:m-auto sm:h-fit sm:w-[calc(100vw-2rem)] sm:max-w-sm sm:rounded-2xl sm:p-6"
        >
          <DialogPrimitive.Title className="text-xl font-semibold tracking-tight">¿Sigues ahí?</DialogPrimitive.Title>

          {!unsynced && <CountdownRing secondsLeft={secondsLeft} />}

          {/* El lector de pantalla oye una vez el texto fijo; el visible cambia cada segundo. */}
          <DialogPrimitive.Description className="sr-only">{message(WARNING_SECONDS)}</DialogPrimitive.Description>

          {unsynced ? (
            <p role="alert" className="rounded-lg border border-warning/30 bg-warning/10 p-3 text-sm leading-relaxed">
              En este dispositivo quedan ventas o cambios sin subir. Si sales ahora, se perderán.
            </p>
          ) : (
            <p data-testid="idle-message" aria-hidden="true" className="text-sm leading-relaxed text-muted-foreground">
              {message(secondsLeft)}
            </p>
          )}

          <div className="space-y-2">
            <Button ref={stayRef} type="button" className="h-11 w-full" disabled={busy} onClick={onStay}>
              {unsynced ? 'Volver' : 'Seguir en Gestia'}
            </Button>
            <Button
              type="button"
              variant={unsynced ? 'destructive' : 'ghost'}
              className="h-11 w-full"
              disabled={busy}
              loading={busy}
              onClick={armed(() => onLeave(unsynced ? { force: true } : undefined))}
            >
              {unsynced ? 'Salir y perderlos' : 'Cerrar sesión ahora'}
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}
