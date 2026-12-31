import { describe, it, expect } from 'vitest'
import { generateFinanceReport, generateInventoryReport, generateGlobalReport } from './narrativeGenerator'

// Los importes de los informes usan el formateador determinista compartido
// (reportFormat.formatReportMoney): el código de moneda va SIEMPRE al final, con punto
// de miles y coma decimal («2.000,00 CUP») — CLAUDE.md §8. Antes se usaba Intl con
// style:'currency' en locale es-PE, que ponía el código delante y separadores anglos
// («CUP 2,000.00») y necesitaba un try/catch para códigos no-ISO.
describe('narrativeGenerator — formato de moneda determinista', () => {
  const dateFilter = { label: 'Periodo de prueba' }

  it('pone el código al final con punto-miles y coma-decimal (código no-ISO, sin crash)', () => {
    const txs = [
      { type: 'income', amount: 1500, currency: 'BITCOIN', category: 'Ventas', date: '2026-06-01' },
      { type: 'expense', amount: 500.5, currency: 'BITCOIN', category: 'Nómina', date: '2026-06-02' }
    ]

    let report
    expect(() => { report = generateFinanceReport(txs, dateFilter) }).not.toThrow()
    expect(report).toBeTruthy()

    const table = report.sections.find(s => s.type === 'table' && /Resumen de [Ii]ngresos y [Gg]astos/.test(s.title))
    expect(table).toBeTruthy()
    // Fila "Entradas registradas": «1500,00 BITCOIN», código al final, coma decimal, sin NaN.
    expect(table.rows[0][0]).toMatch(/Entradas registradas/i)
    expect(table.rows[0][1]).toBe('1.500,00 BITCOIN')
    expect(table.rows[0][1]).not.toMatch(/NaN/)
  })

  it('formatea «2.000.000,00 CUP» (punto-miles, coma-decimal, código al final) con ISO', () => {
    const txs = [{ type: 'income', amount: 2000000, currency: 'CUP', category: 'Ventas', date: '2026-06-01' }]
    const report = generateFinanceReport(txs, dateFilter)
    const table = report.sections.find(s => s.type === 'table' && /Resumen de [Ii]ngresos y [Gg]astos/.test(s.title))
    expect(table).toBeTruthy()
    expect(table.rows[0][0]).toMatch(/Entradas registradas/i)
    expect(table.rows[0][1]).toBe('2.000.000,00 CUP')
  })
})

// Los estados de cobro/pago de la ficha (transactions.status) están en inglés en la BD
// (pending/partial/paid). En un documento entregable deben salir en español (CLAUDE.md §8).
describe('narrativeGenerator — estados de cobro/pago en español', () => {
  it('traduce pending/partial/paid en la tabla de estados', () => {
    const txs = [
      { type: 'income', amount: 100, currency: 'CUP', category: 'Ventas', status: 'paid', date: '2026-06-01' },
      { type: 'income', amount: 50, currency: 'CUP', category: 'Ventas', status: 'pending', date: '2026-06-02' },
      { type: 'expense', amount: 30, currency: 'CUP', category: 'Nómina', status: 'partial', date: '2026-06-03' },
    ]
    const report = generateFinanceReport(txs, { label: 'Junio 2026' })
    const table = report.sections.find(s => s.type === 'table' && /Estados de cobro y pago/.test(s.title))
    expect(table).toBeTruthy()
    // La tabla ahora separa por tipo: [Moneda, Tipo, Estado, Movimientos, Importe].
    const estados = table.rows.map(r => r[2])
    expect(estados).toContain('Cobrado/Pagado')
    expect(estados).toContain('Pendiente')
    expect(estados).toContain('Parcial')
    expect(estados).not.toContain('paid')
    expect(estados).not.toContain('pending')
    expect(estados).not.toContain('partial')
  })
})

