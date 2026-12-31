# Clientes (Élite): plan de construcción

**Goal:** ficha de cliente que se arma sola con sus compras, quién compra más, quién dejó de venir y WhatsApp a un toque.
**Architecture:** dos RPC de solo lectura (sin tablas ni triggers) devuelven números; la clasificación y los textos viven en
utilidades puras; la página pagina en memoria con `ResponsiveListing`.
**Spec:** `docs/superpowers/specs/2026-12-26-clientes-elite-design.md`. **Ejecución:** nativa, en esta sesión.

## Restricciones
- No tocar `Tienda.jsx`, `PlansPanel.jsx`, `submit_public_catalog_order`, `accept_store_order`, `register_counter_sale`.
- Nada escrito en producción sin OK. Solo titular y Élite, exigido en la base (`42501`).
- Nunca sumar monedas. Teléfono fuera de URL y fuera de la caché persistida.

## Review Focus
1. Número extranjero o de 9 cifras: no se mezcla con un cubano (`phoneCu.test.js`, prueba SQL).
2. Ticket con varias monedas o cobros: una sola compra (prueba SQL).
3. Titular cuyo plan venció: error claro, no pantalla rota (`ClientesPage.test.jsx`).
4. La migración aún no está aplicada: aviso amable (`ClientesPage.test.jsx`).
5. Persona quitada que vuelve a comprar: sigue fuera (prueba SQL).

## Tareas
- [x] **1. Reglas puras.** `src/utils/phoneCu.js` → `phoneKey(value): string|null` (dígitos internacionales: «5355555555»),
  `formatPhoneKey(key)`. `src/utils/customers.js` → `customerStatus(c, today)` → `{ code: 'active'|'new'|'lost', days, limit, reason }`,
  `defaultCurrency(list)`, `currenciesOf(list)`, `filterCustomers(list, { filter, currency, search, today })`,
  `customerWhatsappUrl(c, { businessName, status })`. Tests al lado.
- [x] **2. Base.** `supabase/migrations/20270123_customer_history.sql` con `private.customer_phone_key`,
  `private.customer_purchases`, `private.customer_people`, `private.assert_customers_access`, `public.get_customers()`,
  `public.get_customer_detail(text)`. Prueba `supabase/tests/customer_history_prod_rollback.sql`, ejecutada en PGlite.
- [x] **3. Página.** `src/services/customers.js`, `src/pages/ClientesPage.jsx`, `src/components/clientes/CustomerSheet.jsx`,
  ruta `/clientes`, ítem `eliteOnly` en `navConfig.js`, `NEVER_PERSIST` + `'customers'`. Tests de página y menú.
- [x] **4. Mostrador.** `CustomerPicker` pasa a `src/components/mostrador/CustomerPicker.jsx`: busca por teléfono y crea
  «Nuevo cliente» (en línea y `finanzas.create`); reutiliza el contacto si el teléfono existe. Test.
- [x] **5. Cierre.** Revisión visual 360/414/escritorio en claro y oscuro con datos de prueba, `CLAUDE.md` §5.21, lint, suite, build.
