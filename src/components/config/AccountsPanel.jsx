/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet, Plus, Pencil, Trash2, Lock } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import {
  createAccount, deleteAccount, listAccountBalancesWithTransfers, listAccounts, setAccountActive,
  supportsBoxGroup, updateAccount,
} from '@/services/accounts'
import { existingBoxGroups, groupAccounts, hasBoxGroupColumn } from '@/utils/accountBalances'
import { AccountsWizard } from '@/components/config/AccountsWizard'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { toast } from 'sonner'

const HINT_KEY = 'gestia:box-group-hint-dismissed'
const TYPE_LABEL = { cash: 'Efectivo', bank: 'Banco' }
// «Efectivo {moneda}»: la caja a la que las ventas recurren por nombre si no hay otra configurada.
const isAutoCash = (a) => a.name === `Efectivo ${a.currency_code}`

/** Candado en lugar de «Eliminar»; tocar o pasar el cursor explica por qué. */
function LockedDelete() {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button
          type="button" variant="outline" size="icon"
          className="h-9 w-9 text-muted-foreground"
          aria-label="Caja protegida: no se puede eliminar"
          onClick={() => setOpen((v) => !v)}
        >
          <Lock className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[240px]">
        Caja automática de efectivo: las ventas recurren a ella por su nombre, por eso no se elimina. Puedes desactivarla con el interruptor.
      </TooltipContent>
    </Tooltip>
  )
}

