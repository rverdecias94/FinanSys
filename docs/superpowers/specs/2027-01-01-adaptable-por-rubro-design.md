# Adaptable por rubro — diseño

Fecha: 2027-01-01
Autor: Roberto + Claude (brainstorming)
Estado: **propuesta, pendiente de aprobación**

## Intención y el porqué

Hoy varios textos, ejemplos, categorías y unidades de GESTIA dan por sentado
que el negocio **vende comida** (p. ej. el botón «Producto elaborado», las
unidades «Porción/Taza/Plato/Vaso», las categorías «Comida/Bebidas/Café/Postres»,
el placeholder «Ej. Café con leche», el aviso «uso interno: cocina, buffet,
insumos»). Eso hace que una tienda de **ropa, zapatos, bisutería, ferretería,
misceláneas o servicios** sienta que la app «no es para ella», aunque
funcionalmente sí le sirve.

El objetivo es que GESTIA **se sienta para cualquier PYME**: palabras y ejemplos
neutros, y un **rubro** opcional que precargue sugerencias adecuadas al tipo de
negocio, sin quitarle libertad para editar todo.

## Objetivos

- Ningún texto visible debe presuponer un único rubro.
- El negocio puede elegir su **rubro** una vez; eso **precarga** categorías y la
  unidad de venta sugerida, y ajusta algún texto de ayuda.
- Los **placeholders de texto libre** (nombre de producto, de área, etc.) quedan
  **siempre neutros**, sin nombrar ningún producto concreto.
- Renombrar «Producto elaborado» a un nombre neutro que sirva a todos los rubros.
- Los negocios ya existentes (sin rubro) quedan en «General»: todo neutro, sin
  romper nada.

## No-objetivos

- **No** mostrar/ocultar ni renombrar módulos según el rubro (eso era el enfoque B,
  descartado). Todos los rubros ven los mismos módulos.
- **No** cambiar ninguna RPC de venta, de almacén ni de tienda.
- **No** renombrar identificadores internos (`is_prepared`, `PreparedProducts`,
  `preparedProducts.js`, columnas de BD): solo cambia el **texto visible**.
- **No** tocar las unidades de Almacén (caja, saco, guacal, jaba, parle…): ya son
  genéricas/cubanas, no de comida.

## Anti-objetivos (qué sería un fracaso aunque «funcione»)

- Que el rubro se vuelva una **jaula**: si elegir «Ropa» impide registrar algo que
  el negocio sí vende, fallamos. El rubro es **sugerencia**, nunca restricción.
- Añadir un eje de complejidad (rubro) que multiplique los casos de prueba del
  menú (plan × rol × permisos × rubro) → por eso se descartó B.
- Esconder u obstaculizar datos ya creados por un negocio existente.

## Restricciones

- UI **mobile-first y pixel-perfect**: probar a ~375 px y desktop, nada solapado
  ni desbordado, campos de igual altura, modo claro/oscuro, tokens de color.
- **Todo el texto visible en español**; dinero con el código de moneda al final.
- Implementar **de lo más simple a lo más complejo**; probar en `localhost`.
- Auto-mode bloquea `npx supabase db push` directo a prod: **este diseño evita
  migración** (ver Almacenamiento). Si en el futuro hiciera falta una columna, la
  aplica Roberto a mano.

## Enfoques considerados

- **A — Rubro como preset de arranque (ELEGIDO).** El negocio elige su rubro una
  vez; precarga categorías/unidad sugeridas y neutraliza nombres; luego edita
  libre. Escribe en el mismo punto de `isNavItemVisible`/settings que ya existe.
  Riesgo mínimo, no toca ventas. Es además la base que B necesitaría.
- **B — El rubro gobierna la interfaz.** Además muestra/oculta y renombra
  secciones por rubro. Descartado: los rubros listados usan casi los mismos
  módulos, así que aporta poco y multiplica los casos de prueba del menú (ya hay
  historial de bugs de «grupo vacío»), y ocultar módulos pone en riesgo datos ya
  creados.
- **C — Taxonomía 100 % configurable.** El negocio arma sus categorías/unidades
  desde cero. Descartado: sobreingeniería (las categorías de Almacén ya se editan)
  y no resuelve la primera impresión del recién llegado.

**Decisión de Roberto (2027-01-01): A.** B quirúrgico (reglas por rubro puntuales)
queda como opción futura, solo si un negocio real lo pide.

## Diseño

### Almacenamiento del rubro (sin migración)

El rubro se guarda en `business_settings.company.industry` (string con la clave
del rubro; p. ej. `'ropa'`). `company` ya es un jsonb que `getBusinessSettings`
devuelve entero y `upsertBusinessSettings` persiste, así que **no hace falta
migración ni tocar RPCs**. Valor ausente/desconocido = `'general'` (todo neutro).

### Catálogo de rubros + mapeos (cliente puro)

Nuevo módulo `src/utils/industries.js` (lógica pura, con tests), única fuente:

- `INDUSTRIES`: lista de `{ value, label }`. Propuesta inicial:
  - `general` — General / otro (por defecto)
  - `comida` — Comida / cafetería
  - `ropa` — Ropa y calzado
  - `bisuteria` — Bisutería y accesorios
  - `belleza` — Belleza y cosméticos
  - `ferreteria` — Ferretería y hogar
  - `miscelanea` — Tienda general (misceláneas)
  - `servicios` — Servicios
