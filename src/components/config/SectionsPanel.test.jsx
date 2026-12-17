import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const state = { cfg: null, owner: true }
const saveSectionsConfig = vi.fn(async (a) => ({ supported: true, sections: a.sections, channelSections: a.channelSections }))
const sectionKeysInUse = vi.fn(async () => new Set())

vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ isOwner: state.owner }) }))
vi.mock('@/hooks/useSections', () => ({ SECTIONS_KEY: 'sections-config', useSections: () => state.cfg }))
vi.mock('@/services/sections', () => ({
  saveSectionsConfig: (...a) => saveSectionsConfig(...a),
  sectionKeysInUse: (...a) => sectionKeysInUse(...a),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))

import { SectionsPanel } from './SectionsPanel'

const cfg = (o = {}) => ({
  supported: true, scope: 'biz', isLoading: false, enabled: true,
  sections: [{ key: 'cafeteria', name: 'Cafetería' }, { key: 'tienda', name: 'Tienda' }],
  channelSections: { tienda: null, mostrador: null }, ...o,
})
const renderPanel = () => render(
  <QueryClientProvider client={new QueryClient()}><SectionsPanel /></QueryClientProvider>,
)

describe('SectionsPanel', () => {
  beforeEach(() => { saveSectionsConfig.mockClear(); sectionKeysInUse.mockClear(); state.owner = true; state.cfg = cfg() })

  it('sin la migración o para miembros no muestra nada', () => {
    state.cfg = cfg({ supported: false })
    const { container } = renderPanel()
    expect(container).toBeEmptyDOMElement()
  })
  it('miembro (no titular): nada', () => {
    state.owner = false
    const { container } = renderPanel()
    expect(container).toBeEmptyDOMElement()
  })
  it('agrega una sección nueva', async () => {
    renderPanel()
    fireEvent.change(screen.getByLabelText('Nueva sección'), { target: { value: 'Eventos' } })
    fireEvent.click(screen.getByRole('button', { name: /Agregar/ }))
    await waitFor(() => expect(saveSectionsConfig).toHaveBeenCalled())
    expect(saveSectionsConfig.mock.calls[0][0].sections.map((s) => s.key)).toEqual(['cafeteria', 'tienda', 'eventos'])
  })
  it('quitar con movimientos desactiva; sin movimientos elimina', async () => {
    sectionKeysInUse.mockResolvedValueOnce(new Set(['tienda']))
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Tienda' }))
    await waitFor(() => expect(saveSectionsConfig).toHaveBeenCalled())
    expect(saveSectionsConfig.mock.calls[0][0].sections[1]).toEqual({ key: 'tienda', name: 'Tienda', active: false })
    saveSectionsConfig.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Quitar Cafetería' }))
    await waitFor(() => expect(saveSectionsConfig).toHaveBeenCalled())
    expect(saveSectionsConfig.mock.calls[0][0].sections.map((s) => s.key)).toEqual(['tienda'])
  })
  it('asigna la sección por defecto de un canal', async () => {
    renderPanel()
    fireEvent.change(screen.getByLabelText('Mostrador'), { target: { value: 'cafeteria' } })
    await waitFor(() => expect(saveSectionsConfig).toHaveBeenCalled())
    expect(saveSectionsConfig.mock.calls[0][0].channelSections).toEqual({ tienda: null, mostrador: 'cafeteria' })
  })
  it('sin secciones no muestra asignación por canal', () => {
    state.cfg = cfg({ sections: [] })
    renderPanel()
    expect(screen.queryByLabelText('Mostrador')).toBeNull()
    expect(screen.getByLabelText('Nueva sección')).toBeInTheDocument()
  })
})
