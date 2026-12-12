import { useMemo, useState } from 'react'
import PropTypes from 'prop-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Target, Trash2, X } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useSession } from '@/hooks/useSession'
import { useBusiness } from '@/context/BusinessContext'
import { useCurrency } from '@/context/CurrencyContext'
import { getFinanceCategories } from '@/services/finanzas'
import {
  currentMonthDate,
  deleteCategoryBudget,
  listCategoryBudgets,
  updateCategoryBudget,
  upsertCategoryBudget,
} from '@/services/categoryBudgets'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'

export function CategoryBudgetsSection({ isOwner }) {
  const { session } = useSession()
  const { businessId } = useBusiness()
  const { businessCurrencies } = useCurrency()
  const queryClient = useQueryClient()
  const userId = session?.user?.id
  const scope = businessId || userId
  const [month, setMonth] = useState(() => currentMonthDate().slice(0, 7))
  const [category, setCategory] = useState('')
  const [currencyCode, setCurrencyCode] = useState('')
  const [amount, setAmount] = useState('')
  const [editingBudgetId, setEditingBudgetId] = useState(null)
  const [editingBudgetEnabled, setEditingBudgetEnabled] = useState(true)

  const monthDate = month ? `${month}-01` : currentMonthDate()
  const categoriesQuery = useQuery({
    queryKey: ['financeCategories', scope],
    queryFn: () => getFinanceCategories(),
    enabled: !!userId && !!scope,
  })

  const budgetsQuery = useQuery({
    queryKey: ['category-budgets', scope, monthDate],
    queryFn: () => listCategoryBudgets({ month: monthDate, userId, businessId }),
    enabled: !!userId && !!scope,
  })

  const expenseCategories = useMemo(
    () => (categoriesQuery.data?.expense || []).filter(Boolean),
    [categoriesQuery.data],
  )
  const currencyOptions = useMemo(
    () => (businessCurrencies || []).map((currency) => currency.code).filter(Boolean),
    [businessCurrencies],
  )

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        category,
        currencyCode: currencyCode || currencyOptions[0],
        month: monthDate,
        amount,
        isEnabled: editingBudgetId ? editingBudgetEnabled : true,
      }
      return editingBudgetId
        ? updateCategoryBudget(editingBudgetId, payload)
        : upsertCategoryBudget(payload)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['category-budgets'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
      setAmount('')
      setEditingBudgetId(null)
      setEditingBudgetEnabled(true)
      notify.success('Límite mensual guardado')
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  const toggleMutation = useMutation({
    mutationFn: (budget) => upsertCategoryBudget({
      category: budget.category,
      currencyCode: budget.currency_code,
      month: budget.month,
      amount: budget.amount,
      isEnabled: !budget.is_enabled,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['category-budgets'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  const deleteMutation = useMutation({
    mutationFn: (budget) => deleteCategoryBudget({
      category: budget.category,
      currencyCode: budget.currency_code,
      month: budget.month,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['category-budgets'] })
      queryClient.invalidateQueries({ queryKey: ['category-budget-status'] })
      notify.success('Límite eliminado')
    },
    onError: (error) => notify.error(getSupabaseErrorMessage(error)),
  })

  const canSave = isOwner
    && Boolean(category)
    && Number(amount) > 0
    && Boolean(currencyCode || currencyOptions[0])
    && !saveMutation.isPending

  const startEditing = (budget) => {
    setEditingBudgetId(budget.id)
    setCategory(budget.category)
    setCurrencyCode(budget.currency_code)
    setMonth(budget.month.slice(0, 7))
    setAmount(String(budget.amount))
    setEditingBudgetEnabled(budget.is_enabled !== false)
  }

  const cancelEditing = () => {
    setEditingBudgetId(null)
    setCategory('')
    setCurrencyCode('')
    setAmount('')
    setEditingBudgetEnabled(true)
  }

  const [selectedYear, selectedMonth] = month.split('-')
  const currentYear = new Date().getFullYear()
  const yearOptions = Array.from({ length: 11 }, (_, index) => String(currentYear - 5 + index))
  if (selectedYear && !yearOptions.includes(selectedYear)) yearOptions.push(selectedYear)
  yearOptions.sort()
  const monthOptions = [
    ['01', 'Enero'], ['02', 'Febrero'], ['03', 'Marzo'], ['04', 'Abril'],
    ['05', 'Mayo'], ['06', 'Junio'], ['07', 'Julio'], ['08', 'Agosto'],
    ['09', 'Septiembre'], ['10', 'Octubre'], ['11', 'Noviembre'], ['12', 'Diciembre'],
  ]

  return (
    <Card id="limites-mensuales" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Target className="h-5 w-5" />
          Límites mensuales por categoría
        </CardTitle>
        <CardDescription>
          Opcional: si no configuras límites, GESTIA funciona igual. Define un monto por moneda;
          puedes guardar varios para la misma categoría y mes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isOwner ? (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5">
              <Label htmlFor="budget-month">Mes</Label>
              <Select
                value={selectedMonth}
                onValueChange={(value) => setMonth(`${selectedYear}-${value}`)}
              >
                <SelectTrigger id="budget-month"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-60">
                  {monthOptions.map(([value, label]) => (
                    <SelectItem key={value} value={value}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-year">Año</Label>
              <Select
                value={selectedYear}
                onValueChange={(value) => setMonth(`${value}-${selectedMonth}`)}
              >
                <SelectTrigger id="budget-year"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-60">
                  {yearOptions.map((year) => (
                    <SelectItem key={year} value={year}>{year}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-category">Categoría de gasto</Label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger id="budget-category"><SelectValue placeholder="Selecciona" /></SelectTrigger>
                <SelectContent className="max-h-60">
                  {expenseCategories.map((item) => (
                    <SelectItem key={item} value={item}>{item}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-currency">Moneda</Label>
              <Select value={currencyCode} onValueChange={setCurrencyCode}>
                <SelectTrigger id="budget-currency"><SelectValue placeholder="Selecciona" /></SelectTrigger>
                <SelectContent>
                  {currencyOptions.map((code) => (
                    <SelectItem key={code} value={code}>{code}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget-amount">Límite</Label>
              <Input
                id="budget-amount"
                type="number"
                min="0"
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0.00"
              />
            </div>
            <div className="flex flex-col gap-2 sm:flex-row md:col-span-2 lg:col-span-5">
              <Button onClick={() => saveMutation.mutate()} loading={saveMutation.isPending} disabled={!canSave}>
                {editingBudgetId ? 'Guardar cambios' : 'Guardar límite'}
              </Button>
              {editingBudgetId ? (
                <Button variant="outline" onClick={cancelEditing} disabled={saveMutation.isPending}>
                  <X className="mr-2 h-4 w-4" />
                  Cancelar edición
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Solo el dueño puede configurar límites mensuales.</p>
        )}

        <div className="space-y-2">
          {(budgetsQuery.data || []).map((budget) => (
            <div
              key={budget.id}
              className="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="font-medium break-words">{budget.category}</div>
                <div className="text-sm text-muted-foreground">
                  {budget.amount} {budget.currency_code} · mes {budget.month.slice(0, 7)}
                </div>
              </div>
              {isOwner ? (
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={budget.is_enabled}
                      onCheckedChange={() => toggleMutation.mutate(budget)}
                      aria-label={`Activar límite de ${budget.category}`}
                    />
                    <span className="text-sm">{budget.is_enabled ? 'Activo' : 'Inactivo'}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => startEditing(budget)}
                    aria-label={`Editar límite de ${budget.category} en ${budget.currency_code}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => deleteMutation.mutate(budget)}
                    aria-label={`Eliminar límite de ${budget.category}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          ))}
          {!budgetsQuery.isLoading && !(budgetsQuery.data || []).length ? (
            <p className="text-sm text-muted-foreground">
              Sin límites configurados para este mes.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}

CategoryBudgetsSection.propTypes = {
  isOwner: PropTypes.bool.isRequired,
}
