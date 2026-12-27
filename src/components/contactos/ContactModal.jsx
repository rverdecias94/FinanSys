import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { contactSchema, validateForm } from '@/utils/formSchemas'
import { normalizeWebsite, safeWebsiteHref } from '@/utils/contactFields'

const Req = () => <span className="text-destructive" aria-hidden="true"> *</span>

const EMPTY = { name: '', kind: 'cliente', phone: '', email: '', website: '', address: '', notes: '' }

export function ContactModal({ open, onOpenChange, contact, onSubmit, submitting = false, readOnly = false }) {
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  // Lo secundario (web, dirección, notas) vive plegado; se abre solo si hay datos o errores.
  const [showMore, setShowMore] = useState(false)

  useEffect(() => {
    if (!open) return
    setErrors({})
    setShowMore(Boolean(contact && (contact.website || contact.address || contact.notes)))
    setForm(contact
      ? {
        name: contact.name || '',
        kind: contact.kind || 'cliente',
        phone: contact.phone || '',
        email: contact.email || '',
        website: contact.website || '',
        address: contact.address || '',
        notes: contact.notes || ''
      }
      : EMPTY)
  }, [open, contact])

  const setField = (key) => (e) => {
    const value = e && e.target ? e.target.value : e
    setForm((f) => ({ ...f, [key]: value }))
  }

  const handleSubmit = () => {
    const validation = validateForm(contactSchema, {
      name: form.name,
      kind: form.kind,
      phone: form.phone || '',
      email: form.email || '',
      website: form.website || '',
      address: form.address || '',
      notes: form.notes || ''
    })
    if (!validation.success) {
      setErrors(validation.errors)
      if (validation.errors.website || validation.errors.address || validation.errors.notes) setShowMore(true)
      return
    }
    setErrors({})
    onSubmit({ ...form, name: form.name.trim(), website: normalizeWebsite(form.website) || '' })
  }

  const websiteHref = safeWebsiteHref(form.website)
  const moreOpen = showMore || readOnly
  const title = readOnly ? 'Contacto' : contact?.id ? 'Editar contacto' : 'Nuevo contacto'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:p-0">
        <DialogHeader className="px-5 pb-3 pt-5 pr-12 sm:px-6 sm:pt-6">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Solo el nombre y el tipo son obligatorios (*). Para sueldos usa la sección Plantilla y Nómina en tu cuenta.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 space-y-3 overflow-y-auto px-5 py-1 sm:px-6">
          <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="contact-name">Nombre{!readOnly && <Req />}</Label>
            <Input
              id="contact-name"
              value={form.name}
              onChange={setField('name')}
              disabled={readOnly}
              placeholder="Nombre de la persona o negocio"
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="contact-kind">Tipo{!readOnly && <Req />}</Label>
            <Select value={form.kind} onValueChange={setField('kind')} disabled={readOnly}>
              <SelectTrigger id="contact-kind" className="w-full" aria-invalid={!!errors.kind}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cliente">Cliente</SelectItem>
                <SelectItem value="proveedor">Proveedor</SelectItem>
                <SelectItem value="ambos">Cliente y proveedor</SelectItem>
              </SelectContent>
            </Select>
            {errors.kind && <p className="text-sm text-destructive">{errors.kind}</p>}
          </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="contact-phone">Teléfono</Label>
              <Input id="contact-phone" value={form.phone} onChange={setField('phone')} disabled={readOnly} placeholder="Opcional" aria-invalid={!!errors.phone} />
              {errors.phone && <p className="text-sm text-destructive">{errors.phone}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="contact-email">Correo</Label>
              <Input id="contact-email" type="email" value={form.email} onChange={setField('email')} disabled={readOnly} placeholder="Opcional" aria-invalid={!!errors.email} />
              {errors.email && <p className="text-sm text-destructive">{errors.email}</p>}
            </div>
          </div>

          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
              aria-expanded={moreOpen}
              aria-controls="contacto-mas-opciones"
              onClick={() => setShowMore((v) => !v)}
            >
              <span>{moreOpen ? 'Menos opciones' : 'Más opciones'}<span className="mt-0.5 block font-normal text-sm text-foreground/75">sitio web, dirección, notas</span></span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
            </Button>
          )}

          {moreOpen && (
            <div id="contacto-mas-opciones" className="space-y-3">
            <div className="grid gap-1.5">
              <Label htmlFor="contact-website">Sitio web</Label>
              {readOnly ? (
                websiteHref ? (
                  <a
                    id="contact-website"
                    href={websiteHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-11 items-center truncate rounded-lg border border-input bg-muted/40 px-3 text-sm text-primary underline-offset-2 hover:underline"
                  >
                    <span className="truncate">{form.website}</span>
                  </a>
                ) : (
                  <Input id="contact-website" value="" disabled placeholder="Sin sitio web" />
                )
              ) : (
                <Input
                  id="contact-website"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={form.website}
                  onChange={setField('website')}
                  placeholder="ejemplo.com (opcional)"
                  aria-invalid={!!errors.website}
                />
              )}
              {errors.website && <p className="text-sm text-destructive">{errors.website}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="contact-address">Dirección</Label>
              <Textarea
                id="contact-address"
                rows={2}
                maxLength={300}
                value={form.address}
                onChange={setField('address')}
                disabled={readOnly}
                placeholder={readOnly ? 'Sin dirección' : 'Calle, número, ciudad (opcional)'}
                className="min-h-[64px] resize-y rounded-lg bg-muted/40 focus-visible:bg-background"
                aria-invalid={!!errors.address}
              />
              {errors.address && <p className="text-sm text-destructive">{errors.address}</p>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="contact-notes">Notas</Label>
              <Textarea
                id="contact-notes"
                rows={5}
                maxLength={500}
                value={form.notes}
                onChange={setField('notes')}
                disabled={readOnly}
                placeholder={readOnly ? 'Sin notas' : 'Opcional'}
                className="min-h-[120px] resize-y rounded-lg bg-muted/40 focus-visible:bg-background"
                aria-invalid={!!errors.notes}
              />
              {errors.notes && <p className="text-sm text-destructive">{errors.notes}</p>}
            </div>
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 border-t bg-background px-5 py-3 sm:gap-0 sm:px-6 sm:py-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cerrar</Button>
          {!readOnly && (
            <Button onClick={handleSubmit} loading={submitting}>
              {contact ? 'Guardar' : 'Crear'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
