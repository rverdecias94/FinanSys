/* eslint-disable react/prop-types */
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Layers, Pencil, Plus, RotateCcw, Trash2, Check, X } from 'lucide-react'
import { toast } from 'sonner'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { useBusiness } from '@/context/BusinessContext'
import { SECTIONS_KEY, useSections } from '@/hooks/useSections'
import { saveSectionsConfig, sectionKeysInUse } from '@/services/sections'
import {
  MAX_SECTIONS, NO_SECTION, NO_SECTION_LABEL, SECTION_CHANNELS, activeSections,
  addSection, reactivateSection, removeSection, renameSection,
} from '@/utils/sections'

const SELECT_CLASS =
  'h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function SectionRow({ section, busy, onRename, onRemove, onReactivate }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(section.name)
  const inactive = section.active === false
  const commit = () => {
    if (draft.trim() && draft.trim() !== section.name) onRename(section.key, draft)
    setEditing(false)
  }
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-lg border p-2">
      {editing ? (
        <Input
          autoFocus aria-label={`Nombre de ${section.name}`} className="h-9 min-w-0 flex-1" maxLength={40}
          value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false) }}
        />
      ) : (
        <span className={`min-w-0 flex-1 truncate px-1 text-sm font-medium ${inactive ? 'text-muted-foreground' : ''}`}>
          {section.name}
          {inactive && <Badge variant="outline" className="ml-2 align-middle">Desactivada</Badge>}
        </span>
      )}
      {editing ? (
        <>
          <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label="Guardar nombre" onClick={commit}>
            <Check className="h-4 w-4" />
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" aria-label="Cancelar" onClick={() => setEditing(false)}>
            <X className="h-4 w-4" />
          </Button>
        </>
      ) : inactive ? (
        <Button type="button" size="sm" variant="outline" className="h-9 shrink-0" disabled={busy} onClick={() => onReactivate(section.key)}>
          <RotateCcw className="mr-1.5 h-4 w-4" /> Reactivar
        </Button>
      ) : (
        <>
          <Button
            type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0" disabled={busy}
            aria-label={`Renombrar ${section.name}`} onClick={() => { setDraft(section.name); setEditing(true) }}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            type="button" size="icon" variant="outline" className="h-9 w-9 shrink-0 text-destructive" disabled={busy}
            aria-label={`Quitar ${section.name}`} onClick={() => onRemove(section.key)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </>
      )}
    </li>
  )
}

export function SectionsPanel() {
  const { isOwner } = useBusiness()
  const cfg = useSections()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  const saveMutation = useMutation({
    mutationFn: (next) => saveSectionsConfig({ businessId: cfg.scope, ...next }),
    onSuccess: (saved) => queryClient.setQueryData([SECTIONS_KEY, cfg.scope], saved),
    onError: (e) => toast.error(e?.message || 'No se pudieron guardar las secciones'),
  })
  const busy = saveMutation.isPending

  // Sin la migración (o para miembros) no se muestra nada nuevo.
  if (!cfg.supported || !isOwner || cfg.isLoading) return null

  const save = (sections, channelSections = cfg.channelSections) =>
    saveMutation.mutateAsync({ sections, channelSections })

  const onAdd = async (e) => {
    e.preventDefault()
    const res = addSection(cfg.sections, name)
    if (res.error) { setError(res.error); return }
    setError('')
    await save(res.sections)
    setName('')
  }
  const onRename = async (key, next) => {
    const res = renameSection(cfg.sections, key, next)
    if (res.error) { toast.error(res.error); return }
    await save(res.sections)
  }
  const onRemove = async (key) => {
    try {
      const used = await sectionKeysInUse(cfg.scope, [key])
      await save(removeSection(cfg.sections, key, used.has(key)))
      if (used.has(key)) toast.info('Esta sección ya tiene movimientos: se desactivó para conservar tus reportes.')
    } catch (e) {
      toast.error(e?.message || 'No se pudo quitar la sección')
    }
  }
  const onReactivate = (key) => save(reactivateSection(cfg.sections, key))
  const onChannel = (channel, value) =>
    save(cfg.sections, { ...cfg.channelSections, [channel]: value === NO_SECTION ? null : value })

  const active = activeSections(cfg.sections)

  return (
    <Card id="secciones-reporte">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Layers className="h-5 w-5 text-primary" aria-hidden /> Secciones del negocio
        </CardTitle>
        <CardDescription>
          Opcional. Sirven para ver cuánto ganas en cada parte de tu negocio (por ejemplo Cafetería o Tienda).
          Son solo una etiqueta de reporte: no crean cajas ni cambian saldos.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {cfg.sections.length > 0 && (
          <ul className="space-y-2" aria-label="Secciones">
            {cfg.sections.map((s) => (
              <SectionRow
                key={s.key} section={s} busy={busy}
                onRename={onRename} onRemove={onRemove} onReactivate={onReactivate}
              />
            ))}
          </ul>
        )}

        {cfg.sections.length < MAX_SECTIONS && (
          <form onSubmit={onAdd} className="space-y-1.5">
            <Label htmlFor="new-section">Nueva sección</Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id="new-section" className="h-11 min-w-0 flex-1" maxLength={40} placeholder="Ej: Cafetería"
                value={name} onChange={(e) => { setName(e.target.value); setError('') }} aria-invalid={!!error}
              />
              <Button type="submit" className="h-11 w-full sm:w-auto" disabled={busy}>
                <Plus className="mr-1.5 h-4 w-4" /> Agregar
              </Button>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </form>
        )}

        {active.length > 0 && (
          <div className="space-y-3 border-t pt-4">
            <div>
              <h4 className="text-sm font-semibold">Sección de cada canal de venta</h4>
              <p className="text-xs text-muted-foreground">
                Las ventas del canal se etiquetan solas con esta sección. En los movimientos manuales la eliges tú.
              </p>
            </div>
            {SECTION_CHANNELS.map((ch) => (
              <div key={ch.key} className="grid min-w-0 grid-cols-1 items-center gap-1.5 sm:grid-cols-[10rem_1fr] sm:gap-3">
                <Label htmlFor={`section-${ch.key}`} className="font-normal text-muted-foreground">{ch.label}</Label>
                <select
                  id={`section-${ch.key}`} className={SELECT_CLASS} disabled={busy}
                  value={cfg.channelSections[ch.key] || NO_SECTION}
                  onChange={(e) => onChannel(ch.key, e.target.value)}
                >
                  <option value={NO_SECTION}>{NO_SECTION_LABEL}</option>
                  {active.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                </select>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
