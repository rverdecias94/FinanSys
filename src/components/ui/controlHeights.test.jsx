import { describe, it, expect } from 'vitest'
import { render } from '@testing-library/react'
import { Button } from './button'
import { Input } from './input'
import { Select, SelectTrigger, SelectValue } from './select'

// Escala única de controles: 40px en escritorio (h-10), 44px en táctil (coarse:h-11).
const heightClasses = (el) =>
  el.className.split(/\s+/).filter((c) => /^(coarse:)?h-\d+$/.test(c)).sort()

describe('altura por defecto de controles', () => {
  it('Button, Input y SelectTrigger comparten h-10 y coarse:h-11', () => {
    const { getByTestId } = render(
      <div>
        <Button data-testid="b">Ok</Button>
        <Input data-testid="i" />
        <Select>
          <SelectTrigger data-testid="s"><SelectValue placeholder="x" /></SelectTrigger>
        </Select>
      </div>
    )
    const expected = ['coarse:h-11', 'h-10']
    expect(heightClasses(getByTestId('b'))).toEqual(expected)
    expect(heightClasses(getByTestId('i'))).toEqual(expected)
    expect(heightClasses(getByTestId('s'))).toEqual(expected)
  })

  it('size sm = 36px y lg = 44px; icono = 40px', () => {
    const { getByTestId } = render(
      <div>
        <Button size="sm" data-testid="sm">a</Button>
        <Button size="lg" data-testid="lg">a</Button>
        <Button size="icon" data-testid="ic">a</Button>
      </div>
    )
    expect(heightClasses(getByTestId('sm'))).toContain('h-9')
    expect(heightClasses(getByTestId('lg'))).toContain('h-11')
    expect(heightClasses(getByTestId('ic'))).toContain('h-10')
  })
})
