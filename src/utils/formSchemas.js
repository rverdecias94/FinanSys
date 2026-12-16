import * as z from 'zod'
import { isValidWebsite } from '@/utils/contactFields'

/**
 * Valida `data` contra un esquema zod y devuelve los errores mapeados por campo
 * (primer error por campo), para mostrarlos inline en los formularios.
 *
 * @returns {{ success: boolean, data?: any, errors: Record<string,string> }}
 */
export function validateForm(schema, data) {
  const result = schema.safeParse(data)
  if (result.success) return { success: true, data: result.data, errors: {} }
  const errors = {}
  for (const issue of result.error.issues) {
    const key = issue.path[0]
    if (key != null && errors[key] === undefined) errors[key] = issue.message
  }
  return { success: false, errors }
}

// Reglas reutilizables
const requiredName = z.string().trim()
  .min(1, 'El nombre es obligatorio')
  .max(120, 'Máximo 120 caracteres')

// Monto monetario: hasta 12 enteros y 2 decimales, sin letras/símbolos (≥ 0).
const moneyString = z.string().trim()
  .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Ingresa un valor válido (ej: 1500.50)')
  .refine((v) => Number(v) >= 0, 'No puede ser negativo')

// Entero ≥ 0 (cantidades de stock).
const nonNegativeInt = z.string().trim()
  .refine((v) => /^\d{1,9}$/.test(v), 'Debe ser un número entero ≥ 0')

// Cantidad ≥ 0 con hasta 3 decimales (productos a granel: kg, lb, litro).
const nonNegativeQty = z.string().trim()
  .refine((v) => /^\d{1,9}(\.\d{1,3})?$/.test(v), 'Debe ser un número ≥ 0 (hasta 3 decimales)')

// --- Producto (almacén) ---
// Criterio Odoo: solo lo imprescindible es obligatorio (nombre, unidad y moneda, que ya traen valor
// por defecto). El precio solo se exige si el producto se vende al cliente y «Unidades por…» solo
// si la unidad es empaquetada. Mínimo, máximo y cupo son opcionales; el costo se fija al recibir.
// `fractional` = el producto se cuenta en una medida (kg, lb, litro): stock y mínimo admiten decimales.
// `opts.forSale` = «Se vende al cliente» activo (precio obligatorio). `opts.packaged` = caja, saco, guacal…
export const productSchemaFor = (fractional = false, { forSale = true, packaged = false } = {}) => z.object({
  name: requiredName,
  category: z.string().trim().max(60, 'Máximo 60 caracteres').optional(),
  unit_price: forSale
    ? z.string().trim().min(1, 'Indica el precio de venta').pipe(moneyString)
    : z.string().trim().refine((v) => v === '' || /^\d{1,12}(\.\d{1,2})?$/.test(v), 'Ingresa un valor válido (ej: 1500.50)'),
  currency: z.string().min(1, 'Selecciona una moneda'),
  units_per_box: z.string().trim().optional(),
  stock: fractional ? nonNegativeQty : nonNegativeInt,
  // Opcional: vacío = sin aviso de mínimo.
  min_stock: (fractional ? nonNegativeQty : nonNegativeInt).or(z.literal('')),
}).superRefine((d, ctx) => {
  if (packaged && !(/^\d{1,9}$/.test(d.units_per_box ?? '') && Number(d.units_per_box) >= 1)) {
    ctx.addIssue({ code: 'custom', path: ['units_per_box'], message: 'Indica cuántas piezas trae (1 o más)' })
  }
})
export const productSchema = productSchemaFor(false)

// --- Movimiento de almacén ---
// `fractional` = producto en kg, lb o litro: la cantidad admite hasta 3 decimales (> 0).
export const movementSchemaFor = (fractional = false) => z.object({
  product_id: z.string().min(1, 'Selecciona un producto'),
  type: z.enum(['in', 'out']),
  qty: fractional
    ? z.string().trim()
      .refine((v) => /^\d{1,9}(\.\d{1,3})?$/.test(v) && Number(v) > 0, 'La cantidad debe ser mayor que cero (hasta 3 decimales)')
    : z.string().trim()
      .refine((v) => /^\d{1,9}$/.test(v) && Number(v) >= 1, 'La cantidad debe ser un entero mayor que cero'),
  // Costo unitario: opcional (solo aplica a entradas). Si se indica, recalcula el WAC.
  unit_cost: z.string().trim()
    .refine((v) => v === '' || (/^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) >= 0),
      'El costo debe ser un número válido (0 o más)')
    .optional(),
})
export const movementSchema = movementSchemaFor(false)

