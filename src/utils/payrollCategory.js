/** Coincide con «Nómina» / «Nomina» y plantillas marcadas como salario en notas. */
export function isNominaCategory(category, notes = '') {
  const cat = String(category || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
  if (cat.includes('nomina')) return true
  return String(notes || '').toLowerCase().includes('salario')
}