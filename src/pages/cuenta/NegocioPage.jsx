import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Building2 } from 'lucide-react'
import { NegocioSettingsPanel } from '@/components/config/NegocioSettingsPanel'
import { CuentaPageShell } from '@/pages/cuenta/CuentaPageShell'

export default function NegocioPage() {
  const { hash } = useLocation()

  // Deep-link a una sección concreta (p. ej. #limites-mensuales desde Finanzas):
  // esperamos a que el contenido monte y hacemos scroll suave hasta el ancla.
  useEffect(() => {
    if (!hash) return
    const id = hash.replace('#', '')
    const timer = setTimeout(() => {
      const el = document.getElementById(id)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 150)
    return () => clearTimeout(timer)
  }, [hash])

  return (
    <CuentaPageShell title="Perfil de la Empresa" icon={Building2}>
      <NegocioSettingsPanel />
    </CuentaPageShell>
  )
}
