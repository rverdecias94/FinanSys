import { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { Camera, CheckCircle2, Loader2 } from 'lucide-react'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf']
const REPEAT_MS = 2000

function cameraError(err) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return 'La cámara solo funciona desde la dirección segura (https) de Gestia.'
  }
  if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') {
    return 'Permite el acceso a la cámara en el navegador para poder escanear.'
  }
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') {
    return 'No se encontró una cámara en este dispositivo.'
  }
  return 'No se pudo abrir la cámara.'
}

/**
 * Lector de códigos de barras con la cámara (gratis, sin app aparte).
 * Usa BarcodeDetector del navegador (Chrome/Android) y, si no existe, @zxing/browser.
 * `continuous`: sigue abierto tras cada lectura (Mostrador); si no, lee uno y se cierra.
 */
export function BarcodeScannerDialog({
  open, onClose, onDetect, continuous = false, title = 'Escanear código de barras',
}) {
  const videoRef = useRef(null)
  const onDetectRef = useRef(onDetect)
  const onCloseRef = useRef(onClose)
  const [error, setError] = useState('')
  const [starting, setStarting] = useState(true)
  const [last, setLast] = useState('')

  useEffect(() => { onDetectRef.current = onDetect; onCloseRef.current = onClose })

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    let stop = () => {}
    const seen = { code: '', at: 0 }

    const handle = (raw) => {
      const code = String(raw || '').trim()
      if (!code || cancelled) return
      const now = Date.now()
      if (code === seen.code && now - seen.at < REPEAT_MS) return
      seen.code = code
      seen.at = now
      navigator.vibrate?.(60)
      setLast(code)
      onDetectRef.current?.(code)
      if (!continuous) onCloseRef.current?.()
    }

    const start = async () => {
      setError('')
      setStarting(true)
      setLast('')
      try {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('insecure')

        if ('BarcodeDetector' in window) {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } }, audio: false,
          })
          if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
          const video = videoRef.current
          video.srcObject = stream
          await video.play()
          const supported = await window.BarcodeDetector.getSupportedFormats?.().catch(() => FORMATS)
          const formats = FORMATS.filter((f) => !supported || supported.includes(f))
          const detector = new window.BarcodeDetector({ formats })
          const timer = setInterval(async () => {
            if (video.readyState < 2) return
            try {
              const found = await detector.detect(video)
              if (found?.[0]?.rawValue) handle(found[0].rawValue)
            } catch { /* un fotograma fallido no detiene el lector */ }
          }, 250)
          stop = () => { clearInterval(timer); stream.getTracks().forEach((t) => t.stop()); video.srcObject = null }
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          if (cancelled) return
          const reader = new BrowserMultiFormatReader()
          const controls = await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: 'environment' } }, audio: false },
            videoRef.current,
            (result) => { if (result) handle(result.getText()) },
          )
          if (cancelled) { controls.stop(); return }
          stop = () => controls.stop()
        }
        if (!cancelled) setStarting(false)
      } catch (err) {
        if (!cancelled) { setError(cameraError(err)); setStarting(false) }
      }
    }

    start()
    return () => { cancelled = true; stop() }
  }, [open, continuous])

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Camera className="h-5 w-5" aria-hidden="true" />
            {title}
          </DialogTitle>
          <DialogDescription>
            Apunta la cámara al código de barras. Con buena luz y a unos 15 cm se lee solo.
          </DialogDescription>
        </DialogHeader>

        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} className="h-full w-full object-cover" playsInline muted />
          {!error && (
            <div className="pointer-events-none absolute inset-x-[10%] top-1/2 h-[38%] -translate-y-1/2 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          )}
          {starting && !error && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/40">
              <Loader2 className="h-7 w-7 animate-spin text-white" aria-hidden="true" />
            </div>
          )}
          {error && (
            <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white">
              {error}
            </div>
          )}
        </div>

        {continuous && last && (
          <p className="flex items-center gap-2 rounded-lg bg-success/10 px-3 py-2 text-sm font-medium text-success" aria-live="polite">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">Leído: {last}</span>
          </p>
        )}

        <Button type="button" variant="outline" className="h-11 w-full" onClick={onClose}>
          {continuous ? 'Listo' : 'Cancelar'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

BarcodeScannerDialog.propTypes = {
  open: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  onDetect: PropTypes.func.isRequired,
  continuous: PropTypes.bool,
  title: PropTypes.string,
}
