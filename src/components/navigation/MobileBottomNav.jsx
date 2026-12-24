import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight, MoreHorizontal, ShieldCheck, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { usePermissions } from '@/context/PermissionContext'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { useSession } from '@/hooks/useSession'
import { isSystemAdmin } from '@/services/permissions'
import { ADMIN_NAV_ITEM, mobileCategoryTabs, pathMatches, NAV_GROUPS, visibleGroupItems } from '@/navigation/navConfig'
import { MobileCategorySheet } from '@/components/navigation/MobileCategorySheet'
import { cn } from '@/lib/utils'

/** Inicio + Dinero + Almacén + Tienda + Cuenta: caben todas, así que «Más» casi nunca aparece. */
const MAX_PRIMARY = 5

/** Superadmin sin pestaña «Cuenta» visible: acceso directo a «Negocios y pagos» (con Cuenta, va dentro de su hoja). */
const ADMIN_TAB = {
  id: 'admin',
  to: '/admin/planes',
  label: 'Negocios y pagos',
  description: 'Administración del sistema: negocios, planes y pagos',
  icon: ShieldCheck,
  end: false,
  match: (p) => p.startsWith('/admin'),
}

export function isMobilePrimaryRoute(pathname) {
  return mobileCategoryTabs().some((tab) =>
    tab.match ? tab.match(pathname) : pathMatches(pathname, tab.to, tab.end),
  )
}

function filterTabItems(items, ctx) {
  return visibleGroupItems({ items }, {
    isOwner: ctx.owner,
    hasPermission: ctx.hasPermission,
    permissionsLoading: ctx.permissionsLoading,
    isElite: ctx.isElite,
    isNegocio: ctx.isNegocio,
  })
}

