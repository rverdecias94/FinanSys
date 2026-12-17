/* eslint-disable react/prop-types */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/config/supabase'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'
import { notify } from '@/services/notifications'
import {
  listNotifications,
  countUnreadNotifications,
  markNotificationsRead,
  markAllNotificationsRead,
  deleteReadNotifications,
  getNotificationSound,
  saveNotificationSound,
  isMissingNotificationsSchema,
} from '@/services/notificationsCenter'
import {
  installAudioUnlock, isSoundEnabled, setSoundEnabled as persistSound,
  hydrateSoundFromCache, readSoundCache, playNotificationSound,
} from '@/utils/notificationSound'
import { pickArrivals } from '@/utils/notificationArrivals'
import { canReceiveAnyNotification, resolveNotificationUrl } from '@/utils/notificationTypes'
import { REMINDERS_REOPEN_EVENT } from '@/utils/reminderSchedule'

export const NotificationsContext = createContext(null)

// Sin Realtime sondeamos cada 30 s; con Realtime basta el empuje + refoco de pestaña.
const POLL_MS = 30_000
const TYPES_WITH_OWN_UI = new Set(['recurring_due'])
const REFRESH_FINANCE_TYPES = new Set(['recurring_auto_registered', 'member_finance_activity'])

/**
 * Centro de notificaciones del negocio: lista + contador de no leídas, actualizados
 * por Supabase Realtime (con sondeo de respaldo si el canal no conecta).
 * Debe vivir dentro del Router (navega a `action_url`).
 */
