# 07 — UX estructural pendiente (no se tocó en la Fase 3)

Rediseños que exceden "bajo riesgo". Cada uno requiere decisión de Roberto y su propia sesión.

| Área | Propuesta breve | Esfuerzo |
|---|---|---|
| Finanzas | Separar «Movimientos» (lista) de «Resumen» (tarjetas/gráficas); una sola acción primaria «Nuevo movimiento»; filtros en hoja plegable en móvil. | L (3–4 d) |
| Almacén | Unificar Recibir / Movimiento rápido / Ajuste en un único asistente «Registrar entrada o salida» con 3 pasos; ocultar pestañas avanzadas por plan/rol. | L |
| Mostrador | Modo pantalla completa táctil: catálogo + ticket fijos, cobro en un toque; atajos de teclado en escritorio. | M–L |
| Menú | Reducir a 5 grupos fijos (Inicio, Dinero, Almacén, Tienda, Cuenta); glosario único (Movimiento, Caja, Deuda) aplicado en menú y títulos. | M |
| Sitio Web | Asistente de publicación (3 pasos: datos, productos, publicar) en vez de pestañas con todos los ajustes visibles. | M–L |
| Nomenclatura | Renombrar «Transacción/Operación» → «Movimiento» y «Cuentas» (deuda) → «Por cobrar/pagar» en toda la app, con test que impida regresiones. | M |
| Alturas desktop | Unificar `Button` por defecto a 44 px también con puntero fino (hoy solo `coarse:`); requiere revisar ~100 pantallas con `h-9`/`h-10` fijos. | M |
| PermissionGuard | `action="edit"` se pasa al DOM de `<button>`; filtrarlo en `PermissionGuard`/`ActionButtons`. | S |
