import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Plus, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { listStoreZones, saveStoreZone, deleteStoreZone, deleteStoreZonesByMunicipio, toggleStoreZonesMunicipio } from '@/services/store'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'

export default function ZonesEditor({ businessId, currencyCodes }) {
  const queryClient = useQueryClient()
  const zonesKey = ['store-zones', businessId]
  const zonesQuery = useQuery({
    queryKey: zonesKey,
    queryFn: () => listStoreZones(businessId),
    enabled: Boolean(businessId),
  })
  const zones = useMemo(() => zonesQuery.data || [], [zonesQuery.data])
  const defaultCurrency = currencyCodes[0] || 'CUP'

  // Group flat list by municipio for display
  const grouped = useMemo(() => {
    const map = new Map()
    for (const z of zones) {
      if (!map.has(z.municipio)) map.set(z.municipio, [])
      map.get(z.municipio).push(z)
    }
    return [...map.entries()].map(([municipio, zoneList]) => ({ municipio, zoneList }))
  }, [zones])

  const invalidate = () => queryClient.invalidateQueries({ queryKey: zonesKey })

  const saveZoneMutation = useMutation({
    mutationFn: (vars) => saveStoreZone({ businessId, ...vars }),
    onSuccess: () => { invalidate(); notify.success('Zona guardada') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const deleteZoneMutation = useMutation({
    mutationFn: (id) => deleteStoreZone(id),
    onSuccess: () => { invalidate(); notify.success('Zona eliminada') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const deleteMunicipioMutation = useMutation({
    mutationFn: (mun) => deleteStoreZonesByMunicipio(businessId, mun),
    onSuccess: () => { invalidate(); notify.success('Municipio eliminado') },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })
  const toggleMunicipioMutation = useMutation({
    mutationFn: ({ municipio, active }) => toggleStoreZonesMunicipio(businessId, municipio, active),
    onSuccess: () => invalidate(),
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const saving = saveZoneMutation.isPending

  // Add zone to existing municipio (inline expand)
  const [expandAdd, setExpandAdd] = useState(null)
  const [addZona, setAddZona] = useState('')
  const [addFee, setAddFee] = useState('')
  const [addCurrency, setAddCurrency] = useState(defaultCurrency)
  const startAddTo = (mun) => { setExpandAdd(mun); setAddZona(''); setAddFee(''); setAddCurrency(defaultCurrency) }
  const submitAddZone = async (mun) => {
    try {
      await saveZoneMutation.mutateAsync({ municipio: mun, zona: addZona, fee: addFee, currency: addCurrency })
      setExpandAdd(null)
    } catch {}
  }

  // Inline edit zone fee/currency (click on zone chip)
  const [editId, setEditId] = useState(null)
  const [editFee, setEditFee] = useState('')
  const [editCurrency, setEditCurrency] = useState('')
  const startEdit = (zone) => { setEditId(zone.id); setEditFee(String(zone.fee)); setEditCurrency(zone.currency) }
  const submitEdit = async (zone) => {
    try {
      await saveZoneMutation.mutateAsync({
        id: zone.id, municipio: zone.municipio, zona: zone.zona,
        fee: editFee, currency: editCurrency, active: zone.active,
      })
      setEditId(null)
    } catch {}
  }

  // New municipio form
  const [newMunicipio, setNewMunicipio] = useState('')
  const [newMode, setNewMode] = useState('flat') // 'flat' | 'zones'
  const [newFlatFee, setNewFlatFee] = useState('')
  const [newFlatCurrency, setNewFlatCurrency] = useState(defaultCurrency)
  const [newZoneRows, setNewZoneRows] = useState([{ zona: '', fee: '', currency: defaultCurrency }])
  const addZoneRow = () => setNewZoneRows((r) => [...r, { zona: '', fee: '', currency: defaultCurrency }])
  const removeZoneRow = (i) => setNewZoneRows((r) => r.filter((_, idx) => idx !== i))
  const updateZoneRow = (i, patch) => setNewZoneRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)))

  const canAddMunicipio = newMunicipio.trim() && (
    newMode === 'flat'
      ? newFlatFee !== ''
      : newZoneRows.some((r) => r.zona.trim() && r.fee !== '')
  )

  const submitNewMunicipio = async () => {
    if (!canAddMunicipio) return
    try {
      if (newMode === 'flat') {
        await saveZoneMutation.mutateAsync({
          municipio: newMunicipio.trim(), zona: 'General', fee: newFlatFee, currency: newFlatCurrency,
        })
      } else {
        const valid = newZoneRows.filter((r) => r.zona.trim() && r.fee !== '')
        for (const row of valid) {
          await saveZoneMutation.mutateAsync({
            municipio: newMunicipio.trim(), zona: row.zona.trim(), fee: row.fee, currency: row.currency,
          })
        }
      }
      setNewMunicipio('')
      setNewFlatFee('')
      setNewZoneRows([{ zona: '', fee: '', currency: defaultCurrency }])
    } catch {}
  }

  if (zonesQuery.isLoading) {
    return <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" /></div>
  }

  return (
    <div className="space-y-3">
      {/* Grouped list */}
      {grouped.length > 0 && (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {grouped.map(({ municipio, zoneList }) => {
            const allActive = zoneList.every((z) => z.active)
            return (
              <li key={municipio} className="space-y-2 p-3 sm:p-4">
                {/* Municipio header */}
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold">{municipio}</p>
                  <button
                    type="button"
                    onClick={() => startAddTo(municipio)}
                    className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/70"
                    aria-label={`Añadir zona a ${municipio}`}
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />Zona
                  </button>
                  <Switch
                    checked={allActive}
                    onCheckedChange={(v) => toggleMunicipioMutation.mutate({ municipio, active: v })}
                    aria-label={`${municipio} activo`}
                  />
                  <Button
                    type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-destructive"
                    onClick={() => deleteMunicipioMutation.mutate(municipio)}
                    aria-label={`Eliminar municipio ${municipio}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {/* Zone chips */}
                <div className="flex flex-wrap gap-1.5 pl-0.5">
                  {zoneList.map((zone) =>
                    editId === zone.id ? (
                      /* Editing this zone */
                      <div key={zone.id} className="flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {zone.zona === 'General' ? 'Tarifa única' : zone.zona}:
                        </span>
                        <input
                          type="number" inputMode="decimal" min="0" step="0.01"
                          value={editFee}
                          onChange={(e) => setEditFee(e.target.value)}
                          className="h-5 w-16 rounded border bg-background px-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                          aria-label="Precio"
                        />
                        <select
                          value={editCurrency}
                          onChange={(e) => setEditCurrency(e.target.value)}
                          className="h-5 rounded border bg-background px-1 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                        >
                          {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                        <button type="button" onClick={() => submitEdit(zone)} disabled={saving}
                          className="text-primary hover:text-primary/80 disabled:opacity-50" aria-label="Guardar">
                          <Check className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => setEditId(null)}
                          className="text-muted-foreground hover:text-foreground" aria-label="Cancelar">
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      /* Zone chip — click to edit, × to delete */
                      <button
                        key={zone.id}
                        type="button"
                        onClick={() => startEdit(zone)}
                        className={`group inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:bg-muted ${!zone.active ? 'opacity-45' : ''}`}
                        aria-label={`Editar zona ${zone.zona === 'General' ? 'tarifa única' : zone.zona}`}
                      >
                        <span className="font-medium">{zone.zona === 'General' ? 'Tarifa única' : zone.zona}</span>
                        <span className="text-muted-foreground">{formatCatalogPrice(zone.fee, zone.currency)}</span>
                        <span
                          role="button"
                          aria-label={`Eliminar zona ${zone.zona}`}
                          onClick={(e) => { e.stopPropagation(); deleteZoneMutation.mutate(zone.id) }}
                          className="cursor-pointer text-muted-foreground/50 transition-colors hover:text-destructive"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </button>
                    )
                  )}
                </div>

                {/* Inline add-zone form */}
                {expandAdd === municipio && (
                  <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-muted/20 p-2">
                    <div className="min-w-28 flex-1">
                      <Input
                        placeholder="Zona / reparto" value={addZona}
                        onChange={(e) => setAddZona(e.target.value)}
                        className="h-8 text-sm" aria-label="Zona"
                      />
                    </div>
                    <Input
                      type="number" inputMode="decimal" min="0" step="0.01"
                      placeholder="Precio" value={addFee}
                      onChange={(e) => setAddFee(e.target.value)}
                      className="h-8 w-24 text-sm" aria-label="Precio"
                    />
                    <select
                      value={addCurrency} onChange={(e) => setAddCurrency(e.target.value)}
                      className="h-8 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" className="h-8"
                        disabled={saving || !addZona.trim() || addFee === ''}
                        onClick={() => submitAddZone(municipio)}>
                        Añadir
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="h-8" onClick={() => setExpandAdd(null)}>
                        Cancelar
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {grouped.length === 0 && (
        <p className="rounded-lg bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Sin zonas. El cliente verá "a consultar" y lo coordinas por WhatsApp.
        </p>
      )}

      {/* Add new municipio */}
      <div className="space-y-3 rounded-xl border border-dashed p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Añadir municipio</p>
        <Input
          placeholder="Nombre del municipio" value={newMunicipio}
          onChange={(e) => setNewMunicipio(e.target.value)}
          className="h-9" aria-label="Municipio"
        />

        {/* Mode toggle */}
        <div className="flex gap-1 rounded-lg bg-muted p-1">
          {[{ key: 'flat', label: 'Precio único' }, { key: 'zones', label: 'Por zonas' }].map(({ key, label }) => (
            <button
              key={key} type="button" onClick={() => setNewMode(key)}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                newMode === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {newMode === 'flat' ? (
          <div className="flex gap-2">
            <Input
              type="number" inputMode="decimal" min="0" step="0.01"
              placeholder="Precio" value={newFlatFee}
              onChange={(e) => setNewFlatFee(e.target.value)}
              className="h-9 flex-1" aria-label="Precio único para todo el municipio"
            />
            <select
              value={newFlatCurrency} onChange={(e) => setNewFlatCurrency(e.target.value)}
              className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label="Moneda"
            >
              {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        ) : (
          <div className="space-y-2">
            {newZoneRows.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input
                  placeholder="Zona / reparto" value={row.zona}
                  onChange={(e) => updateZoneRow(i, { zona: e.target.value })}
                  className="h-9 min-w-28 flex-1" aria-label={`Zona ${i + 1}`}
                />
                <Input
                  type="number" inputMode="decimal" min="0" step="0.01"
                  placeholder="Precio" value={row.fee}
                  onChange={(e) => updateZoneRow(i, { fee: e.target.value })}
                  className="h-9 w-24" aria-label={`Precio zona ${i + 1}`}
                />
                <select
                  value={row.currency} onChange={(e) => updateZoneRow(i, { currency: e.target.value })}
                  className="h-9 rounded-md border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  {currencyCodes.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {newZoneRows.length > 1 && (
                  <Button type="button" variant="ghost" size="icon" className="h-9 w-9 text-muted-foreground" onClick={() => removeZoneRow(i)}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                )}
              </div>
            ))}
            <Button type="button" variant="ghost" size="sm" className="gap-1 text-xs text-muted-foreground" onClick={addZoneRow}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />Añadir otra zona
            </Button>
          </div>
        )}

        <div className="flex justify-end">
          <Button type="button" size="sm" className="gap-1.5" disabled={!canAddMunicipio || saving} onClick={submitNewMunicipio}>
            <Plus className="h-4 w-4" aria-hidden="true" />Añadir municipio
          </Button>
        </div>
      </div>
    </div>
  )
}
