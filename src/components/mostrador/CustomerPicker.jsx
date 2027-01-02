/* eslint-disable react/prop-types */
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Search, UserPlus, UserRound, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import PhoneCuInput from '@/components/common/PhoneCuInput'
import { createContact, listContacts } from '@/services/contacts'
import { searchStoreBuyersByName, searchStoreBuyersByPhone } from '@/services/customers'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { isNetworkError } from '@/offline/isNetworkError'
import { isValidLocalPhone, localDigits, phoneKey, toStoredPhone } from '@/utils/phoneCu'

const MAX_RESULTS = 6
const onlyDigits = (v) => String(v || '').replace(/\D/g, '')
// «5555 1234» o «+53 5555…» busca por teléfono; cualquier letra, por nombre.
const isPhoneSearch = (term) => /^[\d\s()+-]+$/.test(term) && onlyDigits(term).length >= 4
const toCustomer = (c) => ({ id: c.id, name: c.name, phone: c.phone || '', loyalty_group_id: c.loyalty_group_id || null })

async function searchByPhone({ businessId, term, kind }) {
  const { data } = await listContacts({ userId: businessId, businessId, phone: term, kind, pageSize: 50 })
  return data
}

function NewCustomerForm({ businessId, initial, onCreated, onCancel }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(initial.name)
  const [phone, setPhone] = useState(initial.phone)
  const [touched, setTouched] = useState(false)
  const nameError = name.trim().length < 2 ? 'Escribe su nombre' : ''
  const phoneError = phone && !isValidLocalPhone(phone) ? 'El teléfono lleva 8 números' : ''

  const mutation = useMutation({
    mutationFn: async () => {
      const stored = toStoredPhone(phone)
      if (stored) {
        const found = await searchByPhone({ businessId, term: phone, kind: 'all' }).catch((e) => {
          if (!isNetworkError(e)) notify.error(getSupabaseErrorMessage(e))
          throw e
        })
        const same = found.find((c) => phoneKey(c.phone) === phoneKey(stored))
        if (same) return { contact: same, existing: true }
      }
      const contact = await createContact({ name: name.trim(), kind: 'cliente', phone: stored || null }, businessId, businessId)
      return { contact, existing: false }
    },
    meta: { silentError: true },
    onSuccess: ({ contact, existing }) => {
      if (existing) notify.info(`Ese teléfono ya es de ${contact.name}. Se usó ese contacto.`)
      queryClient.invalidateQueries({ queryKey: ['contacts'] })
      queryClient.invalidateQueries({ queryKey: ['pos-contacts'] })
      onCreated(toCustomer(contact))
    },
    // createContact ya avisa de sus errores, salvo los de red.
    onError: (e) => { if (isNetworkError(e)) notify.error('Sin conexión: no se pudo guardar el cliente.') },
  })

  const save = () => {
    setTouched(true)
    if (!nameError && !phoneError && !mutation.isPending) mutation.mutate()
  }
  const onKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save() }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-card p-3" role="group" aria-label="Nuevo cliente">
      <div className="space-y-1.5">
        <Label htmlFor="pos-new-name" className="text-xs">Nombre</Label>
        <Input
          id="pos-new-name" value={name} maxLength={120} autoComplete="off" autoFocus
          onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown}
          aria-invalid={(touched && Boolean(nameError)) || undefined}
        />
        {touched && nameError && <p className="text-xs text-destructive">{nameError}</p>}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pos-new-phone" className="text-xs">Teléfono (recomendado)</Label>
        <PhoneCuInput
          id="pos-new-phone" value={phone} onChange={setPhone} onKeyDown={onKeyDown}
          invalid={touched && Boolean(phoneError)}
          wrapperClassName="rounded-lg border-input bg-muted/40 coarse:h-11"
        />
        {touched && phoneError
          ? <p className="text-xs text-destructive">{phoneError}</p>
          : <p className="text-xs text-muted-foreground">Con él se reconoce a la misma persona si también compra por la web.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onCancel} disabled={mutation.isPending}>Cancelar</Button>
        <Button type="button" size="sm" onClick={save} loading={mutation.isPending}>Guardar</Button>
      </div>
    </div>
  )
}

