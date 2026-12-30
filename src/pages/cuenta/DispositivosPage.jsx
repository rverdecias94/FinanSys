import { MonitorSmartphone } from 'lucide-react'
import { DevicesPanel } from '@/components/config/DevicesPanel'

/** Sin `CuentaPageShell`: esta página es de cualquier usuario, no exige `config.view`. */
export default function DispositivosPage() {
  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
        <div className="rounded-lg bg-primary/10 p-2">
          <MonitorSmartphone className="h-8 w-8 text-primary" />
        </div>
        Dispositivos
      </h1>
      <DevicesPanel />
    </div>
  )
}
