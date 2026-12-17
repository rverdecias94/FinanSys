import { useQuery } from '@tanstack/react-query'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { getSectionsConfig } from '@/services/sections'

export const SECTIONS_KEY = 'sections-config'

/**
 * Secciones del negocio (etiqueta de reporte). `enabled` solo si la migración existe y hay al
 * menos una sección activa: con false, la UI no muestra nada nuevo.
 */
export function useSections() {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const scope = businessId || session?.user?.id
  const query = useQuery({
    queryKey: [SECTIONS_KEY, scope],
    queryFn: () => getSectionsConfig(scope),
    enabled: !!scope,
    staleTime: 60_000,
    retry: false,
  })
  const data = query.data || { supported: false, sections: [], channelSections: {} }
  return {
    ...data,
    scope,
    isLoading: query.isLoading,
    enabled: data.supported && data.sections.some((s) => s.active !== false),
  }
}
