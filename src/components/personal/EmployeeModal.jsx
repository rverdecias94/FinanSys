import { useEffect, useState } from 'react'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ChevronDown } from 'lucide-react'
import { Textarea } from '@/components/ui/textarea'
import { employeeSchema, validateForm } from '@/utils/formSchemas'
import { normalizeEmployeeProfile, profileToFormFields } from '@/utils/employeeProfile'

const EMPTY = {
  name: '',
  documentId: '',
  jobTitle: '',
  department: '',
  hireDate: '',
  baseSalary: '',
  phone: '',
  email: '',
  address: '',
  bankAccount: '',
  notes: '',
}

export function EmployeeModal({ open, onOpenChange, employee, onSubmit, submitting = false, readOnly = false }) {
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState({})
  // Solo el nombre es obligatorio; el resto vive tras «Más datos».
  const [showMore, setShowMore] = useState(false)

  useEffect(() => {
    if (!open) return
    setErrors({})
    setShowMore(!!employee)
    if (employee) {
      setForm({
        name: employee.name || '',
        ...profileToFormFields(employee.profile),
        phone: employee.phone || '',
        email: employee.email || '',
        notes: employee.notes || '',
      })
    } else {
      setForm(EMPTY)
    }
  }, [open, employee])

  const setField = (key) => (e) => {
    const value = e?.target ? e.target.value : e
    setForm((f) => ({ ...f, [key]: value }))
  }

  const handleSubmit = () => {
    const validation = validateForm(employeeSchema, {
      ...form,
      phone: form.phone || '',
      email: form.email || '',
      notes: form.notes || '',
    })
    if (!validation.success) {
      setErrors({
        ...validation.errors,
        ...(validation.errors.name && !form.name.trim() ? { name: 'Escribe el nombre del empleado' } : {}),
      })
      if (Object.keys(validation.errors).some((k) => k !== 'name')) setShowMore(true)
      return
    }
    setErrors({})
    onSubmit({
      name: form.name.trim(),
      kind: 'empleado',
      phone: form.phone?.trim() || null,
      email: form.email?.trim() || null,
      notes: form.notes?.trim() || null,
      profile: normalizeEmployeeProfile({
        document_id: form.documentId,
        job_title: form.jobTitle,
        department: form.department,
        hire_date: form.hireDate,
        base_salary: form.baseSalary,
        address: form.address,
        bank_account: form.bankAccount,
      }),
    })
  }

  const title = readOnly ? 'Empleado' : employee ? 'Editar empleado' : 'Nuevo empleado'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" className="max-h-[90dvh] w-full overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Ficha básica para nómina y sueldos recurrentes. No calcula aportes ni impuestos laborales.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="emp-name">Nombre y apellidos <span className="text-destructive" aria-hidden="true">*</span></Label>
            <Input
              id="emp-name"
              
              value={form.name}
              onChange={setField('name')}
              disabled={readOnly}
              placeholder="Ej. María López"
              aria-invalid={!!errors.name}
            />
            {errors.name && <p className="text-sm text-destructive">{errors.name}</p>}
          </div>

          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 w-full justify-between whitespace-normal px-3 py-2 text-left text-sm font-semibold text-foreground"
              aria-expanded={showMore}
              aria-controls="empleado-mas-datos"
              onClick={() => setShowMore((v) => !v)}
            >
              <span>
                {showMore ? 'Menos datos' : 'Más datos'}
                <span className="mt-0.5 block font-normal text-sm text-foreground/75">cargo, área, salario, teléfono, correo, notas</span>
              </span>
              <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${showMore ? 'rotate-180' : ''}`} />
            </Button>
          )}

          {(showMore || readOnly) && (
          <div id="empleado-mas-datos" className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-ci">Carné de identidad</Label>
              <Input
                id="emp-ci"
                
                value={form.documentId}
                onChange={setField('documentId')}
                disabled={readOnly}
                placeholder="Opcional"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-hire">Fecha de ingreso</Label>
              <Input
                id="emp-hire"
                type="date"
                
                value={form.hireDate}
                onChange={setField('hireDate')}
                disabled={readOnly}
              />
              {errors.hireDate && <p className="text-sm text-destructive">{errors.hireDate}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-job">Cargo</Label>
              <Input
                id="emp-job"
                
                value={form.jobTitle}
                onChange={setField('jobTitle')}
                disabled={readOnly}
                placeholder="Ej. Cajera"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-dept">Área / departamento</Label>
              <Input
                id="emp-dept"
                
                value={form.department}
                onChange={setField('department')}
                disabled={readOnly}
                placeholder="Ej. Ventas"
              />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="emp-salary">Salario de referencia (mensual)</Label>
            <Input
              id="emp-salary"
              
              inputMode="decimal"
              value={form.baseSalary}
              onChange={setField('baseSalary')}
              disabled={readOnly}
              placeholder="Para plantillas de sueldo"
            />
            {errors.baseSalary && <p className="text-sm text-destructive">{errors.baseSalary}</p>}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-phone">Teléfono</Label>
              <Input id="emp-phone"  value={form.phone} onChange={setField('phone')} disabled={readOnly} />
              {errors.phone && <p className="text-sm text-destructive">{errors.phone}</p>}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-email">Correo</Label>
              <Input id="emp-email" type="email"  value={form.email} onChange={setField('email')} disabled={readOnly} />
              {errors.email && <p className="text-sm text-destructive">{errors.email}</p>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor="emp-address">Dirección</Label>
              <Input id="emp-address"  value={form.address} onChange={setField('address')} disabled={readOnly} placeholder="Opcional" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="emp-bank">Cuenta para pago (tarjeta / banco)</Label>
              <Input id="emp-bank"  value={form.bankAccount} onChange={setField('bankAccount')} disabled={readOnly} placeholder="Opcional" />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="emp-notes">Notas</Label>
            <Textarea id="emp-notes" value={form.notes} onChange={setField('notes')} disabled={readOnly} rows={2} className="min-h-[4.5rem]" />
          </div>
          </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
          {!readOnly && (
            <Button type="button" className="w-full sm:w-auto" onClick={handleSubmit} loading={submitting}>
              {employee ? 'Guardar' : 'Crear empleado'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}