// El desglose de inventario mostraba una columna "Icono Ref." (un emoji decorativo,
// sin valor analítico). Ahora muestra la PARTICIPACIÓN (% del total) por área y cierra
// con una fila Total al 100% — datos honestos derivados de los ítems reales.
describe('narrativeGenerator — generateInventoryReport (desglose por área)', () => {
  const dateFilter = { label: 'Junio 2026' }
  const summary = [
    { id: '1', name: 'Almacén Central', icon: '📦', itemsCount: 30 },
    { id: '2', name: 'Tienda', icon: '🏪', itemsCount: 10 },
    { id: '3', name: 'Bodega', icon: '🏭', itemsCount: 0 }
  ]

  it('el desglose usa Tipo + Participación y ya no la columna del icono', () => {
    const report = generateInventoryReport(summary, dateFilter)
    const table = report.sections.find(s => s.type === 'table')
    expect(table.headers).toEqual(['Área', 'Tipo', 'Ítems registrados', 'Participación'])
    expect(table.headers).not.toContain('Icono Ref.')
    const flat = table.rows.flat().join(' ')
    expect(flat).not.toMatch(/📦|🏪|🏭/)
  })

  it('calcula la participación por área (orden desc) y cierra con Total al 100%', () => {
    const report = generateInventoryReport(summary, dateFilter)
    const table = report.sections.find(s => s.type === 'table')
    expect(table.rows[0]).toEqual(['Almacén Central', 'Personalizado', '30', '75,0%'])
    expect(table.rows[1]).toEqual(['Tienda', 'Personalizado', '10', '25,0%'])
    expect(table.rows[2]).toEqual(['Bodega', 'Personalizado', '0', '0,0%'])
    const total = table.rows[table.rows.length - 1]
    expect(total).toEqual(['Total', '—', '40', '100,0%'])
  })

  it('menciona en el resumen las áreas sin ítems', () => {
    const report = generateInventoryReport(summary, dateFilter)
    const intro = report.sections.find(s => /Estado del Inventario/.test(s.title))
    expect(intro.content).toMatch(/1 área no registró ítems/)
  })

  it('no se rompe con inventario vacío (Total 0, 0.0%)', () => {
    const report = generateInventoryReport([], dateFilter)
    const table = report.sections.find(s => s.type === 'table')
    expect(table.rows[table.rows.length - 1]).toEqual(['Total', '—', '0', '0,0%'])
  })
})

describe('narrativeGenerator — generateGlobalReport (informe integrado)', () => {
  it('integra los tres módulos y el inventario integrado también usa Participación', () => {
    const report = generateGlobalReport({
      transactions: [{ type: 'income', amount: 100, currency: 'USD', category: 'Ventas', date: '2026-06-01' }],
      movements: [{ type: 'in', qty: 5, products: { name: 'Café' } }],
      inventorySummary: [{ id: '1', name: 'Central', icon: '📦', itemsCount: 4 }]
    }, { label: 'Junio 2026' })

    const headers = report.sections.filter(s => s.type === 'header_section').map(s => s.title)
    expect(headers).toEqual(['I. MÓDULO FINANCIERO', 'II. MÓDULO DE ALMACÉN', 'III. INVENTARIO'])

    const invTable = report.sections.find(s => s.type === 'table' && (s.headers || []).includes('Participación'))
    expect(invTable).toBeTruthy()
  })
})

describe('narrativeGenerator — generateInventoryReport (tipo de área)', () => {
  const dateFilter = { label: 'Este mes' }

  it('etiqueta cada área según su domain_type y resume activos frente a suministros', () => {
    const report = generateInventoryReport([
      { id: '1', name: 'Equipos', domain_type: 'fixed_asset', itemsCount: 6 },
      { id: '2', name: 'Cocina', domain_type: 'supplies', itemsCount: 4 },
    ], dateFilter)
    const table = report.sections.find(s => s.type === 'table')
    expect(table.rows[0].slice(0, 2)).toEqual(['Equipos', 'Activos y equipos'])
    expect(table.rows[1].slice(0, 2)).toEqual(['Cocina', 'Suministros'])
    expect(report.sections[0].content).toContain('1 de activos/herramientas y 1 de suministros o listas')
    expect(report.sections[0].content).toContain('No sustituye al Almacén')
  })
})