// Correo electrónico (regla reutilizable)
const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// --- Contacto (cliente/proveedor) ---
export const contactSchema = z.object({
  name: z.string().trim()
    .min(1, 'Escribe el nombre del contacto')
    .min(2, 'El nombre es muy corto (mínimo 2 letras)')
    .max(120, 'Máximo 120 caracteres'),
  kind: z.enum(['cliente', 'proveedor', 'ambos', 'empleado'], { message: 'Elige si es cliente, proveedor o ambos' }),
  phone: z.string().trim().max(30, 'Máximo 30 caracteres')
    .refine((v) => v === '' || /^[0-9+()\-\s]{6,30}$/.test(v), 'Teléfono inválido (solo dígitos, espacios y + ( ) -)')
    .optional(),
  email: z.string().trim()
    .refine((v) => v === '' || emailRegex.test(v), 'Correo electrónico inválido')
    .optional(),
  website: z.string().trim()
    .refine((v) => isValidWebsite(v), 'Sitio web inválido (ej: ejemplo.com)')
    .optional(),
  address: z.string().trim().max(300, 'Máximo 300 caracteres').optional(),
  notes: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
})

// --- Empleado (Personal / nómina lite; inspirado en fichas Versat) ---
export const employeeSchema = z.object({
  name: requiredName,
  documentId: z.string().trim().max(20, 'Máximo 20 caracteres').optional(),
  jobTitle: z.string().trim().max(80, 'Máximo 80 caracteres').optional(),
  department: z.string().trim().max(80, 'Máximo 80 caracteres').optional(),
  hireDate: z.string().trim()
    .refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Usa formato AAAA-MM-DD')
    .optional(),
  baseSalary: z.string().trim()
    .refine((v) => v === '' || (/^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) >= 0), 'Salario inválido')
    .optional(),
  phone: z.string().trim().max(30, 'Máximo 30 caracteres')
    .refine((v) => v === '' || /^[0-9+()\-\s]{6,30}$/.test(v), 'Teléfono inválido')
    .optional(),
  email: z.string().trim()
    .refine((v) => v === '' || emailRegex.test(v), 'Correo electrónico inválido')
    .optional(),
  address: z.string().trim().max(200, 'Máximo 200 caracteres').optional(),
  bankAccount: z.string().trim().max(60, 'Máximo 60 caracteres').optional(),
  notes: z.string().trim().max(500, 'Máximo 500 caracteres').optional(),
})

// --- Área (inventario dinámico) ---
export const areaSchema = z.object({
  name: requiredName,
  icon: z.string().trim().min(1, 'Selecciona un icono'),
  slug: z.string().trim().max(60, 'Máximo 60 caracteres')
    .refine((v) => v === '' || /^[a-z0-9-]+$/.test(v), 'Solo minúsculas, números y guiones (ej: cocina-principal)')
    .optional(),
  prefix: z.string().trim()
    .refine((v) => v === '' || /^[A-Za-z0-9]{3,4}$/.test(v), 'El prefijo debe tener 3-4 letras o números (ej: ADM)')
    .optional(),
})

// --- Rol personalizado (config) ---
export const roleSchema = z.object({
  name: requiredName,
  description: z.string().trim().max(200, 'Máximo 200 caracteres').optional(),
})

// --- Correo electrónico (login / recuperación de contraseña) ---
export const emailSchema = z.object({
  email: z.string().trim()
    .min(1, 'El correo es obligatorio')
    .refine((v) => emailRegex.test(v), 'Correo electrónico inválido'),
})

// --- Perfil del negocio (Configuración › General) ---
// Todos opcionales (el nombre comercial se exige en el asistente inicial), pero
// con formato validado para evitar datos erróneos en reportes/documentos.
export const companySchema = z.object({
  tradeName: z.string().trim().max(120, 'Máximo 120 caracteres').optional(),
  legalName: z.string().trim().max(120, 'Máximo 120 caracteres').optional(),
  taxId: z.string().trim().max(40, 'Máximo 40 caracteres').optional(),
  phone: z.string().trim().max(30, 'Máximo 30 caracteres')
    .refine((v) => v === '' || /^[0-9+()\-\s]{6,30}$/.test(v), 'Teléfono inválido (solo dígitos, espacios y + ( ) -)')
    .optional(),
  email: z.string().trim()
    .refine((v) => v === '' || emailRegex.test(v), 'Correo electrónico inválido')
    .optional(),
})
