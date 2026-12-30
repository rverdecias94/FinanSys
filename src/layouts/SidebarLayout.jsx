/* eslint-disable react/prop-types */
import { useEffect, useState, Suspense, useRef } from 'react'
import { Outlet, NavLink, Link, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import {
  LogOut, Shield, ShieldCheck, PanelLeftClose, PanelLeftOpen, ChevronDown,
  Sparkles,
  Crown,
} from 'lucide-react'
import { RouteOutletSkeleton } from '@/components/common/pageSkeletons'
import { signOutLocal } from '@/offline/closeSession'
import { useSessionGuard } from '@/hooks/useSessionGuard'
import { useIdleLogout } from '@/hooks/useIdleLogout'
import { IdleLogoutModal } from '@/components/auth/IdleLogoutModal'
import { getSecuritySettings } from '@/services/sessions'
import { AuthShell } from '@/components/auth/AuthShell'
import { SessionLimitScreen } from '@/components/auth/SessionLimitScreen'
import { useSubscription } from '@/context/SubscriptionContext'
import PermissionGuard from '@/components/SubscriptionGuard' // Actually PermissionGuard
import { isSystemAdmin } from '@/services/permissions'
import { OfflineBanner } from '@/components/common/OfflineBanner'
import { PaymentReminderBanner } from '@/components/common/PaymentReminderBanner'
import { AccountGate } from '@/components/auth/AccountGate'
import { LegalConsentGate } from '@/components/auth/LegalConsentGate'
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard'
import { FxGateProvider } from '@/context/FxGateContext'
import { useDeepLinkScroll } from '@/hooks/useDeepLinkScroll'
import { NotificationsProvider, useNotifications } from '@/context/NotificationsContext'
import { usePlanCycleNotification } from '@/hooks/usePlanCycleNotification'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { NotificationsNavItem, UnreadBadge, navLinkClass } from '@/components/navigation/SidebarNavParts'
import { useIsMobile } from '@/hooks/useIsMobile'
import { cn } from '@/lib/utils'
import BrandLogo from '@/components/BrandLogo'
import { MobileBottomNav } from '@/components/navigation/MobileBottomNav'
import { ThemeToggle, useThemeScopeSync } from '@/components/navigation/ThemeToggle'
import { NAV_GROUPS, groupContainsPath, isSingleRouteGroup, visibleGroupItems } from '@/navigation/navConfig'
import { usePermissions } from '@/context/PermissionContext'
import { useRepairRecurringPostings } from '@/hooks/useRepairRecurringPostings'
import { useEnsureMonthlyPeriodLock } from '@/hooks/useEnsureMonthlyPeriodLock'
import { useRecurringReminders } from '@/hooks/useRecurringReminders'
import { RecurringReminderAlert } from '@/components/finanzas/RecurringReminderAlert'

// Pantallas de rol (crear/editar/ver): llevan su propia barra inferior fija en móvil.
const ROLE_EDITOR_PATH = /^\/cuenta\/equipo\/roles\//

const SIDEBAR_COLLAPSED_KEY = 'gestia.sidebarCollapsed'
const SIDEBAR_GROUPS_KEY = 'gestia.sidebarGroupsOpen'

function readOpenGroups() {
  try {
    const raw = localStorage.getItem(SIDEBAR_GROUPS_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function labeledGroupIds() {
  return NAV_GROUPS.filter((g) => g.label).map((g) => g.id)
}

/** Categoría de acordeón de una ruta. Los grupos de una sola ruta (Mi Tienda…) no son acordeón. */
function accordionGroupForPath(pathname) {
  return NAV_GROUPS.find((g) => g.label && g.items.length > 1 && groupContainsPath(g, pathname)) || null
}

/** Acordeón: como máximo una categoría abierta. */
function accordionOpenGroups(pathname, preferredId = null) {
  const open = {}
  for (const id of labeledGroupIds()) open[id] = false

  const activeId = preferredId || accordionGroupForPath(pathname)?.id || 'dinero'

  if (activeId && activeId in open) open[activeId] = true
  return open
}

function defaultOpenGroups(pathname) {
  return accordionOpenGroups(pathname)
}

/** Normaliza un estado guardado (puede tener varias abiertas) a una sola. */
function normalizeOpenGroups(saved, pathname) {
  if (!saved || typeof saved !== 'object') return defaultOpenGroups(pathname)
  const activeId = accordionGroupForPath(pathname)?.id
  if (activeId) return accordionOpenGroups(pathname, activeId)
  const firstOpen = labeledGroupIds().find((id) => saved[id])
  return accordionOpenGroups(pathname, firstOpen || 'dinero')
}

function SidebarTooltip({ label, children }) {
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function NavIconLink({ to, label, icon: Icon, end, title }) {
  // Wrapper fijo: TooltipTrigger+asChild sobre NavLink rompe className función
  // y deja el icono pegado arriba-izquierda.
  const tip = title || label
  return (
    <SidebarTooltip label={tip}>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center coarse:h-11 coarse:w-11">
        <NavLink
          to={to}
          end={end}
          aria-label={tip}
          className={({ isActive }) =>
            `flex h-9 w-9 items-center justify-center rounded-lg transition-colors coarse:h-11 coarse:w-11 ${isActive
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            }`
          }
        >
          <Icon className="h-4 w-4 shrink-0" />
        </NavLink>
      </div>
    </SidebarTooltip>
  )
}

function PlanBadge({ planId }) {
  if (planId === 'ultra') {
    return (
      <div className="flex items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-bold tracking-wide text-primary-foreground shadow-sm">
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Plan Élite</span>
      </div>
    )
  }
  if (planId === 'premium') {
    return (
      <div className="flex items-center justify-center gap-1.5 rounded-md border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-xs font-bold tracking-wide text-foreground">
        <Crown className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span>Plan Negocio</span>
      </div>
    )
  }
  return (
    <div className="rounded-md border border-border bg-muted px-2.5 py-1.5 text-center text-xs font-semibold text-muted-foreground">
      Plan Inicial
    </div>
  )
}

function SidebarAccountMeta({ planId, isOwner, roleName }) {
  const role = isOwner ? 'Propietario' : (roleName || 'Miembro')
  return (
    <div className="space-y-1.5">
      <PlanBadge planId={planId} />
      <div className="flex items-center justify-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <Shield className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="truncate">{role}</span>
      </div>
    </div>
  )
}

/** Cierre por inactividad. Aparte para que la cuenta atrás no repinte todo el layout. */
function IdleLogout() {
  const [inactivityMinutes, setInactivityMinutes] = useState(30)
  useEffect(() => {
    getSecuritySettings().then((settings) => setInactivityMinutes(settings.inactivity_minutes))
  }, [])
  const { warning, secondsLeft, unsynced, busy, stay, leave } = useIdleLogout({ inactivityMinutes })

  return (
    <IdleLogoutModal
      open={warning}
      secondsLeft={secondsLeft}
      unsynced={unsynced}
      busy={busy}
      onStay={stay}
      onLeave={leave}
    />
  )
}

function SidebarLayoutContent() {
  const location = useLocation()
  useDeepLinkScroll()
  const navigate = useNavigate()
  const { subscription } = useSubscription()
  const { session } = useSession()
  const { isOwner, roleName } = useBusiness()
  const { hasPermission, loading: permissionsLoading } = usePermissions()
  const navCtx = {
    isOwner,
    hasPermission,
    permissionsLoading,
    isElite: subscription?.plan_id === 'ultra',
    isNegocio: subscription?.plan_id === 'premium',
  }
  useRepairRecurringPostings()
  useThemeScopeSync()
  const email =session?.user?.email || 'Usuario Local'
  const mainRef = useRef(null)
  useEnsureMonthlyPeriodLock()
  const {
    available: notificationsAvailable,
    loading: notificationsLoading,
    unreadCount,
    setPanelOpen,
  } = useNotifications()
  // Por debajo de lg la navegación es header + bottom nav; el sidebar solo existe en desktop.
  const isCompact = useIsMobile(1024)
  const recurringReminderState = useRecurringReminders({
    notificationsReady: !notificationsLoading,
    notificationsAvailable,
  })
  usePlanCycleNotification({ enabled: notificationsAvailable })
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1'
    } catch {
      return false
    }
  })
  const [openGroups, setOpenGroups] = useState(() => {
    const path = typeof window !== 'undefined' ? window.location.pathname : '/'
    return normalizeOpenGroups(readOpenGroups(), path)
  })
  const [adminOpen, setAdminOpen] = useState(() =>
    typeof window !== 'undefined' ? window.location.pathname.startsWith('/admin') : false,
  )

  const isAdminQuery = useQuery({
    queryKey: ['isSystemAdmin'],
    queryFn: isSystemAdmin,
    enabled: !!session,
    staleTime: 5 * 60 * 1000
  })

  // Al navegar: solo la categoría de la ruta activa (acordeón) + scroll arriba
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0

    if (location.pathname.startsWith('/admin')) {
      setAdminOpen(true)
      setOpenGroups((prev) => {
        const next = {}
        for (const id of labeledGroupIds()) next[id] = false
        // Evitar setState inútil si ya estaban todas cerradas
        if (labeledGroupIds().every((id) => !prev[id])) return prev
        return next
      })
      return
    }
    const activeId = accordionGroupForPath(location.pathname)?.id
    if (!activeId) return
    setAdminOpen(false)
    setOpenGroups((prev) => {
      const already = labeledGroupIds().every((id) => !!prev[id] === (id === activeId))
      if (already) return prev
      return accordionOpenGroups(location.pathname, activeId)
    })
  }, [location.pathname])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0')
    } catch {
      /* ignore quota / private mode */
    }
  }, [collapsed])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_GROUPS_KEY, JSON.stringify(openGroups))
    } catch {
      /* ignore */
    }
  }, [openGroups])

  const handleLogout = async () => {
    await signOutLocal()
  }

  const toggleGroup = (id) => {
    setAdminOpen(false)
    setOpenGroups((prev) => {
      // Si ya estaba abierta → cerrarla (ninguna abierta).
      // Si estaba cerrada → abrir solo esa.
      if (prev[id]) {
        const next = { ...prev }
        for (const gid of labeledGroupIds()) next[gid] = false
        return next
      }
      return accordionOpenGroups(location.pathname, id)
    })
  }

  const toggleAdmin = () => {
    if (adminOpen) {
      setAdminOpen(false)
      return
    }
    setAdminOpen(true)
    setOpenGroups(() => {
      const closed = {}
      for (const gid of labeledGroupIds()) closed[gid] = false
      return closed
    })
  }

  const renderItem = (item, mode) => {
    if (item.ownerOnly && !isOwner) return null

    // «Notificaciones» abre el popover (solo en la variante del sidebar que se ve ahora:
    // evita montar dos popovers a la vez). Sin centro disponible, enlace normal a la página.
    if (item.opensPanel && notificationsAvailable && !isCompact && (mode === 'icon') === collapsed) {
      return <NotificationsNavItem key={item.to} item={item} mode={mode} />
    }

    const link =
      mode === 'icon' ? (
        <NavIconLink key={item.to} to={item.to} label={item.label} icon={item.icon} end={item.to === '/'} title={item.hint || item.label} />
      ) : (
        <NavLink key={item.to} to={item.to} end={item.to === '/'} className={navLinkClass} title={item.hint || item.label}>
          <item.icon className="h-3.5 w-3.5 shrink-0 opacity-80" />
          <span className="min-w-0 flex-1 truncate">{item.label}</span>
          {item.badge === 'unread' && <UnreadBadge count={unreadCount} />}
        </NavLink>
      )

    if (!item.permission) return link
    return (
      <PermissionGuard key={item.to} requiredPermission={item.permission}>
        {link}
      </PermissionGuard>
    )
  }

  const categoryButtonClass = () =>
    cn(
      'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left transition-colors coarse:min-h-11',
      'bg-transparent text-muted-foreground hover:text-foreground'
    )

  const renderNavItems = (mode) => (
    <>
      {NAV_GROUPS.map((group) => {
        const visible = visibleGroupItems(group, navCtx)
        if (visible.length === 0) return null
        const isOpen = !group.label || !!openGroups[group.id]

        if (mode === 'icon') {
          return (
            <div key={group.id} className="flex flex-col items-center gap-1">
              {group.label && (
                <div className="my-0.5 h-px w-6 bg-border" aria-hidden="true" />
              )}
              {visible.map((item) => renderItem(item, mode))}
            </div>
          )
        }

        // Sin etiqueta (Panel General) o de una sola ruta (Mi Tienda, Notificaciones…):
        // enlace directo, sin cabecera de acordeón ni flecha.
        if (!group.label || isSingleRouteGroup(group, navCtx)) {
          return (
            <div key={group.id} className="space-y-0.5 pb-1">
              {visible.map((item) => renderItem(item, mode))}
            </div>
          )
        }

        return (
          <div key={group.id} className="mb-1.5">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              className={categoryButtonClass()}
              aria-expanded={isOpen}
            >
              <span className="flex min-w-0 items-center gap-2 text-sm font-normal">
                {group.label}
                {/* Con el grupo plegado, los avisos sin leer siguen a la vista. */}
                {!isOpen && visible.some((item) => item.badge === 'unread') && <UnreadBadge count={unreadCount} />}
              </span>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200',
                  isOpen ? 'rotate-0' : '-rotate-90'
                )}
                aria-hidden="true"
              />
            </button>
            <div
              className={cn(
                'grid transition-[grid-template-rows] duration-200 ease-out',
                isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              )}
            >
              <div className="overflow-hidden">
                <div className="mt-0.5 space-y-0.5 border-l-2 border-border/80 ml-2 pl-1.5">
                  {visible.map((item) => renderItem(item, mode))}
                </div>
              </div>
            </div>
          </div>
        )
      })}

      {isAdminQuery.data && (
        mode === 'icon' ? (
          <NavIconLink to="/admin/planes" label="Negocios y pagos" icon={ShieldCheck} />
        ) : (
          <div className="mb-1.5 mt-1">
            <button
              type="button"
              onClick={toggleAdmin}
              className={categoryButtonClass()}
              aria-expanded={adminOpen}
            >
              <span className="text-sm font-normal">Administrador General</span>
              <ChevronDown
                className={cn(
                  'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200',
                  adminOpen ? 'rotate-0' : '-rotate-90'
                )}
                aria-hidden="true"
              />
            </button>
            <div
              className={cn(
                'grid transition-[grid-template-rows] duration-200 ease-out',
                adminOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              )}
            >
              <div className="overflow-hidden">
                <div className="mt-0.5 space-y-0.5 border-l-2 border-border/80 ml-2 pl-1.5">
                  <NavLink to="/admin/planes" className={navLinkClass}>
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 opacity-80" />
                    <span>Negocios y pagos</span>
                  </NavLink>
                </div>
              </div>
            </div>
          </div>
        )
      )}
    </>
  )

  const planId = subscription?.plan_id
  const hasOwnBottomBar = ROLE_EDITOR_PATH.test(location.pathname)

  const layout = (
    <TooltipProvider>
      <div
        className={`h-dvh bg-background lg:grid lg:overflow-hidden transition-[grid-template-columns] duration-300 ease-out ${collapsed ? 'lg:grid-cols-[72px_1fr]' : 'lg:grid-cols-[clamp(240px,20vw,400px)_1fr]'
          }`}
      >
        {/* Sidebar solo desktop: en móvil la navegación es bottom nav + chips */}
        <aside
          className={`hidden lg:static lg:flex lg:h-screen lg:w-auto lg:flex-col lg:border-r lg:bg-card lg:p-4 ${collapsed ? 'lg:p-2' : ''
            }`}
        >
          {/* Collapsed desktop rail */}
          <div className={`hidden ${collapsed ? 'lg:flex' : 'lg:hidden'} h-full min-h-0 w-full flex-col items-center gap-1`}>
            <div className="mb-1 flex flex-col items-center gap-1">
              <img src="/logo_ico.png" alt="Gestia" className="h-10 w-10 object-contain" />
              <SidebarTooltip label="Abrir menú">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-muted-foreground coarse:h-11 coarse:w-11"
                  onClick={() => setCollapsed(false)}
                  aria-label="Abrir menú lateral"
                >
                  <PanelLeftOpen className="h-4 w-4" />
                </Button>
              </SidebarTooltip>
            </div>

            <nav className="flex w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-1">
              {renderNavItems('icon')}
            </nav>

            <div className="mt-auto flex w-full flex-col items-center gap-1 border-t border-border pt-2">
              <ThemeToggle size="h-10 w-10 coarse:h-11 coarse:w-11" />
              <SidebarTooltip label="Cerrar sesión">
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-10 w-10 text-muted-foreground coarse:h-11 coarse:w-11"
                  onClick={handleLogout}
                  aria-label="Cerrar sesión"
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </SidebarTooltip>
            </div>
          </div>

          {/* Expanded content */}
          <div className={`flex h-full min-h-0 flex-col ${collapsed ? 'lg:hidden' : ''}`}>
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center font-bold text-xl">
                <BrandLogo className="h-16 w-36 object-contain" />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="hidden lg:inline-flex h-8 w-8 text-muted-foreground coarse:h-11 coarse:w-11"
                  onClick={() => setCollapsed(true)}
                  aria-label="Cerrar menú lateral"
                  title="Cerrar menú"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </Button>
              </div>
            </div>

            <nav className="flex-1 space-y-0.5 overflow-y-auto pr-0.5">
              {renderNavItems('full')}
            </nav>

            <div className="mt-auto space-y-3 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 text-sm font-medium truncate" title={email}>
                  {email}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <ThemeToggle size="h-8 w-8 coarse:h-11 coarse:w-11" />
                  <Button variant="ghost" size="icon" onClick={handleLogout} className="h-8 w-8 shrink-0 coarse:h-11 coarse:w-11" aria-label="Cerrar sesión">
                    <LogOut className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <SidebarAccountMeta planId={planId} isOwner={isOwner} roleName={roleName} />
                {isOwner && planId !== 'premium' && planId !== 'ultra' && (
                  <Button
                    variant="default"
                    size="sm"
                    className="w-full text-xs font-bold uppercase"
                    onClick={() => navigate('/cuenta/plan')}
                  >
                    Mejorar plan
                  </Button>
                )}
                {isOwner && planId === 'premium' && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full text-xs font-bold uppercase"
                    onClick={() => navigate('/cuenta/plan')}
                  >
                    Subir a Élite
                  </Button>
                )}
              </div>

              <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
                <Link to="/terminos" className="transition-colors hover:text-foreground hover:underline">
                  Términos
                </Link>
                <span aria-hidden="true">·</span>
                <Link to="/privacidad" className="transition-colors hover:text-foreground hover:underline">
                  Privacidad
                </Link>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex h-dvh flex-col overflow-hidden bg-background">
          <OfflineBanner />
          <PaymentReminderBanner />
          {/* Top bar móvil: marca + campana + cerrar sesión (la navegación va abajo, como app nativa). */}
          <header
            className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border/80 bg-background/90 px-4 py-2.5 backdrop-blur-xl lg:hidden"
            style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top, 0px))' }}
          >
            <BrandLogo className="h-8 w-auto object-contain" />
            {isCompact && (
              <div className="-mr-1 flex items-center gap-0.5">
                <NotificationBell side="bottom" align="end" size="h-9 w-9 md:coarse:h-11 md:coarse:w-11" />
                <ThemeToggle size="h-9 w-9 md:coarse:h-11 md:coarse:w-11" />
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Cerrar sesión"
                  title="Cerrar sesión"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:coarse:h-11 md:coarse:w-11"
                >
                  <LogOut className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </div>
            )}
          </header>

          <main
            ref={mainRef}
            className={cn(
              // OJO: nada de `p-*` aquí. Un `sm:p-6` pisaba el padding inferior (23px en tablet
              // vertical) y la barra flotante tapaba el final de la pantalla. px/pt van aparte
              // y el colchón inferior (variable en index.css) solo existe donde hay barra (< lg).
              'flex-1 overflow-y-auto overflow-x-hidden px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8',
              hasOwnBottomBar
                ? 'pb-[max(1rem,var(--bottom-own-bar-clearance))] lg:pb-8'
                : 'pb-[max(1rem,var(--bottom-nav-clearance))] lg:pb-8',
            )}
          >
            <Suspense fallback={<RouteOutletSkeleton />}>
              <Outlet />
            </Suspense>
          </main>

          {!hasOwnBottomBar && <MobileBottomNav />}
        </div>

        <AccountGate />
        <OnboardingWizard />
        <LegalConsentGate />
        <RecurringReminderAlert
          {...recurringReminderState}
          centerAvailable={notificationsAvailable}
          onOpenCenter={() => setPanelOpen(true)}
        />
        <IdleLogout />
      </div>
    </TooltipProvider>
  )

  return layout
}