function MoreSheet({ open, onOpenChange, tabs, navCtx, onTabClick }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className={cn(
          '!fixed !inset-x-0 !bottom-0 !top-auto !left-0 !right-0 z-50',
          '!mx-auto w-full !max-w-lg !translate-x-0 !translate-y-0',
          'gap-0 !rounded-t-2xl rounded-b-none border-x-0 border-b-0 p-0 shadow-2xl',
          'data-[state=open]:!slide-in-from-bottom-full data-[state=closed]:!slide-out-to-bottom-full',
          'data-[state=open]:!slide-in-from-left-0 data-[state=closed]:!slide-out-to-left-0',
          'data-[state=open]:!slide-in-from-top-0 data-[state=closed]:!slide-out-to-top-0',
          'data-[state=open]:!zoom-in-100 data-[state=closed]:!zoom-out-100',
          'max-h-[min(78vh,640px)] !overflow-hidden',
          'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]',
        )}
      >
        <div className="flex flex-col" role="navigation" aria-label="Más opciones">
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden="true">
            <span className="h-1 w-10 rounded-full bg-muted-foreground/35" />
          </div>

          <DialogHeader className="space-y-0 px-4 pb-3 pt-1 text-left">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <DialogTitle className="text-base font-semibold leading-tight">Más</DialogTitle>
                <DialogDescription className="sr-only">Más secciones de la aplicación</DialogDescription>
              </div>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border/80 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                aria-label="Cerrar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </DialogHeader>

          <ul className="max-h-[min(52vh,420px)] space-y-1 overflow-y-auto px-3 pb-3">
            {tabs.map((tab) => {
              const Icon = tab.icon
              const siblings = filterTabItems(tab.siblings || [], navCtx)
              const hasSiblings = siblings.length > 1
              const group = NAV_GROUPS.find((g) => g.id === tab.id)
              const description = group?.mobileDescription || tab.description || null
              const rowClass = cn(
                'flex min-h-[3.25rem] w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left',
                'transition-colors hover:bg-muted/70 active:bg-muted',
              )
              const inner = (
                <>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                    {Icon && <Icon className="h-[1.125rem] w-[1.125rem]" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold leading-tight text-foreground">
                      {tab.label}
                    </span>
                    {description && (
                      <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                        {description}
                      </span>
                    )}
                  </span>
                  {/* La flecha solo avisa de un sub-menú; si navega directo no lleva. */}
                  {hasSiblings && (
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                  )}
                </>
              )
              return (
                <li key={tab.id || tab.to}>
                  {hasSiblings ? (
                    <button type="button" onClick={() => onTabClick(tab)} className={rowClass}>
                      {inner}
                    </button>
                  ) : (
                    <Link to={tab.to} onClick={() => onOpenChange(false)} className={rowClass}>
                      {inner}
                    </Link>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Bottom nav móvil: las 5 categorías principales + botón "Más" solo si sobran categorías.
 * Cerrar sesión vive en el header móvil (SidebarLayout), no aquí.
 */
export function MobileBottomNav() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { hasPermission, isOwner, loading: permissionsLoading } = usePermissions()
  const { isOwner: businessOwner } = useBusiness()
  const owner = isOwner || businessOwner
  const { subscription } = useSubscription()
  const { session } = useSession()
  const adminQuery = useQuery({
    queryKey: ['isSystemAdmin'],
    queryFn: isSystemAdmin,
    enabled: !!session,
    staleTime: 5 * 60 * 1000,
  })
  const [sheetGroupId, setSheetGroupId] = useState(null)
  const [moreSheetOpen, setMoreSheetOpen] = useState(false)
  const isElite = subscription?.plan_id === 'ultra'
  const isNegocio = subscription?.plan_id === 'premium'
  const navCtx = useMemo(
    () => ({ owner, hasPermission, permissionsLoading, isElite, isNegocio }),
    [owner, hasPermission, permissionsLoading, isElite, isNegocio],
  )

  const isAdmin = adminQuery.data === true
  const tabs = useMemo(() => {
    // El superadmin entra a «Negocios y pagos» desde la hoja de «Cuenta» (2 toques).
    const base = mobileCategoryTabs().map((tab) => (
      tab.id === 'cuenta' && isAdmin
        ? {
          ...tab,
          siblings: [...tab.siblings, ADMIN_NAV_ITEM],
          match: (p) => tab.match(p) || ADMIN_TAB.match(p),
        }
        : tab
    )).flatMap((tab) => {
      if (!tab.siblings) return filterTabItems([tab], navCtx).length > 0 ? [tab] : []
      const siblings = filterTabItems(tab.siblings, navCtx)
      if (siblings.length === 0) return []
      const to = siblings.some((item) => item.to === tab.to) ? tab.to : siblings[0].to
      return [{ ...tab, to }]
    })
    return isAdmin && !base.some((t) => t.id === 'cuenta') ? [...base, ADMIN_TAB] : base
  }, [navCtx, isAdmin])

  const displayTabs = tabs.slice(0, MAX_PRIMARY)
  const moreTabs = tabs.slice(MAX_PRIMARY)
  // «Más» solo aparece cuando hay categorías excedentes que mostrar.
  const hasMore = moreTabs.length > 0

  const moreActive = useMemo(
    () => moreTabs.some(
      (tab) => (tab.match ? tab.match(pathname) : pathMatches(pathname, tab.to, tab.end)),
    ),
    [moreTabs, pathname],
  )

  const sheetGroup = useMemo(
    () => NAV_GROUPS.find((g) => g.id === sheetGroupId) || null,
    [sheetGroupId],
  )
  const sheetItems = useMemo(
    () => filterTabItems(tabs.find((t) => t.id === sheetGroupId)?.siblings, navCtx),
    [tabs, sheetGroupId, navCtx],
  )

  const activeIndex = useMemo(() => {
    if (moreActive) return displayTabs.length // "Más" slot index
    const idx = displayTabs.findIndex(
      (tab) => (tab.match ? tab.match(pathname) : pathMatches(pathname, tab.to, tab.end)),
    )
    return Math.max(0, idx)
  }, [pathname, displayTabs, moreActive])

  const slotCount = displayTabs.length + (hasMore ? 1 : 0)
  const safePad = 'max(0.75rem, env(safe-area-inset-bottom, 0px))'

  const handleMoreTabClick = (tab) => {
    const siblings = filterTabItems(tab.siblings || [], navCtx)
    setMoreSheetOpen(false)
    if (siblings.length > 1) {
      // Let the close animation play before opening the sub-sheet
      setTimeout(() => setSheetGroupId(tab.id), 180)
    } else {
      navigate(tab.to)
    }
  }

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-40 lg:hidden">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 bg-background"
          style={{ height: `calc(${safePad} + 0.5rem)` }}
        />
        <div className="relative flex justify-center px-4" style={{ paddingBottom: safePad }}>
          <nav
            className="gestia-mobile-nav pointer-events-auto relative w-full max-w-md"
            aria-label="Navegación principal"
          >
            <div
              className={cn(
                'relative overflow-hidden rounded-full',
                'border-2 border-primary/25 bg-card/95',
                'shadow-[0_10px_32px_-8px_rgba(0,0,0,0.22)]',
                'backdrop-blur-xl backdrop-saturate-150',
                'dark:border-primary/35 dark:bg-card/95',
                'dark:shadow-[0_10px_32px_-8px_rgba(0,0,0,0.65)]',
              )}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
              />

              <span
                aria-hidden="true"
                className="gestia-mobile-nav__indicator pointer-events-none absolute bottom-2 top-2 rounded-full bg-primary/18 dark:bg-primary/28"
                style={{
                  left: 6,
                  width: `calc((100% - 12px) / ${slotCount})`,
                  transform: `translateX(calc(${activeIndex} * 100%))`,
                }}
              />

              <ul
                className="relative grid h-[3.75rem] px-1.5"
                style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
              >
                {displayTabs.map((tab) => {
                  const Icon = tab.icon
                  const active = tab.match ? tab.match(pathname) : pathMatches(pathname, tab.to, tab.end)
                  const siblings = filterTabItems(tab.siblings, navCtx)
                  const opensSheet = siblings.length > 1

                  return (
                    <li key={tab.id || tab.to} className="min-w-0 px-0.5">
                      {opensSheet ? (
                        <button
                          type="button"
                          aria-label={tab.label}
                          title={tab.label}
                          aria-haspopup="dialog"
                          aria-expanded={sheetGroupId === tab.id}
                          onClick={() => setSheetGroupId(tab.id)}
                          className={cn(
                            'gestia-mobile-nav__item flex h-[3.75rem] w-full flex-col items-center justify-center gap-0.5',
                            'transition-[color,transform] duration-150 ease-out active:scale-95',
                            active ? 'text-primary' : 'text-muted-foreground/80',
                          )}
                        >
                          <span
                            className={cn(
                              'flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200',
                              active && 'bg-primary text-primary-foreground shadow-sm shadow-primary/30',
                            )}
                          >
                            <Icon
                              className="h-[1.15rem] w-[1.15rem]"
                              strokeWidth={active ? 2.4 : 1.65}
                              aria-hidden="true"
                            />
                          </span>
                          <span
                            className={cn(
                              'max-w-full truncate text-[11px] font-semibold leading-none',
                              active ? 'text-primary' : 'text-muted-foreground/70',
                            )}
                          >
                            {tab.label}
                          </span>
                        </button>
                      ) : (
                        <NavLink
                          to={siblings[0]?.to || tab.to}
                          end={tab.end}
                          aria-label={tab.label}
                          title={tab.label}
                          className={cn(
                            'gestia-mobile-nav__item flex h-[3.75rem] w-full flex-col items-center justify-center gap-0.5',
                            'transition-[color,transform] duration-150 ease-out active:scale-95',
                            active ? 'text-primary' : 'text-muted-foreground/80',
                          )}
                        >
                          <span
                            className={cn(
                              'flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200',
                              active && 'bg-primary text-primary-foreground shadow-sm shadow-primary/30',
                            )}
                          >
                            <Icon
                              className="h-[1.15rem] w-[1.15rem]"
                              strokeWidth={active ? 2.4 : 1.65}
                              aria-hidden="true"
                            />
                          </span>
                          <span
                            className={cn(
                              'max-w-full truncate text-[11px] font-semibold leading-none',
                              active ? 'text-primary' : 'text-muted-foreground/70',
                            )}
                          >
                            {tab.label}
                          </span>
                        </NavLink>
                      )}
                    </li>
                  )
                })}

                {hasMore && (
                  <li className="min-w-0 px-0.5">
                    <button
                      type="button"
                      aria-label="Más opciones"
                      aria-haspopup="dialog"
                      aria-expanded={moreSheetOpen}
                      onClick={() => setMoreSheetOpen(true)}
                      className={cn(
                        'gestia-mobile-nav__item flex h-[3.75rem] w-full flex-col items-center justify-center gap-0.5',
                        'transition-[color,transform] duration-150 ease-out active:scale-95',
                        moreActive ? 'text-primary' : 'text-muted-foreground/80',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-200',
                          moreActive && 'bg-primary text-primary-foreground shadow-sm shadow-primary/30',
                        )}
                      >
                        <MoreHorizontal
                          className="h-[1.15rem] w-[1.15rem]"
                          strokeWidth={moreActive ? 2.4 : 1.65}
                          aria-hidden="true"
                        />
                      </span>
                      <span
                        className={cn(
                          'max-w-full truncate text-[11px] font-semibold leading-none',
                          moreActive ? 'text-primary' : 'text-muted-foreground/70',
                        )}
                      >
                        Más
                      </span>
                    </button>
                  </li>
                )}
              </ul>
            </div>
          </nav>
        </div>
      </div>

      {/* Sub-category sheet (existing pattern) */}
      <MobileCategorySheet
        open={Boolean(sheetGroup) && sheetItems.length > 1}
        onOpenChange={(next) => {
          if (!next) setSheetGroupId(null)
        }}
        title={sheetGroup?.mobileLabel || sheetGroup?.label}
        description={sheetGroup?.mobileDescription}
        icon={sheetGroup?.mobileIcon}
        items={sheetItems}
      />

      {/* "Más" sheet — overflow categories */}
      {hasMore && (
        <MoreSheet
          open={moreSheetOpen}
          onOpenChange={setMoreSheetOpen}
          tabs={moreTabs}
          navCtx={navCtx}
          onTabClick={handleMoreTabClick}
        />
      )}
    </>
  )
}
