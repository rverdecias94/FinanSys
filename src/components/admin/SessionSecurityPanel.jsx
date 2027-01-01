/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MonitorSmartphone } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ResponsiveListing } from '@/components/common/ResponsiveListing'
import { ListingRowsSkeleton } from '@/components/common/pageSkeletons'
import { isNetworkError, shouldTreatAsOffline } from '@/offline/isNetworkError'
import {
  adminGetSecuritySettings,
  adminListSessions,
  adminRevokeSession,
  adminSetSecuritySettings,
  listMySessions,
} from '@/services/sessions'
import { sessionLastSeen } from '@/utils/sessionTime'

const SETTINGS_KEY = 'admin-security-settings'
const SESSIONS_KEY = 'admin-sessions'
const SESSIONS_LIMIT = 200

// Mínimos y máximo de minutos = CHECK de la migración 20270111. La BD no pone tope a los cupos:
// 100 es un tope de la interfaz para frenar erratas.
const CAP_MAX = 100
const CAPS = [
  { key: 'cap_free', label: 'Inicial', min: 1, max: CAP_MAX },
  { key: 'cap_premium', label: 'Negocio', min: 1, max: CAP_MAX },
  { key: 'cap_ultra', label: 'Élite', min: 1, max: CAP_MAX },
  { key: 'cap_member', label: 'Miembro de equipo', min: 1, max: CAP_MAX },
]
const MINUTES = { key: 'inactivity_minutes', label: 'Minutos sin actividad', min: 1, max: 1440 }
const FIELDS = [...CAPS, MINUTES]

const isValid = (field, text) =>
  /^\d+$/.test(text) && Number(text) >= field.min && Number(text) <= field.max

function Notice({ children }) {
  return <p className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">{children}</p>
}

/** Carga, sin conexión y error de una consulta sin datos. */
function Pending({ query, loadingLabel, unavailable, rows }) {
  if (query.fetchStatus === 'paused') return <Notice>Sin conexión. Conéctate a internet para verlo.</Notice>
  if (query.isPending) {
    return (
      <div role="status" aria-label={loadingLabel}>
        <ListingRowsSkeleton rows={rows} />
      </div>
    )
  }
  return <Notice>{unavailable}</Notice>
}

function NumberField({ field, value, disabled, onChange }) {
  const id = `security-${field.key}`
  const invalid = !isValid(field, value)
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        value={value}
        disabled={disabled}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className={invalid ? 'border-destructive' : undefined}
        onChange={(e) => onChange(field.key, e.target.value.trim())}
      />
      {invalid && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          Escribe un número entero de {field.min} a {field.max}.
        </p>
      )}
    </div>
  )
}

