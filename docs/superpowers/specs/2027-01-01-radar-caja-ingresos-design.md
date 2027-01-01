# Radar de caja: proyectar ingresos + meta de ventas (B + C)

**Fecha:** 2027-01-01 · **Sección:** Copiloto → Radar (`/herramientas`) · **Planes:** Negocio (15 d) y Élite (30/60/90 d)

## Intención y porqué
Hoy el Radar de caja solo proyecta **salidas** (recurrentes + CxP) y apenas entradas
(recurrentes de ingreso + CxC). Un negocio de mostrador cobra al contado, así que no tiene
CxC ni plantillas recurrentes de venta: sus ventas se guardan como `transactions` de ingreso
(«Ventas») que **nunca se proyectan**. Resultado: la línea solo baja y la proyección
"predice" que el negocio fracasa, lo cual es falso y asusta sin motivo.

Queremos que el Radar refleje el negocio real: que incluya las ventas típicas y que, en vez de
una gráfica que asusta, dé un **objetivo accionable** («vende ~X/día para no bajar la caja»).

## Goals
- Añadir una segunda línea **«Esperado»** = comprometido + ventas típicas estimadas desde el
  historial real del negocio, por moneda, convertida a la moneda base.
- Mantener la línea **«Comprometido»** actual (saldo + recurrentes + CxC/CxP) como referencia honesta.
- Mostrar la **meta diaria de equilibrio**: cuánto hay que vender al día para que la caja no baje
  en el horizonte, comparada con lo que se vende típicamente hoy.
- Todo con datos propios del negocio, **sin APIs externas** y **sin migración nueva**.

## Non-goals / anti-goals
- No es un presupuesto ni un pronóstico garantizado: las ventas proyectadas son un **estimado**,
  siempre etiquetado como tal. Nunca presentarlo como certeza.
- No tocar el motor de «comprometido» (no cambiar cómo se calcula el saldo usable ni las CxC/CxP).
- No crear tabla ni RPC nueva: reutilizar `fetchTransactionSums` (RPC `get_transaction_sums`).
- No IA: el Radar sigue siendo determinista.

## Approaches considerados
- **A. Una sola línea que ya incluya ventas típicas.** Simple, pero esconde la diferencia entre
  lo comprometido y lo estimado → menos honesto.
- **B. Doble línea comprometido vs esperado.** Elegido por Roberto. Honesto y claro.
- **C. Meta de ventas / punto de equilibrio.** Elegido por Roberto. Convierte la alarma en objetivo.
- **Descartado:** proyectar por mediana semanal (varias consultas) — sobra para v1; el promedio
  del último mes es suficiente y conservador.

Decisión: **B + C juntas.**

## El cómo (decisiones de diseño)
1. **Ventas típicas/día** (capa de datos, `src/services/cashRadar.js`):
   `fetchTransactionSums({ from: hoy−28d, before: hoy, type: 'income', excludeFx: true, userId, businessId })`.
   Sumar `amount` por moneda (ignorando `status: 'void'`), dividir entre **28** → promedio diario
   por moneda. Convertir a base con la misma regla del Radar (`units_per_base`).
   - Ventana: **28 días** (4 semanas; suaviza días flojos/fuertes). Decisión mía.
   - Qué cuenta: **todas las entradas reales** excepto FX/mensajería/transferencias (eso ya lo hace
     `type:'income'` + `excludeFx`). Se etiqueta **«entradas típicas»**, no «ventas», porque incluye
     cualquier ingreso operativo que el titular registre. Decisión mía; corregible a solo «Ventas» si
     Roberto lo prefiere.
   - Dividir entre la ventana completa (28) es **conservador** (subestima en negocios que no venden
     todos los días): mejor prometer de menos en una proyección de caja.
2. **Motor** (`src/utils/cashRadar.js`, función pura, nuevo parámetro `dailyIncomeBase`):
   - Serie nueva `expected`: igual que `balance` pero sumando `dailyIncomeBase` cada día.
   - `series[i]` pasa a llevar `committed` (lo actual) y `expected`.
   - **Meta de equilibrio** `breakEvenPerDay`: si el comprometido baja en el horizonte,
     `max(0, (startBalance − committedEnd) / horizonDays)`. Es el ingreso/día que mantiene la caja
     plana (en caja, una venta entra completa; el costo de reposición es una salida aparte, así que
     para el flujo de caja el objetivo es bruto, no margen).
   - Devolver también `dailyIncome` (lo típico/día) y `hasIncomeSignal` (si hubo entradas en la ventana).
3. **UI** (`src/components/herramientas/CashRadar.jsx`):
   - Segunda `Area`/línea «Esperado» (verde, `--success`) sobre «Comprometido» (gris punteado).
   - Tarjeta/insight de meta: «Vendes ~{dailyIncome}/día. Para no bajar la caja necesitas
     ~{breakEvenPerDay}/día» con tono verde si dailyIncome ≥ breakEven, ámbar si no.
   - Si `hasIncomeSignal` es false (negocio sin historial de ventas aún): no pintar «Esperado»,
     mostrar nota «Aún no hay suficiente historial de ventas para estimar entradas».
   - Texto de honestidad: «Entradas típicas estimadas desde tu historial; no son ventas garantizadas».
   - Mobile-first: la doble línea y el insight no deben desbordar a 360 px.
4. **Planes:** la línea «Esperado» y la meta de equilibrio se muestran en **Negocio y Élite** (los
   horizontes largos siguen siendo el diferencial Élite). Decisión mía; se puede reservar la meta a
   Élite más adelante si se quiere más diferenciación.

## Qué queda al builder
- TDD en `src/utils/cashRadar.test.js`: serie `expected` = `committed` + ingreso diario acumulado;
  `breakEvenPerDay` correcto cuando baja y 0 cuando sube; `hasIncomeSignal` false sin ingresos;
  conversión de moneda del ingreso diario.
- Ajustar el dominio del eje Y para que incluya el **mínimo del comprometido** (puede ser negativo)
  y el **máximo del esperado**; hoy flotea en 0 y podría ocultar el tramo negativo.
- Cambia la **forma** de la query `['cash-radar']` (la serie ahora lleva `committed`/`expected`):
  revisar si está en la caché persistida de React Query y, si lo está, subir `CACHE_BUSTER`
  (ver memoria project-cache-buster-react-query) para que no se vea lo viejo.
- Verificar en localhost (Copiloto es auth-gated: lo prueba Roberto o se valida con lint/build/tests).
- lint + build + `NODE_OPTIONS=--max-old-space-size=8192 npx vitest run`.
