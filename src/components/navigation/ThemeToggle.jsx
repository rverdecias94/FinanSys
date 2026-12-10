import { useEffect } from 'react'
import { Moon, Sun, Monitor } from 'lucide-react'
import { useTheme, themeScopeFor } from '@/context/ThemeContext'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { cn } from '@/lib/utils'

const ORDER = ['system', 'light', 'dark']
const META = {
  system: { label: 'Sistema', Icon: Monitor },
  light: { label: 'Claro', Icon: Sun },
  dark: { label: 'Oscuro', Icon: Moon },
}

/**
 * Ata el tema guardado al usuario y su rol (se vuelve a leer al cambiar de cuenta o de rol).
 * Espera a que el contexto del negocio resuelva para no leer la clave de un rol provisional.
 */
export function useThemeScopeSync() {
  const { setScope } = useTheme()
  const { session } = useSession()
  const { isOwner, roleId, roleName, loading } = useBusiness()
  const userId = session?.user?.id

  useEffect(() => {
    if (loading) return
    const scope = themeScopeFor({ userId, isOwner, roleId, roleName })
    if (scope) setScope(scope)
  }, [loading, userId, isOwner, roleId, roleName, setScope])
}

/**
 * Cambia el tema del dispositivo para quien lo usa, sin pasar por Configuración
 * (los roles sin `config.view`, como el Cajero, no llegan a esa pantalla).
 */
export function ThemeToggle({ className, size = 'h-9 w-9' }) {
  const { theme, setTheme } = useTheme()
  const current = META[theme] ? theme : 'system'
  const next = ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]
  const { Icon } = META[current]
  const label = `Tema: ${META[current].label}. Cambiar a ${META[next].label}`

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors',
        'hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        size,
        className,
      )}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
    </button>
  )
}
