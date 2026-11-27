import { Badge } from '@/components/ui/badge'

export function DowngradeTeamStep({ members }) {
  const affected = (members || []).filter((m) => ['active', 'pending'].includes(m?.status))

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Los usuarios con acceso dejarán de entrar a este negocio. Sus cuentas no se eliminarán, pero ya no podrán ver ni modificar la información de tu empresa.
      </p>

      <div className="rounded-md border p-3">
        <div className="text-sm font-medium">Usuarios con acceso afectados</div>
        <div className="mt-2 text-sm text-muted-foreground">{affected.length} usuarios perderán acceso</div>
        <div className="mt-3">
          <div className="max-h-[180px] overflow-y-auto overscroll-contain rounded-md border">
            <div className="divide-y">
              {affected.length === 0 ? (
                <div className="p-3 text-sm text-muted-foreground">No hay usuarios invitados activos o pendientes.</div>
              ) : (
                affected.map((m) => (
                  <div key={m.id} className="flex items-center justify-between gap-3 p-3 text-sm">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{m.member_email}</div>
                      <div className="truncate text-xs text-muted-foreground">Rol: {m.roles?.name || '—'} · Estado: {m.status}</div>
                    </div>
                    <Badge variant="secondary">Acceso revocado</Badge>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

