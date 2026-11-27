/** Campos de ficha de empleado (estilo Versat / nómina lite, sin aportes). */
export const EMPLOYEE_PROFILE_KEYS = [
  'document_id',
  'job_title',
  'department',
  'hire_date',
  'base_salary',
  'address',
  'bank_account',
]

export function normalizeEmployeeProfile(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const profile = {}
  if (src.document_id?.trim()) profile.document_id = src.document_id.trim()
  if (src.job_title?.trim()) profile.job_title = src.job_title.trim()
  if (src.department?.trim()) profile.department = src.department.trim()
  if (src.hire_date?.trim()) profile.hire_date = src.hire_date.trim()
  const sal = src.base_salary
  if (sal != null && sal !== '' && Number.isFinite(Number(sal))) {
    profile.base_salary = Number(sal)
  }
  if (src.address?.trim()) profile.address = src.address.trim()
  if (src.bank_account?.trim()) profile.bank_account = src.bank_account.trim()
  return profile
}

export function profileToFormFields(profile) {
  const p = profile && typeof profile === 'object' ? profile : {}
  return {
    documentId: p.document_id || '',
    jobTitle: p.job_title || '',
    department: p.department || '',
    hireDate: p.hire_date || '',
    baseSalary: p.base_salary != null ? String(p.base_salary) : '',
    address: p.address || '',
    bankAccount: p.bank_account || '',
  }
}