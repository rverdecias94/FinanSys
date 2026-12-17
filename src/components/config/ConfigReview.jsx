/* eslint-disable react/prop-types */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useBusiness } from '@/context/BusinessContext'
import { usePermissions } from '@/context/PermissionContext'
import { useConfigReview } from '@/hooks/useConfigReview'
import { mostradorNotice } from '@/utils/configReview'

// F6 — Avisos de configuración de cajas. Son ayuda: ámbar (no rojo), descartables y NUNCA bloquean un cobro.

const laterKey = (businessId) => `gestia:cfg-review-later:${businessId}`
const readLater = (businessId) => {
  try { return sessionStorage.getItem(laterKey(businessId)) === '1' } catch { return false }
}
const writeLater = (businessId) => {
  try { sessionStorage.setItem(laterKey(businessId), '1') } catch { /* sin storage: solo esta pantalla */ }
}

function IssueLines({ lines }) {
  return (
    <ul className="space-y-1 text-sm text-muted-foreground">
      {lines.map((l) => <li key={l} className="break-words">{l}</li>)}
    </ul>
  )
}

/**
 * Aviso del Mostrador al abrirlo: una sola tarjeta no bloqueante, agrupada por canal.
 * Titular: «Sí, es correcto» (se guarda por negocio) / «Elegir otra caja». Cajero: solo informativo.
 * «Más tarde» lo oculta hasta la próxima sesión del navegador.
 */
export function MostradorCajaNotice({ accounts }) {
  const { businessId } = useBusiness()
  const { issues, canConfirm, confirm, confirming } = useConfigReview({ fallbackAccounts: accounts })
  const [later, setLater] = useState(() => readLater(businessId))
  const issue = mostradorNotice(issues)
  if (!issue || later) return null

  const dismiss = () => { writeLater(businessId); setLater(true) }

  return (
    <div role="status" aria-label="Revisión de cajas del Mostrador"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:p-4">
      <div className="flex min-w-0 items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-sm font-semibold leading-tight">{canConfirm ? '¿Es correcta la caja del Mostrador?' : 'Caja del Mostrador'}</p>
          <ul className="space-y-1 text-sm text-foreground/80">
            {issue.lines.map((l) => <li key={l} className="break-words">{l}</li>)}
          </ul>
          {canConfirm && <p className="text-sm text-foreground/80">¿Es correcto?</p>}
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        {canConfirm && (
          <>
            <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={confirming}
              onClick={() => confirm(issue)}>
              <Check className="mr-2 h-4 w-4" aria-hidden="true" />Sí, es correcto
            </Button>
            <Button asChild type="button" variant="outline" className="min-h-11 w-full sm:w-auto">
              <Link to={issue.to}>{issue.actionLabel}</Link>
            </Button>
          </>
        )}
        <Button type="button" variant="ghost" className="min-h-11 w-full sm:w-auto" onClick={dismiss}>
          Más tarde
        </Button>
      </div>
    </div>
  )
}

/**
 * «Revisión de tu configuración» (Panel General). Solo titular / quien ve Configuración;
 * invisible si no hay nada que revisar.
 */
export function ConfigReviewCard() {
  const { isOwner } = useBusiness()
  const { hasPermission } = usePermissions()
  const allowed = Boolean(isOwner || hasPermission('config.view'))
  const { issues, canConfirm, confirm, confirming } = useConfigReview({ enabled: allowed })
  if (!allowed || issues.length === 0) return null

  return (
    <Card className="border-warning/40 bg-warning/5" aria-label="Revisión de tu configuración">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          Revisión de tu configuración
        </CardTitle>
        <CardDescription className="text-xs sm:text-sm">
          Solo es una ayuda: tus cobros siguen funcionando. Confirma lo que está bien o ajústalo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {issues.map((issue) => (
          <div key={issue.id} className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium leading-tight">{issue.title}</p>
              <IssueLines lines={issue.lines} />
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
              <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
                <Link to={issue.to}>{issue.actionLabel}</Link>
              </Button>
              {canConfirm && (
                <Button type="button" variant="ghost" className="min-h-11 w-full sm:w-auto" disabled={confirming}
                  onClick={() => confirm(issue)}>
                  Está bien así
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  )
}