/** La sesión ya no vale en el servidor: no se deja usar la app mientras se sale. */
function SessionClosingScreen({ failed, onRetry }) {
  return (
    <AuthShell title="Cerrando sesión" subtitle={null}>
      <div className="space-y-4">
        <p role="status" className="text-center text-sm leading-relaxed text-foreground">
          {failed
            ? 'Tu sesión está cerrada, pero falta conexión para salir de este dispositivo. Revisa tu conexión.'
            : 'Cerrando sesión…'}
        </p>
        {failed && (
          <Button type="button" className="h-11 w-full" onClick={onRetry}>
            Reintentar
          </Button>
        )}
      </div>
    </AuthShell>
  )
}

// Los proveedores envuelven al contenido (no al revés) para que los hooks del layout,
// como los recordatorios de pago, puedan usar el centro de notificaciones.
export default function SidebarLayout() {
  const guard = useSessionGuard()

  if (guard.closing) {
    return <SessionClosingScreen failed={guard.closing.failed} onRetry={guard.retryClose} />
  }
  if (guard.blocked) {
    return (
      <SessionLimitScreen
        cap={guard.blocked.cap}
        sessions={guard.blocked.sessions}
        inactivityMinutes={guard.blocked.inactivityMinutes}
        busy={guard.busy}
        error={guard.error}
        onCloseAndEnter={guard.closeAndEnter}
        onCancel={guard.cancel}
        unsynced={guard.unsynced}
        onKeep={guard.keep}
        onDiscard={guard.discard}
      />
    )
  }

  return (
    <FxGateProvider>
      <NotificationsProvider>
        <SidebarLayoutContent />
      </NotificationsProvider>
    </FxGateProvider>
  )
}
