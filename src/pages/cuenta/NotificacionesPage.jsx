import { Bell } from 'lucide-react'
import { NotificationPreferencesPanel } from '@/components/config/NotificationPreferencesPanel'
import { CuentaPageShell } from '@/pages/cuenta/CuentaPageShell'

export default function NotificacionesPage() {
  return (
    <CuentaPageShell title="Notificaciones" icon={Bell} requireOwner>
      <NotificationPreferencesPanel />
    </CuentaPageShell>
  )
}
