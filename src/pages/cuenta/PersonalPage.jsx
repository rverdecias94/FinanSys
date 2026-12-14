import { Briefcase } from 'lucide-react'
import { CuentaPageShell } from '@/pages/cuenta/CuentaPageShell'
import { EmpleadosPanel } from '@/components/personal/EmpleadosPanel'

/** Personal del negocio (empleados para nómina lite). Distinto de /cuenta/equipo (acceso al sistema). */
export default function PersonalPage() {
  return (
    <CuentaPageShell title="Plantilla y Nómina" icon={Briefcase}>
      <EmpleadosPanel />
    </CuentaPageShell>
  )
}