- `productCategoriesFor(industry)`: categorías **sugeridas** del catálogo para ese
  rubro (siempre incluye «Otros»). Sustituye al `PREPARED_CATEGORIES` hardcodeado.
  `general` → lista genérica corta (p. ej. `['Productos', 'Servicios', 'Otros']`).
- `defaultSaleUnitFor(industry)`: unidad de venta por defecto del producto «sin
  almacén» (p. ej. `comida`→`portion`, el resto→`unit`). No restringe la lista.
- `normalizeIndustry(value)`: desconocido → `'general'`.

Las **categorías de Almacén** no se tocan (ya son editables por el negocio); como
mejora opcional de Fase 2 se pueden **sembrar** sugerencias del rubro cuando el
negocio aún no tiene ninguna.

### Dónde se elige el rubro

- **Perfil de la Empresa** (`/cuenta/negocio`): un `Select` «Tipo de negocio»
  junto a los datos de la empresa (se guarda en `company.industry`). Es el lugar
  canónico y editable siempre.
- **Onboarding** (`OnboardingWizard`, paso 1 — datos de la empresa): el mismo
  `Select`, **opcional**, con ayuda «Esto solo precarga sugerencias; puedes
  cambiarlo luego». No añade un paso nuevo (se mete en el paso que ya existe).

### Qué adapta el rubro (solo sugerencias)

1. Categorías del producto «sin almacén» (hoy `PREPARED_CATEGORIES`) →
   `productCategoriesFor(industry)`.
2. Unidad de venta **por defecto** de ese producto → `defaultSaleUnitFor(industry)`
   (la lista completa de unidades sigue disponible).
3. (Fase 2, opcional) sembrar categorías de Almacén sugeridas si no hay ninguna.

### Qué queda SIEMPRE neutro (independiente del rubro)

Cambios de texto, sin lógica de rubro:

| Archivo:línea | Hoy | Queda |
|---|---|---|
| [MiTiendaPage.jsx:697](src/pages/MiTiendaPage.jsx:697) | botón «Producto elaborado» | nuevo nombre neutro (ver abajo) |
| [MiTiendaPage.jsx:721](src/pages/MiTiendaPage.jsx:721) | «Agrega un producto elaborado (café, comida)» | neutro, sin «café, comida» |
| [PreparedProducts.jsx:304](src/components/tienda/PreparedProducts.jsx:304) | «Nuevo/Editar producto elaborado» | nuevo nombre neutro |
| [PreparedProducts.jsx:306](src/components/tienda/PreparedProducts.jsx:306) | «Café, comida, postres…» | «Productos que vendes sin controlar existencias en Almacén. Tú pones cuántos tienes cada día.» |
| [PreparedProducts.jsx:321](src/components/tienda/PreparedProducts.jsx:321) | placeholder «Ej. Café con leche» | «Nombre del producto» |
| [preparedProducts.js:18](src/utils/preparedProducts.js:18) | `PREPARED_CATEGORIES` fijas de comida | derivadas de `industries.js` |
| [stockUnit.js:38](src/utils/stockUnit.js:38) | `PREPARED_STOCK_UNITS` con «Unidad» al final | poner «Unidad» primero (default genérico); el resto queda como opción |
| [ProductModal.jsx:329](src/components/almacen/ProductModal.jsx:329) | «uso interno (cocina, buffet, insumos)» | «Apágalo si es solo para uso interno (no se vende al cliente).» |
| [AreaModal.jsx:284](src/components/inventario/AreaModal.jsx:284) | «Ej: Equipos oficina, Suministros cocina…» | «Ej: Oficina, Almacén, Sala 2…» |

### Renombrado de «Producto elaborado»

Solo texto visible (no identificadores). Propuestas (decisión de Roberto):

- **«Producto del día»** (recomendado: amigable, transmite «tú fijas cuántos hay
  hoy»; sirve a comida y a no-comida).
- «Producto sin almacén» (máximamente neutro, más técnico).
- «Producto de venta rápida».

### Negocios existentes

Sin `company.industry` → `general`: categorías genéricas, unidad `unit`, todo el
texto neutro. Igual que hoy pero sin el sesgo de comida. No hay dato que migrar.

## Fases (simple → complejo)

- **Fase 0 — Neutralizar y renombrar (sin rubro, sin migración).** Todos los
  cambios de la tabla de arriba + renombrado. Entrega valor de inmediato y es casi
  todo el impacto visible. Para elaborados, las categorías pasan a la lista
  `general` provisional hasta la Fase 2.
- **Fase 1 — Guardar y elegir el rubro.** `industries.js`, `Select` en Perfil de
  la Empresa y en el onboarding, guardar en `company.industry`.
- **Fase 2 — Presets por rubro.** `productCategoriesFor` y `defaultSaleUnitFor`
  alimentan el modal de producto «sin almacén»; (opcional) sembrar categorías de
  Almacén.

## Qué se deja al implementador

- Texto exacto final de cada cadena neutra (respetando español y tono no técnico).
- Mapa concreto de categorías por rubro en `industries.js` (arrancar corto; el
  negocio edita).
- Detalle de UI del `Select` de rubro (orden, ayuda) cumpliendo pixel-perfect.

## Pruebas

- `npm run lint`, `npm run build`, `npx vitest run` (con
  `NODE_OPTIONS=--max-old-space-size=8192` si pesa).
- Tests de `industries.js` (mapeos, normalización) y de `preparedProducts`/
  `PreparedProducts` actualizados.
- Verificación manual en `localhost` a **375 px y desktop**: modal de producto
  «sin almacén», Perfil de la Empresa, onboarding, Almacén (switch), Inventario
  (área).
