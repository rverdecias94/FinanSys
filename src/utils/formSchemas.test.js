import { describe, it, expect } from 'vitest'
import { validateForm, productSchema, productSchemaFor, movementSchema, movementSchemaFor, contactSchema, areaSchema, roleSchema, emailSchema, companySchema } from './formSchemas'

describe('validateForm + esquemas', () => {
  describe('productSchemaFor: obligatorios según el caso', () => {
    const base = { name: 'Café', category: '', unit_price: '', currency: 'USD', units_per_box: '', stock: '0', min_stock: '' }
    it('precio obligatorio solo si se vende', () => {
      expect(validateForm(productSchemaFor(false), base).errors.unit_price).toMatch(/precio de venta/i)
      expect(validateForm(productSchemaFor(false, { forSale: false }), base).success).toBe(true)
    })
    it('mínimo opcional', () => {
      expect(validateForm(productSchemaFor(false, { forSale: false }), { ...base, min_stock: '' }).success).toBe(true)
      expect(validateForm(productSchemaFor(false, { forSale: false }), { ...base, min_stock: 'x' }).success).toBe(false)
    })
    it('unidades por caja obligatorio solo si es empaquetada', () => {
      const o = { forSale: false, packaged: true }
      expect(validateForm(productSchemaFor(false, o), base).errors.units_per_box).toBeTruthy()
      expect(validateForm(productSchemaFor(false, o), { ...base, units_per_box: '0' }).errors.units_per_box).toBeTruthy()
      expect(validateForm(productSchemaFor(false, o), { ...base, units_per_box: '24' }).success).toBe(true)
    })
  })

  describe('productSchema', () => {
    const valid = { name: 'Caja', category: 'General', unit_price: '10.50', currency: 'USD', stock: '5', min_stock: '2' }

    it('acepta un producto válido', () => {
      expect(validateForm(productSchema, valid).success).toBe(true)
    })

    it('rechaza nombre vacío', () => {
      const r = validateForm(productSchema, { ...valid, name: '   ' })
      expect(r.success).toBe(false)
      expect(r.errors.name).toBeTruthy()
    })

    it('rechaza precio no numérico o negativo', () => {
      expect(validateForm(productSchema, { ...valid, unit_price: 'abc' }).errors.unit_price).toBeTruthy()
      expect(validateForm(productSchema, { ...valid, unit_price: '-5' }).errors.unit_price).toBeTruthy()
    })

    it('rechaza stock no entero', () => {
      expect(validateForm(productSchema, { ...valid, stock: '2.5' }).errors.stock).toBeTruthy()
      expect(validateForm(productSchema, { ...valid, stock: '' }).errors.stock).toBeTruthy()
    })
  })

  describe('productos a granel (kg, lb, litro)', () => {
    const base = { name: 'Arroz', unit_price: '2.5', currency: 'USD' }

    it('el movimiento admite decimales solo en modo fraccional', () => {
      const mov = (qty) => ({ product_id: 'p1', type: 'in', qty })
      expect(validateForm(movementSchemaFor(true), mov('2.5')).success).toBe(true)
      expect(validateForm(movementSchemaFor(true), mov('0.250')).success).toBe(true)
      expect(validateForm(movementSchemaFor(true), mov('0')).success).toBe(false)
      expect(validateForm(movementSchemaFor(true), mov('1.2345')).success).toBe(false)
      expect(validateForm(movementSchemaFor(true), mov('-1')).success).toBe(false)
      expect(validateForm(movementSchemaFor(false), mov('2.5')).success).toBe(false)
      expect(validateForm(movementSchema, mov('2.5')).success).toBe(false)
      expect(validateForm(movementSchema, mov('3')).success).toBe(true)
    })

    it('el producto admite stock y mínimo decimales solo en modo fraccional', () => {
      const p = { ...base, stock: '12.5', min_stock: '2.5' }
      expect(validateForm(productSchemaFor(true), p).success).toBe(true)
      expect(validateForm(productSchemaFor(true), { ...p, stock: '12.500' }).success).toBe(true)
      expect(validateForm(productSchemaFor(true), { ...p, min_stock: 'abc' }).success).toBe(false)
      expect(validateForm(productSchemaFor(false), p).success).toBe(false)
      expect(validateForm(productSchema, p).success).toBe(false)
    })
  })

  describe('movementSchema', () => {
    it('acepta un movimiento válido', () => {
      expect(validateForm(movementSchema, { product_id: 'p1', type: 'in', qty: '3' }).success).toBe(true)
    })
    it('rechaza cantidad 0 o vacía y producto sin elegir', () => {
      expect(validateForm(movementSchema, { product_id: 'p1', type: 'in', qty: '0' }).errors.qty).toBeTruthy()
      expect(validateForm(movementSchema, { product_id: '', type: 'in', qty: '1' }).errors.product_id).toBeTruthy()
    })
  })

  describe('contactSchema', () => {
    const valid = { name: 'ACME', kind: 'cliente', phone: '', email: '', notes: '' }
    it('acepta contacto mínimo válido', () => {
      expect(validateForm(contactSchema, valid).success).toBe(true)
    })
    it('rechaza email con formato inválido', () => {
      expect(validateForm(contactSchema, { ...valid, email: 'no-es-email' }).errors.email).toBeTruthy()
    })
    it('acepta email y teléfono válidos', () => {
      expect(validateForm(contactSchema, { ...valid, email: 'a@b.com', phone: '+1 555 1234' }).success).toBe(true)
    })
  })

  describe('areaSchema', () => {
    const valid = { name: 'Almacén B', icon: 'Home', slug: '', prefix: '' }
    it('acepta área mínima válida', () => {
      expect(validateForm(areaSchema, valid).success).toBe(true)
    })
    it('rechaza nombre vacío e icono sin elegir', () => {
      expect(validateForm(areaSchema, { ...valid, name: '  ' }).errors.name).toBeTruthy()
      expect(validateForm(areaSchema, { ...valid, icon: '' }).errors.icon).toBeTruthy()
    })
    it('valida formato de slug y prefijo', () => {
      expect(validateForm(areaSchema, { ...valid, slug: 'Con Mayús' }).errors.slug).toBeTruthy()
      expect(validateForm(areaSchema, { ...valid, prefix: 'AB' }).errors.prefix).toBeTruthy()
      expect(validateForm(areaSchema, { ...valid, slug: 'cocina-1', prefix: 'ADM' }).success).toBe(true)
    })
  })

  describe('roleSchema', () => {
    it('acepta rol válido y rechaza nombre vacío', () => {
      expect(validateForm(roleSchema, { name: 'Contador', description: '' }).success).toBe(true)
      expect(validateForm(roleSchema, { name: '', description: '' }).errors.name).toBeTruthy()
    })
  })

  describe('emailSchema', () => {
    it('acepta email válido', () => {
      expect(validateForm(emailSchema, { email: 'user@dominio.com' }).success).toBe(true)
    })
    it('rechaza email vacío o con formato inválido', () => {
      expect(validateForm(emailSchema, { email: '' }).errors.email).toBeTruthy()
      expect(validateForm(emailSchema, { email: 'no-es-email' }).errors.email).toBeTruthy()
    })
  })

  describe('companySchema', () => {
    it('acepta perfil vacío (todos opcionales)', () => {
      expect(validateForm(companySchema, { tradeName: '', legalName: '', taxId: '', phone: '', email: '' }).success).toBe(true)
    })
    it('valida formato de email y teléfono del negocio', () => {
      expect(validateForm(companySchema, { email: 'malo' }).errors.email).toBeTruthy()
      expect(validateForm(companySchema, { phone: 'abc' }).errors.phone).toBeTruthy()
      expect(validateForm(companySchema, { tradeName: 'Mi Negocio', email: 'a@b.com', phone: '+53 5555 5555' }).success).toBe(true)
    })
  })
})
