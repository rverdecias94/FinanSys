/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownRight, ArrowUpRight, BadgePercent, Crown, Loader2, Pencil, Plus, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useCurrency } from '@/context/CurrencyContext'
import {
  createGroup, deactivateGroup, getLoyaltyCustomers, listGroups, loyaltyErrorKind, seedDefaultGroups, updateGroup, assignGroup,
} from '@/services/loyalty'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { suggestTier } from '@/utils/loyalty'

const spendText = (spend90) => Object.entries(spend90 || {})
  .map(([cur, amt]) => formatCatalogPrice(amt, cur))
  .join(' · ')

function emptyGroup() {
  return { name: '', discount_pct: 5, auto_adjust: true, min_visits_90d: '', min_spend_90d: '', spend_currency: '' }
}

function GroupDialog({ open, group, currencies, onClose, onSubmit, saving }) {
  // Se monta con `key` en cada apertura, así el estado inicial parte del grupo a editar (o vacío).
  const [form, setForm] = useState(() => (group
    ? { ...emptyGroup(), ...group, min_visits_90d: group.min_visits_90d ?? '', min_spend_90d: group.min_spend_90d ?? '', spend_currency: group.spend_currency ?? '' }
    : emptyGroup()))
  const [touched, setTouched] = useState(false)

  const set = (patch) => setForm((f) => ({ ...f, ...patch }))
  const nameError = form.name.trim().length < 1 ? 'Escribe un nombre' : ''
  const pctError = !(Number(form.discount_pct) >= 0 && Number(form.discount_pct) <= 90) ? 'Entre 0 y 90' : ''

  const submit = () => {
    setTouched(true)
    if (nameError || pctError) return
    onSubmit({
      name: form.name.trim(),
      discount_pct: Number(form.discount_pct) || 0,
      auto_adjust: Boolean(form.auto_adjust),
      min_visits_90d: form.auto_adjust ? form.min_visits_90d : null,
      min_spend_90d: form.auto_adjust ? form.min_spend_90d : null,
      spend_currency: form.auto_adjust && form.min_spend_90d ? (form.spend_currency || currencies[0] || 'CUP') : null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent size="sm" className="grid-cols-[minmax(0,1fr)]">
        <DialogHeader className="text-left">
          <DialogTitle>{group ? 'Editar grupo' : 'Nuevo grupo'}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="lg-name" className="text-xs">Nombre</Label>
            <Input id="lg-name" value={form.name} maxLength={40} autoComplete="off" placeholder="Ej: VIP, Mayorista, Frecuente"
              onChange={(e) => set({ name: e.target.value })} aria-invalid={(touched && Boolean(nameError)) || undefined} />
            {touched && nameError && <p className="text-xs text-destructive">{nameError}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lg-pct" className="text-xs">Descuento (%)</Label>
            <Input id="lg-pct" type="number" inputMode="decimal" min={0} max={90} step="0.5" value={form.discount_pct}
              onChange={(e) => set({ discount_pct: e.target.value })} aria-invalid={(touched && Boolean(pctError)) || undefined} />
            {touched && pctError
              ? <p className="text-xs text-destructive">{pctError}</p>
              : <p className="text-xs text-muted-foreground">0 % reconoce al cliente sin descontar.</p>}
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Sube y baja con la conducta</p>
              <p className="text-xs text-muted-foreground">Si lo apagas, el grupo es manual (p. ej. Mayorista).</p>
            </div>
            <Switch checked={form.auto_adjust} onCheckedChange={(v) => set({ auto_adjust: v })} aria-label="Ajustar por conducta" />
          </div>
          {form.auto_adjust && (
            <div className="space-y-3 rounded-lg border border-dashed p-3">
              <p className="text-xs text-muted-foreground">Se sugiere este grupo (últimos 90 días) cuando el cliente alcance:</p>
              <div className="space-y-1.5">
                <Label htmlFor="lg-visits" className="text-xs">Compras (visitas)</Label>
                <Input id="lg-visits" type="number" inputMode="numeric" min={0} step="1" value={form.min_visits_90d}
                  placeholder="Ej: 12" onChange={(e) => set({ min_visits_90d: e.target.value })} />
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="lg-spend" className="text-xs">o gasto</Label>
                  <Input id="lg-spend" type="number" inputMode="decimal" min={0} step="0.01" value={form.min_spend_90d}
                    placeholder="Ej: 20000" onChange={(e) => set({ min_spend_90d: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lg-cur" className="text-xs">Moneda</Label>
                  <Select value={form.spend_currency || currencies[0] || 'CUP'} onValueChange={(v) => set({ spend_currency: v })}>
                    <SelectTrigger id="lg-cur"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(currencies.length ? currencies : ['CUP']).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">Deja ambos vacíos y el grupo no se sugiere solo (lo asignas a mano).</p>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button type="button" onClick={submit} loading={saving}>Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function GroupCard({ group, onEdit, onDeactivate }) {
  const threshold = group.auto_adjust
    ? [group.min_visits_90d ? `${group.min_visits_90d} compras` : null,
      group.min_spend_90d ? formatCatalogPrice(group.min_spend_90d, group.spend_currency || 'CUP') : null]
      .filter(Boolean).join(' o ')
    : null
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-2 font-semibold">
          <span className="break-words">{group.name}</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs font-bold text-success">
            <BadgePercent className="h-3.5 w-3.5" aria-hidden="true" />
            {Number(group.discount_pct)} %
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          {group.auto_adjust
            ? (threshold ? `Sube/baja con la conducta · sugerido al llegar a ${threshold} en 90 días` : 'Sube/baja con la conducta')
            : 'Manual (no cambia solo)'}
        </p>
      </div>
      <div className="flex gap-2 border-t pt-3 sm:border-0 sm:pt-0">
        <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => onEdit(group)}>
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Editar
        </Button>
        <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onDeactivate(group)}>
          Desactivar
        </Button>
      </div>
    </div>
  )
}

export default function LoyaltyTab({ businessId }) {
  const queryClient = useQueryClient()
  const { businessCurrencies } = useCurrency()
  const currencies = useMemo(() => (businessCurrencies || []).map((c) => c.code).filter(Boolean), [businessCurrencies])
  const [dialog, setDialog] = useState(null) // { group } | null
  const [toDeactivate, setToDeactivate] = useState(null)

  const groupsQuery = useQuery({
    queryKey: ['loyalty-groups', businessId],
    queryFn: () => listGroups(businessId),
    enabled: Boolean(businessId),
    staleTime: 60_000,
    retry: false,
    meta: { silent: true },
  })
  const customersQuery = useQuery({
    queryKey: ['loyalty-customers', businessId],
    queryFn: getLoyaltyCustomers,
    enabled: Boolean(businessId),
    staleTime: 60_000,
    retry: false,
    meta: { silent: true },
  })

  const groups = groupsQuery.data || []
  const activeGroups = useMemo(() => groups.filter((g) => g.active !== false), [groups])
  const customers = customersQuery.data?.customers || []

  // Clientes asignables (son un contacto), con su sugerencia de nivel. Los de arriba: primero las
  // sugerencias de subir, luego de bajar, luego el resto por compras recientes.
  const DISPLAY_LIMIT = 80
  const rows = useMemo(() => {
    const list = customers
      .filter((c) => c.contact_id)
      .map((c) => ({ customer: c, ...suggestTier({ spend90: c.spend90, visits90: c.visits90 }, activeGroups, c.loyalty_group_id) }))
    const rank = { up: 0, down: 1, none: 2 }
    return list.sort((a, b) => (rank[a.kind] - rank[b.kind]) || ((b.customer.visits90 || 0) - (a.customer.visits90 || 0)))
  }, [customers, activeGroups])
  const shown = rows.slice(0, DISPLAY_LIMIT)

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['loyalty-groups'] })
    queryClient.invalidateQueries({ queryKey: ['loyalty-customers'] })
    queryClient.invalidateQueries({ queryKey: ['customers'] })
    queryClient.invalidateQueries({ queryKey: ['contacts'] })
    queryClient.invalidateQueries({ queryKey: ['pos-contacts'] })
  }

  const saveMutation = useMutation({
    mutationFn: ({ id, payload }) => (id ? updateGroup(id, payload, businessId) : createGroup(payload, businessId)),
    onSuccess: () => { setDialog(null); refresh() },
    onError: (e) => notify.error(getSupabaseErrorMessage(e)),
  })
  const seedMutation = useMutation({
    mutationFn: () => seedDefaultGroups(businessId),
    onSuccess: () => { notify.success('Grupos sugeridos creados. Edítalos a tu gusto.'); refresh() },
    onError: (e) => notify.error(getSupabaseErrorMessage(e)),
  })
  const deactivateMutation = useMutation({
    mutationFn: (g) => deactivateGroup(g.id, businessId),
    onSuccess: () => { notify.success('Grupo desactivado.'); setToDeactivate(null); refresh() },
    onError: (e) => notify.error(getSupabaseErrorMessage(e)),
  })
  const assignMutation = useMutation({
    mutationFn: ({ contactId, groupId }) => assignGroup({ contactId, groupId, businessId }),
    onSuccess: () => { notify.success('Nivel actualizado.'); refresh() },
    onError: (e) => notify.error(getSupabaseErrorMessage(e)),
  })

  if (groupsQuery.isError && loyaltyErrorKind(groupsQuery.error) === 'missing') {
    return (
      <div className="rounded-md bg-muted/40 px-4 py-8 text-center text-sm text-muted-foreground">
        La fidelización aún no está activa en este negocio. Estará disponible muy pronto.
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Grupos de fidelización</h2>
          {activeGroups.length > 0 && (
            <Button type="button" size="sm" className="gap-1.5" onClick={() => setDialog({ group: null })}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo grupo
            </Button>
          )}
        </div>

        {groupsQuery.isLoading ? (
          <div className="flex h-24 items-center justify-center" role="status" aria-label="Cargando grupos">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        ) : activeGroups.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed px-4 py-10 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
              <Crown className="h-7 w-7 text-primary" aria-hidden="true" />
            </div>
            <div>
              <p className="font-medium">Aún no tienes grupos</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Crea grupos con un descuento para tus mejores clientes. Se aplica al cobrar en el Mostrador.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" className="gap-1.5" onClick={() => seedMutation.mutate()} loading={seedMutation.isPending}>
                <Sparkles className="h-4 w-4" aria-hidden="true" /> Crear grupos sugeridos
              </Button>
              <Button type="button" variant="outline" className="gap-1.5" onClick={() => setDialog({ group: null })}>
                <Plus className="h-4 w-4" aria-hidden="true" /> Crear uno yo
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {activeGroups.map((g) => (
              <GroupCard key={g.id} group={g} onEdit={(gr) => setDialog({ group: gr })} onDeactivate={setToDeactivate} />
            ))}
          </div>
        )}
      </section>

      {activeGroups.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Clientes y su nivel</h2>
          <p className="text-sm text-muted-foreground">
            Asigna un grupo a cada cliente. Las sugerencias (últimos 90 días) son eso, sugerencias: nada cambia sin que lo confirmes.
          </p>
          {customersQuery.isLoading ? (
            <div className="flex h-20 items-center justify-center" role="status" aria-label="Cargando clientes">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
            </div>
          ) : rows.length === 0 ? (
            <div className="rounded-md bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">
              Aún no hay clientes guardados como contacto. Elige un cliente al cobrar en el Mostrador o guárdalo en Contactos.
            </div>
          ) : (
            <div className="space-y-2">
              {shown.map(({ customer, kind, group, current }) => {
                const assigning = assignMutation.isPending && assignMutation.variables?.contactId === customer.contact_id
                return (
                  <div key={customer.key} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <div className="min-w-0 space-y-0.5">
                      <p className="break-words font-medium">{customer.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {spendText(customer.spend90) && `${spendText(customer.spend90)} · `}
                        {customer.visits90 === 1 ? '1 compra' : `${customer.visits90} compras`} en 90 días
                      </p>
                      {kind !== 'none' && (
                        <p className={`flex items-center gap-1 text-xs font-medium ${kind === 'up' ? 'text-success' : 'text-muted-foreground'}`}>
                          {kind === 'up'
                            ? <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            : <ArrowDownRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                          Sugerencia: {current?.name || 'Sin grupo'} → {group?.name || 'Sin grupo'}
                          <button type="button" className="underline underline-offset-2 disabled:opacity-60" disabled={assigning}
                            onClick={() => assignMutation.mutate({ contactId: customer.contact_id, groupId: group?.id || null })}>
                            aplicar
                          </button>
                        </p>
                      )}
                    </div>
                    <div className="border-t pt-3 sm:border-0 sm:pt-0 sm:w-52 sm:shrink-0">
                      <Select
                        value={customer.loyalty_group_id || 'none'}
                        disabled={assigning}
                        onValueChange={(v) => assignMutation.mutate({ contactId: customer.contact_id, groupId: v === 'none' ? null : v })}
                      >
                        <SelectTrigger aria-label={`Grupo de ${customer.name}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Sin grupo</SelectItem>
                          {activeGroups.map((g) => (
                            <SelectItem key={g.id} value={g.id}>{g.name} · {Number(g.discount_pct)} %</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                )
              })}
              {rows.length > shown.length && (
                <p className="text-sm text-muted-foreground">Se muestran los {shown.length} con más actividad reciente.</p>
              )}
            </div>
          )}
        </section>
      )}

      {dialog && (
        <GroupDialog
          key={dialog.group?.id || 'new'}
          open
          group={dialog.group}
          currencies={currencies}
          saving={saveMutation.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(payload) => saveMutation.mutate({ id: dialog.group?.id, payload })}
        />
      )}
      <ConfirmDialog
        open={Boolean(toDeactivate)}
        onOpenChange={(o) => { if (!o) setToDeactivate(null) }}
        title="Desactivar grupo"
        description={`«${toDeactivate?.name}» dejará de aplicar su descuento y de sugerirse. Los clientes que lo tienen quedan sin grupo. No se borra nada de sus ventas.`}
        confirmText="Desactivar"
        tone="destructive"
        loading={deactivateMutation.isPending}
        onConfirm={() => deactivateMutation.mutate(toDeactivate)}
      />
    </div>
  )
}
