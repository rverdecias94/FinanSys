import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Guardia de regresión (Fase G, tablet): la barra flotante inferior (< lg) tapaba el final de
// cada pantalla porque `sm:p-6` en <main> pisaba el padding inferior (quedaban ~23px en vez de
// ~100px). Mientras <main> no use shorthand `p-*` y el colchón venga de la variable, no vuelve.
const layout = readFileSync(join(import.meta.dirname, 'SidebarLayout.jsx'), 'utf8')
const css = readFileSync(join(import.meta.dirname, '..', 'index.css'), 'utf8')

describe('SidebarLayout · colchón inferior bajo la barra flotante', () => {
  const mainClasses = layout.match(/<main[\s\S]*?className=\{cn\(([\s\S]*?)\)\}/)?.[1] ?? ''

  it('<main> no usa padding shorthand que pise el inferior', () => {
    expect(mainClasses).not.toBe('')
    // `p-4`, `sm:p-6`, `lg:p-8`… (sin px/py/pt/pb) pisarían a pb-[...].
    expect(mainClasses).not.toMatch(/(^|[\s'"])(?:[a-z]+:)?p-\d/)
    expect(mainClasses).toMatch(/px-4/)
    expect(mainClasses).toMatch(/sm:px-6/)
  })

  it('el colchón inferior sale de la variable y se quita en lg (hay sidebar, no barra)', () => {
    expect(mainClasses).toContain('var(--bottom-nav-clearance)')
    expect(mainClasses).toContain('var(--bottom-own-bar-clearance)')
    expect(mainClasses).toMatch(/lg:pb-8/)
  })

  it('<main> es relative: lo `absolute` de las pantallas no alarga la página (hueco en blanco)', () => {
    expect(mainClasses).toMatch(/(^|[\s'"])relative[\s'"]/)
  })

  it('las variables cubren la altura real de la barra (píldora + margen + área segura)', () => {
    expect(css).toMatch(/--bottom-nav-clearance:\s*calc\(6\.25rem \+ env\(safe-area-inset-bottom/)
    expect(css).toMatch(/--bottom-own-bar-clearance:\s*calc\(5\.5rem \+ env\(safe-area-inset-bottom/)
  })
})
