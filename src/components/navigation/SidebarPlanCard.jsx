/* eslint-disable react/prop-types */
import { Link } from 'react-router-dom'
import { ArrowUpRight, Coins, Crown, Sparkles } from 'lucide-react'
import { planDisplayName } from '@/lib/plans'
import { cn } from '@/lib/utils'

const PLAN_ICON = { ultra: Sparkles, premium: Crown }

/**
 * Plan + rol en una sola fila del pie del sidebar. Sin botones grandes:
 * el titular entra a «Mi plan» desde toda la fila y, si puede subir de plan,
 * ve una pastilla discreta «Mejorar».
 */
export function SidebarPlanCard({ planId, isOwner, roleName }) {
  const plan = planDisplayName(planId)
  const role = isOwner ? 'Propietario' : (roleName || 'Miembro')
  const Icon = PLAN_ICON[planId] || Coins
  const canUpgrade = isOwner && planId !== 'ultra'
  const upgradeTarget = planId === 'premium' ? 'Élite' : 'un plan de pago'

  const body = (
    <>
      <span
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          planId === 'ultra' ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary',
        )}
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className="block truncate text-[13px] font-semibold text-foreground">{plan}</span>
        <span className="block truncate text-[11px] text-muted-foreground">{role}</span>
      </span>
      {canUpgrade && (
        <span
          className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-primary/30 px-2 py-0.5 text-[11px] font-semibold text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground"
          aria-hidden="true"
        >
          Mejorar
          <ArrowUpRight className="h-3 w-3" />
        </span>
      )}
    </>
  )

  if (!isOwner) {
    return <div className="flex items-center gap-2.5 px-1 py-1">{body}</div>
  }
  return (
    <Link
      to="/cuenta/plan"
      aria-label={canUpgrade ? `${plan}. Mejorar a ${upgradeTarget}` : `${plan}. Ver mi plan`}
      className="group flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </Link>
  )
}
