# Plan de Limpieza Técnica — GESTIA
> Generado automáticamente desde análisis de graphify 2026-12-01.
> Ejecutar en orden de fases; cada fase corre sus tests antes de cerrar.

---

## Fase 1 — Dependencias muertas (paralela con Fase 2)
**Rama:** `fix/deps-cleanup`

### Tareas
- [ ] 1.1 Desinstalar `firebase` (`npm uninstall firebase`)
      - Verificar con `grep -r "from 'firebase'" src/` que no hay imports activos
      - Eliminar `firebase-debug.log` si existe
- [ ] 1.2 Eliminar `react-scripts` de `package.json` (legado CRA; el proyecto usa Vite)
- [ ] 1.3 Limpiar `.eslintrc.cjs`: eliminar `extends: ['react-app', 'react-app/jest']` (nodos aislados del grafo)
- [ ] 1.4 `npm run build` — debe pasar sin errores
- [ ] 1.5 `npx vitest run` — todos los tests deben pasar

---

## Fase 2 — Código muerto confirmado por grafo (paralela con Fase 1)
**Rama:** `fix/dead-code`

### Tareas
- [ ] 2.1 Verificar `src/AppMejorado.jsx` no tiene imports activos → eliminar
- [ ] 2.2 Verificar `src/pages/ReportesMejorado.jsx` no tiene imports activos → eliminar
- [ ] 2.3 En `src/utils/fxPrompt.js`: eliminar `fxDisplayFromStored()` y `fxStoredFromDisplay()` (0 importadores en grafo)
- [ ] 2.4 `npx vitest run` — todos los tests deben pasar

---

## Fase 3 — Desacoplar imports de admin (secuencial tras Fases 1+2)
**Rama:** `fix/decouple-admin`

### Contexto
`isSystemAdmin()` vive en `src/services/planRequests.js:L50` junto a lógica de pagos.
`OnboardingWizard` y `SidebarLayout` la alcanzan importando ese módulo entero,
lo que los hace dependientes de lógica de planes sin necesitarla.

### Tareas
- [ ] 3.1 Mover `isSystemAdmin()` a `src/services/permissions.js` (nuevo archivo o unir a uno existente de permisos)
- [ ] 3.2 Actualizar todos los importadores: `planRequests.js`, `OnboardingWizard.jsx`, `SidebarLayout.jsx`, `ProtectedRoute.jsx`, `BillingGate.jsx`
- [ ] 3.3 `npx vitest run` — todos los tests deben pasar

---

## Fase 4 — WMS dead SQL (secuencial, bajo riesgo)
**Rama:** `fix/wms-pending-mark`

### Contexto
Las migraciones `warehouse_a5_wms_lite.sql` definen `get_warehouse_kpis()` y `warehouse_tasks`
que según decisión E1 están ocultos. El código SQL existe en prod pero nada del front lo llama.

### Tareas
- [ ] 4.1 Mover las migraciones WMS-ocultas a un comentario de cabecera `-- WMS E1-PENDING: activar en Fase WMS`
      (No eliminar — ya están aplicadas en prod; solo documentar su estado)
- [ ] 4.2 Registrar en `docs/PENDIENTES_POR_FASES.md` bajo sección WMS que `get_warehouse_kpis` y `warehouse_tasks` son deuda pendiente

---

## Fase 5 — God Hook `useBusiness()` [REQUIERE APROBACIÓN MANUAL]
> No se ejecuta automáticamente. Requiere revisión con Roberto antes de comenzar.

### Diagnóstico
- 108 aristas directas, vecindario de 806 nodos
- Causa raíz del bug histórico de identidad miembro/owner
- Imposible testear componentes individuales sin mockear el contexto completo

### Plan de refactoring propuesto
- [ ] 5.1 Separar `useBusiness()` en hooks especializados:
  - `useBusinessId()` → solo el `businessId` (lo más usado)
  - `useIsOwner()` → flag booleano
  - `useBusinessProfile()` → nombre, logo, settings
- [ ] 5.2 Mantener `useBusiness()` como facade que retorna los 3 (compatibilidad)
- [ ] 5.3 Migrar componente a componente, empezando por los más simples (hojas del grafo)
- [ ] 5.4 Test suite completo en cada migración

**Esta fase es la de mayor impacto pero también mayor riesgo. No automatizar sin aprobación.**

---

## Criterios de éxito globales
- `npm run build` pasa sin warnings de dependencias no resueltas
- `npx vitest run` ≥ 380 tests pasando (igual o mejor que baseline)
- `graphify extract . --code-only --no-viz && graphify cluster-only .` produce menos nodos aislados
- No hay imports de `firebase` en `src/`
- `AppMejorado.jsx` y `ReportesMejorado.jsx` eliminados del árbol
