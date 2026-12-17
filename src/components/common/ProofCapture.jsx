import { useEffect, useRef, useState } from 'react'
import { Camera, Loader2, RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { compressImage } from '@/utils/imageCompress'

/**
 * Captura del comprobante de pago: abre la cámara del teléfono (o la galería en escritorio),
 * comprime en el navegador y avisa al padre con `{ blob, ext, type }` (o `null` si se quita).
 * La subida a Storage la hace el padre al confirmar, para no dejar archivos huérfanos.
 */
export default function ProofCapture({ onChange, disabled = false, label = 'Foto del comprobante', hint }) {
  const inputRef = useRef(null)
  const [preview, setPreview] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const pick = () => inputRef.current?.click()

  const handleFile = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = '' // permite volver a elegir la misma foto
    if (!file) return
    setError('')
    setBusy(true)
    try {
      const out = await compressImage(file)
      setPreview(URL.createObjectURL(out.blob))
      onChange?.({ blob: out.blob, ext: out.ext, type: out.type })
    } catch (e) {
      setError(e.message || 'No se pudo procesar la imagen')
      onChange?.(null)
    } finally {
      setBusy(false)
    }
  }

  const clear = () => {
    setPreview(null)
    setError('')
    onChange?.(null)
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFile}
        disabled={disabled || busy}
        data-testid="proof-input"
      />

      {preview ? (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-2">
          <img src={preview} alt="Comprobante" className="h-20 w-20 shrink-0 rounded-lg object-cover" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-foreground">Comprobante listo</p>
            <p className="text-xs text-muted-foreground">Se enviará junto con tu pedido.</p>
          </div>
          <div className="flex shrink-0 gap-1">
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={pick} disabled={disabled || busy} aria-label="Cambiar foto">
              <RefreshCw className="h-4 w-4" />
            </Button>
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={clear} disabled={disabled || busy} aria-label="Quitar foto">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" className="h-12 w-full gap-2" onClick={pick} disabled={disabled || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
          {busy ? 'Procesando…' : label}
        </Button>
      )}

      {hint && !error ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
    </div>
  )
}