/** Cliente opcional del ticket: busca en Contactos por nombre o teléfono y, si no está, lo crea ahí mismo. */
export default function CustomerPicker({ businessId, customer, onChange, canCreate = false }) {
  const [term, setTerm] = useState('')
  const [debounced, setDebounced] = useState('')
  const [creating, setCreating] = useState(null)

  useEffect(() => {
    const t = setTimeout(() => setDebounced(term.trim()), 250)
    return () => clearTimeout(t)
  }, [term])

  const contactsQuery = useQuery({
    queryKey: ['pos-contacts', businessId, debounced, canCreate],
    queryFn: async () => {
      if (isPhoneSearch(debounced)) {
        const data = await searchByPhone({ businessId, term: debounced, kind: 'cliente' })
        const digits = onlyDigits(debounced)
        const matches = data.filter((c) => onlyDigits(c.phone).includes(digits))
        // También quien compró por la tienda y aún no es contacto (solo si se pueden crear clientes;
        // al elegirlo se abre «Nuevo cliente» precargado para guardarlo y poder enlazarlo a la venta).
        let fromStore = []
        if (canCreate) {
          const keys = new Set(matches.map((c) => phoneKey(c.phone)).filter(Boolean))
          const buyers = await searchStoreBuyersByPhone({ phone: debounced }).catch(() => [])
          fromStore = buyers.filter((b) => { const k = phoneKey(b.phone); return k && !keys.has(k) })
        }
        return { data: [...matches, ...fromStore].slice(0, MAX_RESULTS) }
      }
      // Búsqueda por nombre: contactos + quien compró por la tienda con ese nombre.
      const res = await listContacts({ userId: businessId, businessId, search: debounced, kind: 'cliente', pageSize: MAX_RESULTS })
      if (!canCreate) return res
      const keys = new Set(res.data.map((c) => phoneKey(c.phone)).filter(Boolean))
      const names = new Set(res.data.map((c) => String(c.name || '').trim().toLowerCase()))
      const buyers = await searchStoreBuyersByName({ name: debounced }).catch(() => [])
      const fromStore = buyers.filter((b) => {
        const k = phoneKey(b.phone)
        return k ? !keys.has(k) : !names.has(String(b.name || '').trim().toLowerCase())
      })
      return { data: [...res.data, ...fromStore].slice(0, MAX_RESULTS) }
    },
    enabled: Boolean(businessId && debounced),
    staleTime: 30_000,
  })
  const results = contactsQuery.data?.data || []

  const pick = (next) => {
    onChange(next)
    setTerm('')
    setDebounced('')
    setCreating(null)
  }

  if (customer) {
    return (
      <div className="flex min-h-10 items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate">{customer.name}</span>
        </span>
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Quitar cliente"
          className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    )
  }

  if (creating && canCreate) {
    return (
      <NewCustomerForm businessId={businessId} initial={creating} onCreated={pick} onCancel={() => setCreating(null)} />
    )
  }

  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          id="pos-customer"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Nombre o teléfono…"
          className="pl-9"
          autoComplete="off"
        />
      </div>
      {debounced && (
        <div className="overflow-hidden rounded-lg border bg-card">
          {contactsQuery.isLoading ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Buscando…</p>
          ) : results.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Sin resultados. Puedes dejarlo vacío.</p>
          ) : (
            <ul className="max-h-44 divide-y overflow-y-auto">
              {results.map((c) => (
                <li key={c.id ?? `store-${phoneKey(c.phone) || c.phone}`}>
                  <button
                    type="button"
                    onClick={() => c.fromStore
                      ? setCreating({ name: c.name, phone: localDigits(c.phone) })
                      : pick(toCustomer(c))}
                    className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60"
                  >
                    <UserRound className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="block truncate">{c.name}</span>
                      {c.fromStore && (
                        <span className="block truncate text-xs text-muted-foreground">
                          Compró en la tienda · guárdalo como cliente
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {canCreate && (
        <Button
          type="button" variant="ghost" size="sm" className="w-full gap-1.5"
          onClick={() => setCreating(isPhoneSearch(term.trim())
            ? { name: '', phone: localDigits(term) }
            : { name: term.trim(), phone: '' })}
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Nuevo cliente
        </Button>
      )}
    </div>
  )
}