export function NotificationsProvider({ children }) {
  const { session } = useSession()
  const { businessId, isOwner, permissions, loading: businessLoading } = useBusiness()
  const online = useOnlineStatus()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const userId = session?.user?.id
  // Un miembro sin ningún permiso «notifications.*» no puede recibir nada: ni consultas ni Realtime.
  const canReceive = useMemo(
    () => !businessLoading && canReceiveAnyNotification({
      isOwner,
      hasPermission: (code) => Array.isArray(permissions) && permissions.includes(code),
    }),
    [businessLoading, isOwner, permissions],
  )
  const enabled = Boolean(userId && businessId && online && canReceive)

  const [realtimeOk, setRealtimeOk] = useState(false)
  const [soundEnabled, setSoundEnabledState] = useState(false)
  // Estado único del panel (popover desktop / hoja móvil): lo abren la campana, el ítem
  // «Notificaciones» del sidebar y el «+N más» del aviso de pagos.
  const [panelOpen, setPanelOpen] = useState(false)
  const seenRef = useRef(null)

  // Caché local al cambiar de usuario (sin esperar a la red).
  useEffect(() => {
    setSoundEnabledState(hydrateSoundFromCache(userId))
  }, [userId])

  const soundKey = useMemo(() => ['user-settings', 'notification-sound', userId], [userId])
  const soundQuery = useQuery({
    queryKey: soundKey,
    queryFn: () => getNotificationSound({ userId, localEnabled: readSoundCache(userId) }),
    enabled: Boolean(userId && online),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    meta: { silent: true },
  })

  const soundMutation = useMutation({
    mutationFn: (on) => saveNotificationSound({ userId, enabled: on }),
    onSuccess: (_res, on) => {
      queryClient.setQueryData(soundKey, { available: true, enabled: on, persisted: true })
    },
    meta: { silent: true },
  })
  const persistSoundRemote = soundMutation.mutate

  useEffect(() => {
    const data = soundQuery.data
    if (!userId || !data || data.available === false || soundMutation.isPending) return
    persistSound(data.enabled, userId)
    setSoundEnabledState(data.enabled)
  }, [soundQuery.data, userId, soundMutation.isPending])

  const listKey = useMemo(() => ['notifications', 'list', businessId], [businessId])
  const unreadKey = useMemo(() => ['notifications', 'unread', businessId], [businessId])

  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: () => listNotifications({ businessId }),
    enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: realtimeOk ? false : POLL_MS,
    meta: { silent: true },
  })
  const available = canReceive && listQuery.data?.available === true
  const items = useMemo(() => listQuery.data?.items || [], [listQuery.data])

  const unreadQuery = useQuery({
    queryKey: unreadKey,
    queryFn: () => countUnreadNotifications({ businessId }),
    enabled: enabled && available,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: realtimeOk ? false : POLL_MS,
    meta: { silent: true },
  })
  const unreadCount = unreadQuery.data ?? items.filter((n) => !n.read).length

  // Realtime: cualquier cambio en el negocio refresca lista y contador.
  useEffect(() => {
    if (!enabled || !available) return undefined
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] })
    const channel = supabase
      .channel(`notifications-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `business_id=eq.${businessId}` },
        refresh,
      )
      .subscribe((status) => {
        const ok = status === 'SUBSCRIBED'
        setRealtimeOk(ok)
        if (ok) refresh() // recupera lo que pasó mientras el canal estaba caído
      })
    return () => {
      setRealtimeOk(false)
      supabase.removeChannel(channel)
    }
  }, [enabled, available, businessId, queryClient])

  // El navegador bloquea el audio hasta el primer gesto: lo desbloqueamos con el primer clic/toque en la app.
  useEffect(() => installAudioUnlock(), [])

  // Llegadas nuevas (por Realtime o por sondeo): toast + sonido opcional. La primera carga no avisa.
  useEffect(() => {
    seenRef.current = null
  }, [businessId])

  useEffect(() => {
    if (!available) return
    const { arrivals, seen } = pickArrivals(items, seenRef.current)
    seenRef.current = seen
    if (arrivals.length === 0) return

    const show = (n) => {
      const kind = n.severity === 'critical' ? 'error' : n.severity === 'warning' ? 'warning' : n.severity === 'success' ? 'success' : 'info'
      notify[kind](n.title, {
        description: n.body || undefined,
        action: n.action_url
          ? { label: 'Ver', onClick: () => { markNotificationsRead([n.id]).catch(() => {}); navigate(resolveNotificationUrl(n)) } }
          : undefined,
      })
    }
    // El recordatorio de pago ya tiene su propia tarjeta flotante: no duplicar el toast (sí suena).
    const toasts = arrivals.filter((n) => !TYPES_WITH_OWN_UI.has(n.type))
    if (toasts.length <= 3) toasts.forEach(show)
    else notify.info(`${toasts.length} avisos nuevos`, { description: 'Míralos en la campana.' })
    if (isSoundEnabled()) playNotificationSound()

    // Avisos que implican datos nuevos: refresca las pantallas afectadas.
    if (arrivals.some((n) => REFRESH_FINANCE_TYPES.has(n.type))) {
      for (const key of ['transactions', 'dashboard', 'accounts', 'filteredTotals', 'recurring-transactions']) {
        queryClient.invalidateQueries({ queryKey: [key] })
      }
    }
  }, [items, available, navigate, queryClient])

  const patchRead = useCallback(
    (ids) => {
      const set = ids === 'all' ? null : new Set(ids)
      let changed = 0
      queryClient.setQueryData(listKey, (old) => {
        if (!old) return old
        return {
          ...old,
          items: old.items.map((n) => {
            if (n.read || (set && !set.has(n.id))) return n
            changed += 1
            return { ...n, read: true }
          }),
        }
      })
      queryClient.setQueryData(unreadKey, (old) => (ids === 'all' ? 0 : Math.max(0, (old ?? 0) - changed)))
    },
    [queryClient, listKey, unreadKey],
  )

  const markReadMutation = useMutation({
    mutationFn: (ids) => markNotificationsRead(ids),
    onMutate: (ids) => patchRead(ids),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
  const markAllMutation = useMutation({
    mutationFn: () => markAllNotificationsRead({ businessId }),
    onMutate: () => patchRead('all'),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })

  // Borrar leídas: solo el titular (la bandeja es compartida). Quita de la vista al instante.
  const deleteReadMutation = useMutation({
    mutationFn: () => deleteReadNotifications(),
    onMutate: () => {
      queryClient.setQueryData(listKey, (old) => (old ? { ...old, items: old.items.filter((n) => !n.read) } : old))
    },
    onSuccess: (count) => {
      notify.success(count === 1 ? 'Se borró 1 notificación leída' : `Se borraron ${count} notificaciones leídas`)
    },
    onError: (error) => {
      notify.error(
        isMissingNotificationsSchema(error)
          ? 'Esta función aún no está activa en tu cuenta.'
          : 'No se pudieron borrar las notificaciones. Inténtalo de nuevo.',
      )
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  })
  const deleteRead = deleteReadMutation.mutate
  const canDeleteRead = Boolean(isOwner)
  const readCount = useMemo(() => items.filter((n) => n.read).length, [items])

  const markRead = markReadMutation.mutate
  const markAllRead = markAllMutation.mutate

  /** Clic en una notificación: la marca leída y navega a su destino. */
  const openNotification = useCallback(
    (n) => {
      if (!n.read) markRead([n.id])
      // Si ese pago sigue pendiente y estaba minimizado, vuelve a mostrarse para poder actuar.
      if (n.type === 'recurring_due') window.dispatchEvent(new Event(REMINDERS_REOPEN_EVENT))
      if (n.action_url) navigate(resolveNotificationUrl(n))
    },
    [markRead, navigate],
  )

  const setSoundEnabled = useCallback((on) => {
    persistSound(on, userId)
    setSoundEnabledState(on)
    if (userId) persistSoundRemote(on)
  }, [userId, persistSoundRemote])

  const value = useMemo(
    () => ({
      available,
      canReceive,
      loading: listQuery.isLoading,
      items,
      unreadCount,
      realtimeOk,
      soundEnabled,
      setSoundEnabled,
      panelOpen,
      setPanelOpen,
      markRead,
      markAllRead,
      deleteRead,
      deletingRead: deleteReadMutation.isPending,
      canDeleteRead,
      readCount,
      openNotification,
    }),
    [available, canReceive, listQuery.isLoading, items, unreadCount, realtimeOk, soundEnabled, setSoundEnabled, panelOpen, markRead, markAllRead, deleteRead, deleteReadMutation.isPending, canDeleteRead, readCount, openNotification],
  )

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}

const FALLBACK = {
  available: false,
  canReceive: false,
  loading: false,
  items: [],
  unreadCount: 0,
  realtimeOk: false,
  soundEnabled: false,
  setSoundEnabled: () => {},
  panelOpen: false,
  setPanelOpen: () => {},
  markRead: () => {},
  markAllRead: () => {},
  deleteRead: () => {},
  deletingRead: false,
  canDeleteRead: false,
  readCount: 0,
  openNotification: () => {},
}

export function useNotifications() {
  return useContext(NotificationsContext) || FALLBACK
}
