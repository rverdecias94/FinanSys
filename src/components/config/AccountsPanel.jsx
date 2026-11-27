/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet, Plus } from 'lucide-react'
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
import { createAccount, listAccounts, setAccountActive } from '@/services/accounts'
import { toast } from 'sonner'

const TYPE_LABEL = { cash: 'Efectivo', bank: 'Banco' }

export function AccountsPanel() {
  const { session } = useSession()
  const { businessId, isOwner } = useBusiness()
  const { businessCurrencies, formatCurrency } = useCurrency()
  const queryClient = useQueryClient()
  const userId = session?.user?.id

  const [name, setName] = useState('')
  const [type, setType] = useState('cash')
  const [currency, setCurrency] = useState('')

  const defaultCode = useMemo(
    () => businessCurrencies.find((c) => c.is_default)?.code || businessCurrencies[0]?.code || '',
    [businessCurrencies],
  )

  const accountsQuery = useQuery({
    queryKey: ['accounts', businessId || userId, 'all'],
    queryFn: () => listAccounts({ userId, businessId, activeOnly: false }),
    enabled: !!userId && !!businessId,
  })

  const createMutation = useMutation({
    mutationFn: () =>
      createAccount(
        {
          name,
          type,
          currency_code: currency || defaultCode,
          opening_balance: 0,
        },
        userId,
        businessId,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['accounts'] })
      toast.success('Cuenta creada')
      setName('')
      setType('cash')
    },
    onError: (err) => toast.error(err?.message || 'No se pudo crear la cuenta'),
  })

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_active }) => setAccountActive(id, is_active, userId, businessId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['accounts'] }),
    onError: () => toast.error('No se pudo actualizar la cuenta'),
  })

  const accounts = accountsQuery.data || []

  return (
    <Card>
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
          <ul className="divide-y rounded-md border">
            {accounts.map((a) => (
              <li
                key={a.id}
                className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.name}</span>
                    <Badge variant="outline">{TYPE_LABEL[a.type] || a.type}</Badge>
                    <Badge variant="secondary">{a.currency_code}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Apertura: {formatCurrency(a.opening_balance, a.currency_code)}
                  </p>
                </div>
                {isOwner && (
                  <div className="flex h-11 items-center gap-2">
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
            ))}
          </ul>
        )}

        {isOwner && (
          <div className="grid gap-3 rounded-md border p-3">
            <p className="text-sm font-medium">Nueva caja o banco</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-1.5 sm:col-span-1">
                <Label htmlFor="acc-name">Nombre</Label>
                <Input
                  id="acc-name"
                  className="h-11"
                  placeholder="Caja tienda"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Tipo</Label>
                <Select value={type} onValueChange={setType}>
                  <SelectTrigger className="h-11">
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
                  <SelectTrigger className="h-11">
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
            </div>
            <Button
              className="h-11 w-full sm:w-auto"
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
    </Card>
  )
}