function SettingsForm() {
  const qc = useQueryClient()
  // Solo lo que el superadmin ha tocado; el resto sale de la consulta.
  const [draft, setDraft] = useState({})

  const query = useQuery({
    queryKey: [SETTINGS_KEY],
    queryFn: adminGetSecuritySettings,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
    meta: { silent: true },
  })

  const save = useMutation({
    mutationFn: (values) => adminSetSecuritySettings(values),
    // Sin red debe fallar ya, no quedar en la cola sin conexión.
    networkMode: 'always',
    meta: {
      successMessage: 'Ajustes de seguridad guardados',
      errorMessage: 'No se pudieron guardar los ajustes',
    },
    onSuccess: async (_data, values) => {
      qc.setQueryData([SETTINGS_KEY], values)
      setDraft({})
      qc.invalidateQueries({ queryKey: ['security-settings'] })
      await qc.invalidateQueries({ queryKey: [SETTINGS_KEY] })
    },
  })

  const saved = query.data
  const values = saved
    ? Object.fromEntries(FIELDS.map(({ key }) => [key, draft[key] ?? String(saved[key] ?? '')]))
    : null
  const canSave = !!values
    && !save.isPending
    && FIELDS.every((f) => isValid(f, values[f.key]))
    && FIELDS.some(({ key }) => Number(values[key]) !== saved[key])
  const offlineError = save.isError && (isNetworkError(save.error) || shouldTreatAsOffline(save.error))

  const submit = (e) => {
    e.preventDefault()
    if (!canSave) return
    save.mutate(Object.fromEntries(FIELDS.map(({ key }) => [key, Number(values[key])])))
  }

  const fieldProps = (field) => ({
    field,
    value: values[field.key],
    disabled: save.isPending,
    onChange: (key, text) => setDraft((prev) => ({ ...prev, [key]: text })),
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ajustes de sesiones</CardTitle>
        <CardDescription>Se aplican a todos los negocios.</CardDescription>
      </CardHeader>
      <CardContent>
        {!values ? (
          <Pending
            query={query}
            rows={2}
            loadingLabel="Cargando ajustes"
            unavailable="Los ajustes de seguridad no están disponibles en este momento."
          />
        ) : (
          <form onSubmit={submit} noValidate className="space-y-5">
            <fieldset className="space-y-3">
              <legend className="mb-3 text-sm font-semibold">Dispositivos a la vez</legend>
              <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {CAPS.map((field) => <NumberField key={field.key} {...fieldProps(field)} />)}
              </div>
              <p className="text-sm text-muted-foreground">
                Si bajas un cupo, no se echa a quien ya está dentro; se aplica a los siguientes inicios de sesión.
              </p>
            </fieldset>
            <fieldset>
              <legend className="mb-3 text-sm font-semibold">Cerrar por inactividad</legend>
              <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <NumberField {...fieldProps(MINUTES)} />
              </div>
            </fieldset>
            {offlineError && (
              <p role="alert" className="text-sm text-destructive">
                Sin conexión: los ajustes no se guardaron.
              </p>
            )}
            <Button type="submit" className="h-11 w-full sm:h-10 sm:w-auto" disabled={!canSave} loading={save.isPending}>
              Guardar
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  )
}

function SessionRow({ row, isOwn, disabled, onClose }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <MonitorSmartphone className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{row.business_name || 'Negocio sin nombre'}</p>
          <p className="break-all text-xs text-muted-foreground">{row.user_email}</p>
          <p className="break-words text-xs text-muted-foreground">
            {row.device_label || 'Dispositivo sin nombre'} · {sessionLastSeen(row.last_seen_at)}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 border-t pt-3 sm:border-0 sm:pt-0">
        {isOwn ? (
          <Badge variant="secondary">este dispositivo</Badge>
        ) : (
          <Button
            type="button" variant="outline" size="sm" className="h-11 w-full text-destructive sm:h-9 sm:w-auto"
            disabled={disabled} aria-label={`Cerrar la sesión de ${row.user_email} (${row.device_label || 'dispositivo sin nombre'})`}
            onClick={() => onClose(row)}
          >
            Cerrar
          </Button>
        )}
      </div>
    </div>
  )
}

function SessionsList() {
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 300)
    return () => clearTimeout(timer)
  }, [text])

  const query = useQuery({
    queryKey: [SESSIONS_KEY, search],
    queryFn: () => adminListSessions({ search, limit: SESSIONS_LIMIT }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
    meta: { silent: true },
  })
  // La lista global no marca la sesión propia; la lista personal sí (mismo `id`).
  const mine = useQuery({
    queryKey: ['my-sessions', 'admin-panel'],
    queryFn: listMySessions,
    staleTime: 0,
    retry: false,
    meta: { silent: true },
  })
  const ownId = mine.data?.find((s) => s.is_current)?.id
  const rows = query.data || []

  const close = async () => {
    setBusy(true)
    try {
      await adminRevokeSession(target.id)
      toast.success('Sesión cerrada')
    } catch {
      toast.error(`No se pudo cerrar la sesión de ${target.user_email}`)
    }
    setBusy(false)
    setTarget(null)
    // Sin await: sin red la consulta queda en pausa y dejaría el diálogo colgado.
    void query.refetch()
  }

  let body
  if (!query.data) {
    body = (
      <Pending
        query={query}
        rows={3}
        loadingLabel="Cargando sesiones"
        unavailable="La lista de sesiones no está disponible en este momento."
      />
    )
  } else if (rows.length === 0) {
    body = <Notice>{search ? 'Ninguna sesión coincide con la búsqueda.' : 'No hay sesiones abiertas.'}</Notice>
  } else {
    body = (
      <ResponsiveListing
        // La clave solo cambia si cambian las filas (así un refresco no parpadea); los datos frescos salen de `rows`.
        queryKey={['admin-sessions-list', search, rows.map((r) => r.id).join()]}
        queryFn={async ({ page, pageSize }) => ({
          data: rows.slice((page - 1) * pageSize, page * pageSize),
          count: rows.length,
        })}
        getItemKey={(row) => row.id}
        renderItem={(item) => (
          <SessionRow
            row={rows.find((r) => r.id === item.id) || item}
            isOwn={item.id === ownId}
            // Hasta saber cuál es la sesión propia no se puede cerrar ninguna.
            disabled={busy || !mine.isSuccess || !ownId}
            onClose={setTarget}
          />
        )}
      />
    )
  }

  return (
    <Card>
      <CardHeader className="space-y-3">
        <CardTitle>Sesiones abiertas</CardTitle>
        <CardDescription>Todos los dispositivos conectados, el más reciente primero.</CardDescription>
        <div className="space-y-1.5 sm:max-w-sm">
          <Label htmlFor="security-session-search">Buscar</Label>
          <Input
            id="security-session-search"
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Correo o negocio"
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.length >= SESSIONS_LIMIT && (
          <Notice>Se muestran las {SESSIONS_LIMIT} más recientes. Usa el buscador para encontrar otras.</Notice>
        )}
        {mine.isError && (
          <div role="alert" className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              No se pudo identificar tu sesión. Por seguridad, no se puede cerrar ninguna todavía.
            </p>
            <Button type="button" variant="outline" size="sm" className="h-11 w-full shrink-0 sm:h-9 sm:w-auto" onClick={() => mine.refetch()}>
              Reintentar
            </Button>
          </div>
        )}
        {body}
      </CardContent>
      <ConfirmDialog
        open={!!target}
        onOpenChange={(open) => { if (!open && !busy) setTarget(null) }}
        title="¿Cerrar esta sesión?"
        description={target ? `${target.user_email} tendrá que volver a iniciar sesión en ${target.device_label || 'ese dispositivo'}.` : ''}
        confirmText="Cerrar sesión"
        tone="destructive"
        loading={busy}
        onConfirm={close}
      />
    </Card>
  )
}

/** Superadmin: cupos de dispositivos, inactividad y sesiones abiertas de toda la plataforma. */
export function SessionSecurityPanel() {
  return (
    <div className="space-y-4">
      <SettingsForm />
      <SessionsList />
    </div>
  )
}
