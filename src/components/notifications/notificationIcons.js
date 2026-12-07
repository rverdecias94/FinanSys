import {
  Bell, CalendarClock, BadgeCheck, HandCoins, Wallet, TrendingUp, Users, PackageMinus,
  PackageX, Warehouse, ClipboardList, ShoppingBag, Truck, Store, UserPlus, Mail, UserMinus,
  Crown, CreditCard, Coins, CalendarCheck, CloudOff, ShieldCheck, Building2,
} from 'lucide-react'

const ICONS = {
  recurring_due: CalendarClock,
  recurring_auto_registered: BadgeCheck,
  receivable_overdue: HandCoins,
  payable_overdue: HandCoins,
  account_low_balance: Wallet,
  expense_unusual: TrendingUp,
  member_finance_activity: Users,
  stock_low: PackageMinus,
  stock_out: PackageX,
  member_stock_activity: Warehouse,
  stock_count_diff: ClipboardList,
  store_order_new: ShoppingBag,
  store_order_shipping: Truck,
  store_order_decision: Store,
  member_joined: UserPlus,
  invitation_expiring: Mail,
  member_removed: UserMinus,
  plan_cycle: Crown,
  plan_payment_confirmed: CreditCard,
  fx_rate_missing: Coins,
  period_close_due: CalendarCheck,
  offline_sync: CloudOff,
  admin_new_business: Building2,
  admin_payment_request: CreditCard,
  admin_free_subscription: ShieldCheck,
}

export function iconForNotification(type) {
  return ICONS[type] || Bell
}

/** Tokens de color por severidad (nunca hex; funciona en claro/oscuro). */
export const SEVERITY_STYLES = {
  info: 'bg-primary/10 text-primary',
  success: 'bg-success/15 text-success',
  warning: 'bg-warning/15 text-warning',
  critical: 'bg-destructive/15 text-destructive',
}
