/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { roleSchema, validateForm } from '@/utils/formSchemas'
import { groupPermissionsByModule } from './roleModules'
import { PermissionCard } from './PermissionCard'

function sameSet(a, b) {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((x) => set.has(x))
}

function Progress({ value, max, className }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)} aria-hidden="true">
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

/**
 * Formulario de rol a pantalla completa (crear / editar / ver permisos).
 * Móvil: una columna + barra inferior fija. Desktop: formulario + resumen sticky.
 * Es presentacional: la página le pasa los datos y qué hacer al guardar o salir.
 */
export function RoleEditor({ role = null, permissions, readOnly = false, saving = false, onSave, onCancel }) {
  const initial = useMemo(() => {
    const codes = role?.permissions || []
    return {
      name: role?.name || '',
      description: role?.description || '',
      ids: permissions.filter((p) => codes.includes(p.code)).map((p) => p.id),
    }
  }, [role, permissions])

  const [name, setName] = useState(initial.name)
  const [description, setDescription] = useState(initial.description)
  const [selected, setSelected] = useState(initial.ids)
  const [errors, setErrors] = useState({})
  const [confirmLeave, setConfirmLeave] = useState(false)

  const modules = useMemo(() => groupPermissionsByModule(permissions), [permissions])
  const total = permissions.length
  const count = selected.length
  const isNew = !role

  const dirty = !readOnly && (
    name.trim() !== initial.name.trim()
    || description.trim() !== initial.description.trim()
    || !sameSet(selected, initial.ids)
  )

  // Cerrar la pestaña con cambios sin guardar.
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const togglePermission = (id) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const toggleModule = (perms) => {
    const ids = perms.map((p) => p.id)
    const all = ids.every((id) => selected.includes(id))
    setSelected((prev) => (all
      ? prev.filter((id) => !ids.includes(id))
      : [...prev, ...ids.filter((id) => !prev.includes(id))]))
  }

  const requestLeave = () => {
    if (dirty) setConfirmLeave(true)
    else onCancel()
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    if (readOnly || saving) return
    const validation = validateForm(roleSchema, { name, description: description || '' })
    if (!validation.success) {
      setErrors(validation.errors)
      return
    }
    setErrors({})
    onSave({ name: name.trim(), description: description.trim(), permissionIds: selected })
  }

  const scrollToModule = (module) => {
    document.getElementById(`role-mod-${module}`)?.scrollIntoView({
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    })
  }

  const title = readOnly ? (role?.name ? `Permisos de ${role.name}` : 'Permisos del rol') : isNew ? 'Nuevo rol' : 'Editar rol'
  const subtitle = readOnly
    ? 'Rol del sistema: puedes ver sus permisos, pero no cambiarlos.'
    : 'Elige qué puede ver y hacer quien tenga este rol.'
  const saveLabel = saving ? 'Guardando…' : isNew ? 'Crear rol' : 'Guardar cambios'

  return (
    <div className="pb-2">
      {/* Desktop: el resumen arranca a la altura del título, así «Guardar» y «Cancelar» caben sin scroll. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-10 xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-14">
        <div className="min-w-0">
        <div className="mb-6 space-y-3 lg:mb-8">
          <Button
            type="button"
            variant="ghost"
            onClick={requestLeave}
            className="-ml-2 h-10 gap-1 px-2 text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Plantillas de rol
          </Button>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              {readOnly && <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{subtitle}</span>
            </p>
          </div>
        </div>

          <form id="role-form" onSubmit={handleSubmit} noValidate className="space-y-10">
            <section aria-labelledby="role-data-title" className="space-y-4">
              <h2 id="role-data-title" className="text-lg font-semibold">Datos del rol</h2>
              <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
                <div className="grid gap-2">
                  <Label htmlFor="role-name">Nombre del rol</Label>
                  <Input
                    id="role-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Ej. Contador, Auxiliar de almacén"
                    disabled={saving || readOnly}
                    aria-invalid={!!errors.name}
                    aria-describedby={errors.name ? 'role-name-error' : undefined}
                    className="h-11"
                  />
                  {errors.name && <p id="role-name-error" className="text-xs text-destructive">{errors.name}</p>}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="role-description">Descripción</Label>
                  <Input
                    id="role-description"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Qué hace quien tiene este rol"
                    disabled={saving || readOnly}
                    aria-invalid={!!errors.description}
                    aria-describedby={errors.description ? 'role-description-error' : undefined}
                    className="h-11"
                  />
                  {errors.description && (
                    <p id="role-description-error" className="text-xs text-destructive">{errors.description}</p>
                  )}
                </div>
              </div>
            </section>

            <section aria-labelledby="role-perms-title" className="space-y-8">
              <div className="space-y-1">
                <h2 id="role-perms-title" className="text-lg font-semibold">Permisos</h2>
                <p className="text-sm text-muted-foreground">
                  {readOnly ? 'Estos son los permisos de este rol.' : 'Toca un permiso para activarlo o quitarlo.'}
                </p>
              </div>

              {modules.map(({ module, icon: Icon, perms }) => {
                const picked = perms.filter((p) => selected.includes(p.id)).length
                const all = picked === perms.length
                return (
                  <div
                    key={module}
                    id={`role-mod-${module}`}
                    role="group"
                    aria-labelledby={`role-mod-title-${module}`}
                    className="scroll-mt-4 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors motion-reduce:transition-none',
                          picked > 0 ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground',
                        )}
                        aria-hidden="true"
                      >
                        <Icon className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 id={`role-mod-title-${module}`} className="truncate text-base font-semibold leading-tight">
                          {module}
                        </h3>
                        <p className="text-xs tabular-nums text-muted-foreground">
                          {picked} de {perms.length}
                        </p>
                      </div>
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => toggleModule(perms)}
                          disabled={saving}
                          aria-label={`${all ? 'Desmarcar todo' : 'Marcar todo'} en ${module}`}
                          className="h-10 shrink-0 px-3 text-xs"
                        >
                          {all ? 'Desmarcar todo' : 'Marcar todo'}
                        </Button>
                      )}
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {perms.map((perm) => (
                        <PermissionCard
                          key={perm.id}
                          id={`perm-${perm.id}`}
                          label={perm.description || perm.code}
                          selected={selected.includes(perm.id)}
                          disabled={readOnly || saving}
                          onChange={() => togglePermission(perm.id)}
                        />
                      ))}
                    </div>
                  </div>
                )
              })}
            </section>
          </form>
        </div>

        {/* Resumen: solo desktop. En móvil lo reemplaza la barra inferior. */}
        <aside
          aria-label="Resumen del rol"
          className="hidden lg:sticky lg:top-0 lg:block lg:self-start"
        >
          <div className="space-y-5 rounded-2xl border bg-card p-5">
            <div className="space-y-2">
              <p className="text-sm font-medium text-muted-foreground">Permisos activos</p>
              <p className="text-2xl font-semibold tabular-nums" aria-live="polite">
                {count} <span className="text-base font-normal text-muted-foreground">de {total}</span>
              </p>
              <Progress value={count} max={total} />
              {!readOnly && count === 0 && (
                <p className="text-xs text-muted-foreground">Sin permisos, este rol no podrá ver nada.</p>
              )}
            </div>

            <ul className="space-y-1">
              {modules.map(({ module, perms }) => {
                const picked = perms.filter((p) => selected.includes(p.id)).length
                return (
                  <li key={module}>
                    <button
                      type="button"
                      onClick={() => scrollToModule(module)}
                      className="w-full space-y-1.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex items-center justify-between gap-2 text-sm">
                        <span className={cn('truncate', picked > 0 ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                          {module}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {picked}/{perms.length}
                        </span>
                      </span>
                      <Progress value={picked} max={perms.length} />
                    </button>
                  </li>
                )
              })}
            </ul>

            <div className="space-y-2 border-t pt-5">
              {readOnly ? (
                <Button type="button" variant="outline" onClick={onCancel} className="h-11 w-full">
                  Volver
                </Button>
              ) : (
                <>
                  <Button type="submit" form="role-form" loading={saving} className="h-11 w-full">
                    {saveLabel}
                  </Button>
                  <Button type="button" variant="outline" onClick={requestLeave} disabled={saving} className="h-11 w-full">
                    Cancelar
                  </Button>
                </>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Barra inferior fija (móvil): contador + acción principal. */}
      <div
        className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 pt-3 backdrop-blur-xl lg:hidden"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="mx-auto flex max-w-lg items-center gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-sm font-semibold tabular-nums" aria-live="polite">
              {count} <span className="font-normal text-muted-foreground">de {total} permisos</span>
            </p>
            <Progress value={count} max={total} />
          </div>
          {readOnly ? (
            <Button type="button" variant="outline" onClick={onCancel} className="h-11 shrink-0 px-5">
              Volver
            </Button>
          ) : (
            <Button type="submit" form="role-form" loading={saving} className="h-11 shrink-0 px-5">
              {saveLabel}
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        title="¿Salir sin guardar?"
        description="Tienes cambios sin guardar en este rol. Si sales ahora, se pierden."
        confirmText="Salir sin guardar"
        cancelText="Seguir editando"
        tone="destructive"
        onConfirm={() => { setConfirmLeave(false); onCancel() }}
      />
    </div>
  )
}