export function AccountsPanel() {
  const { session } = useSession()
  const { businessId, isOwner } = useBusiness()
  const { businessCurrencies, formatCurrency } = useCurrency()
  const queryClient = useQueryClient()
  const userId = session?.user?.id

  const [name, setName] = useState('')
  const [type, setType] = useState('cash')
  const [currency, setCurrency] = useState('')
  const [boxGroup, setBoxGroup] = useState('')
  const [editing, setEditing] = useState(null) // { id, name, box_group }
  const [hintDismissed, setHintDismissed] = useState(() => {
    try { return localStorage.getItem(HINT_KEY) === '1' } catch { return false }
  })
  const [deleteTarget, setDeleteTarget] = useState(null)

  const defaultCode = useMemo(
    () => businessCurrencies.find((c) => c.is_default)?.code || businessCurrencies[0]?.code || '',
    [businessCurrencies],
  )

  const accountsQuery = useQuery({
    queryKey: ['accounts', businessId || userId, 'all'],
    queryFn: () => listAccounts({ userId, businessId, activeOnly: false }),
    enabled: !!userId && !!businessId,
  })

  // Saldos (solo cuentas activas) para los chips por moneda de cada caja agrupada.
  const balancesQuery = useQuery({
    queryKey: ['accounts', 'balances', businessId || userId],
    queryFn: () => listAccountBalancesWithTransfers({ userId, businessId }),
    enabled: !!userId && !!businessId,
    staleTime: 15_000,
  })

  // ¿Existe accounts.box_group? Con cuentas se deduce de las filas; sin ellas, se sondea.
  const probeQuery = useQuery({
    queryKey: ['accounts-box-group-support'],
    queryFn: supportsBoxGroup,
    enabled: !!userId && !!businessId && !(accountsQuery.data || []).length,
    staleTime: Infinity,
  })

  const createMutation = useMutation({
    mutationFn: () =>
      createAccount(
        {
          name,
          type,
          currency_code: currency || defaultCode,
          opening_balance: 0,
          ...(supported && boxGroup.trim() ? { box_group: boxGroup } : {}),
        },
        userId,
        businessId,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      toast.success('Cuenta creada')
      setName('')
      setType('cash')
      setBoxGroup('')
    },
    meta: { silentError: true },
    onError: (err) => toast.error(err?.message || 'No se pudo crear la cuenta'),
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }) => setAccountActive(id, is_active, userId, businessId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
    meta: { silentError: true },
    onError: () => toast.error('No se pudo actualizar la cuenta'),
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, name: newName, box_group }) =>
      updateAccount(id, { name: newName, ...(supported ? { box_group } : {}) }, userId, businessId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      setEditing(null)
    },
    meta: { silentError: true },
    onError: (err) => toast.error(err?.code === '23505' ? 'Ya existe una caja con ese nombre en esa moneda' : (err?.message || 'No se pudo renombrar')),
  })

  const deleteMutation = useMutation({
    mutationFn: (id) => deleteAccount(id, userId, businessId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      setDeleteTarget(null)
    },
    meta: { silentError: true },
    onError: (err) => { setDeleteTarget(null); toast.error(err?.message || 'No se pudo eliminar la caja') },
  })

  const accounts = accountsQuery.data || []
  const supported = accounts.length ? hasBoxGroupColumn(accounts) : probeQuery.data === true
  const balanceById = useMemo(
    () => new Map((balancesQuery.data || []).map((r) => [String(r.id), r.balance])),
    [balancesQuery.data],
  )
  const entries = useMemo(
    () => groupAccounts(accounts.map((a) => ({ ...a, balance: balanceById.get(String(a.id)) ?? 0 }))),
    [accounts, balanceById],
  )
  const groups = entries.filter((e) => e.grouped)
  const looseAccounts = entries.filter((e) => !e.grouped).map((e) => e.accounts[0])
  const groupNames = useMemo(() => existingBoxGroups(accounts), [accounts])
  const currencyCodes = useMemo(() => businessCurrencies.map((c) => c.code), [businessCurrencies])
  // Negocio nuevo = solo tiene las «Efectivo {moneda}» automáticas.
  const looksNew = accounts.every(isAutoCash)
  const showHint =
    supported && isOwner && !hintDismissed && groups.length === 0 && !looksNew &&
    accounts.length >= 2 && new Set(accounts.map((a) => a.currency_code)).size >= 2

  const dismissHint = () => {
    setHintDismissed(true)
    try { localStorage.setItem(HINT_KEY, '1') } catch { /* sin almacenamiento */ }
  }

  const renderRow = (a) => (
    <li
      key={a.id}
                className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  {editing?.id === a.id ? (
                    <form
                      className="flex flex-col gap-2 sm:flex-row sm:items-center"
                      onSubmit={(e) => { e.preventDefault(); if (editing.name.trim()) renameMutation.mutate(editing) }}
                    >
                      <Input
                        autoFocus aria-label="Nombre de la caja" maxLength={60}
                        className="sm:max-w-xs"
                        value={editing.name}
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                      />
                      {supported && (
                        <Input
                          aria-label="Pertenece a caja" placeholder="Pertenece a caja…" maxLength={60}
                          list="box-group-options" className="sm:max-w-xs"
                          value={editing.box_group}
                          onChange={(e) => setEditing({ ...editing, box_group: e.target.value })}
                        />
                      )}
                      <div className="flex gap-2">
                        <Button type="submit" loading={renameMutation.isPending} disabled={!editing.name.trim()}>
                          Guardar
                        </Button>
                        <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                          Cancelar
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{a.name}</span>
                      <Badge variant="outline">{TYPE_LABEL[a.type] || a.type}</Badge>
                      <Badge variant="secondary">{a.currency_code}</Badge>
                    </div>
                  )}
                  {editing?.id === a.id && isAutoCash(a) && (
                    <p className="mt-1 text-xs text-warning">
                      Es la caja automática de las ventas. Si cambias el nombre, elige esta caja en Sitio Web → Ajustes → Cajas por moneda para que las ventas sigan entrando aquí.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Apertura: {formatCurrency(a.opening_balance, a.currency_code)}
                  </p>
                </div>
                {isOwner && (
                  <div className="flex h-11 items-center gap-2">
                    <Button
                      type="button" variant="outline" size="icon" className="h-9 w-9"
                      aria-label={`Editar ${a.name}`}
                      onClick={() => setEditing({ id: a.id, name: a.name, box_group: a.box_group || '' })}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {isAutoCash(a) ? (
                      <LockedDelete />
                    ) : (
                      <Button
                        type="button" variant="outline" size="icon" className="h-9 w-9 text-destructive"
                        aria-label={`Eliminar ${a.name}`}
                        onClick={() => setDeleteTarget(a)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                    <Label htmlFor={`acc-active-${a.id}`} className="text-xs text-muted-foreground">
                      Activa
                    </Label>
                    <Switch
                      id={`acc-active-${a.id}`}
                      checked={a.is_active !== false}
                      disabled={toggleMutation.isPending}
                      onCheckedChange={(v) =>
                        toggleMutation.mutate({ id: a.id, is_active: v === true })
                      }
                    />
                  </div>
                )}
              </li>
  )

  return (
    <Card id="cuentas-caja">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Wallet className="h-5 w-5" />
          Cuentas de caja
        </CardTitle>
        <CardDescription>
          Separa el dinero por caja o banco (ej. Efectivo tienda vs casa). El total del negocio por
          moneda no cambia.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {accountsQuery.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay cuentas. Al activar monedas se crea «Efectivo» automáticamente; o crea una
            abajo.
          </p>
        ) : (
          <div className="space-y-3">
            {groups.map((g) => (
              <section key={g.key} className="overflow-hidden rounded-md border" aria-label={`Caja ${g.name}`}>
                <div className="flex flex-col gap-1.5 bg-muted/30 px-3 py-2">
                  <p className="truncate text-sm font-semibold">{g.name}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {g.byCurrency.length === 0 ? (
                      <span className="text-xs text-muted-foreground">Sin cuentas activas</span>
                    ) : g.byCurrency.map((c) => (
                      <span
                        key={c.currency}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-background px-2 py-1 text-xs"
                      >
                        <span className="font-semibold text-muted-foreground">{c.currency}</span>
                        <span className="font-semibold tabular-nums">{formatCurrency(c.balance, c.currency)}</span>
                      </span>
                    ))}
                  </div>
                </div>
                <ul className="divide-y border-t">{g.accounts.map(renderRow)}</ul>
              </section>
            ))}
            {looseAccounts.length > 0 && (
              <ul className="divide-y rounded-md border">{looseAccounts.map(renderRow)}</ul>
            )}
          </div>
        )}

        {showHint && (
          <div className="flex items-start justify-between gap-3 rounded-md border border-dashed bg-muted/30 p-3 text-xs text-muted-foreground">
            <p>
              ¿Guardas varias monedas en el mismo cajón? Puedes agruparlas en una sola caja con el lápiz
              (campo «Pertenece a caja») o con el asistente. Es opcional: tus cajas actuales no cambian.
            </p>
            <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-xs" onClick={dismissHint}>
              Entendido
            </Button>
          </div>
        )}

        {isOwner && supported && (
          <AccountsWizard
            key={`${looksNew}-${accountsQuery.isLoading}`}
            existing={accounts}
            currencyCodes={currencyCodes}
            userId={userId}
            businessId={businessId}
            defaultOpen={looksNew && !accountsQuery.isLoading}
          />
        )}

        {isOwner && (
          <div className="grid gap-3 rounded-md border p-3">
            <p className="text-sm font-medium">Nueva caja o banco</p>
            <datalist id="box-group-options">
              {groupNames.map((g) => <option key={g} value={g} />)}
            </datalist>
            <div className={supported ? 'grid gap-3 sm:grid-cols-2' : 'grid gap-3 sm:grid-cols-3'}>
              <div className="grid gap-1.5 sm:col-span-1">
                <Label htmlFor="acc-name">Nombre</Label>
                <Input
                  id="acc-name"
                  
                  placeholder="Caja tienda"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Tipo</Label>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Efectivo</SelectItem>
                    <SelectItem value="bank">Banco</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>Moneda</Label>
                <Select
                  value={currency || defaultCode}
                  onValueChange={setCurrency}
                >
                  <SelectTrigger >
                    <SelectValue placeholder="Moneda" />
                  </SelectTrigger>
                  <SelectContent>
                    {businessCurrencies.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {supported && (
                <div className="grid gap-1.5">
                  <Label htmlFor="acc-group">Pertenece a caja (opcional)</Label>
                  <Input
                    id="acc-group" list="box-group-options" maxLength={60}
                    placeholder="Caja Principal"
                    value={boxGroup}
                    onChange={(e) => setBoxGroup(e.target.value)}
                  />
                </div>
              )}
            </div>
            <Button
              className="w-full sm:w-auto"
              disabled={!name.trim() || createMutation.isPending || !businessCurrencies.length}
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              <Plus className="h-4 w-4" />
              Crear cuenta
            </Button>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(v) => { if (!v) setDeleteTarget(null) }}
        title="¿Eliminar caja?"
        description={deleteTarget ? `Se eliminará «${deleteTarget.name}». Solo se puede si nunca tuvo movimientos; si ya los tiene, desactívala.` : ''}
        confirmText="Eliminar"
        tone="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate(deleteTarget?.id)}
      />
    </Card>
  )
}
