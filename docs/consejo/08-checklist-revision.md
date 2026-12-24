# 08 — Checklist de revisión manual (2026-12-15)

Nada de UI/UX se vio renderizado (el preview no tiene sesión Supabase). Revisar en móvil (375 px, o modo responsive de Chrome) y en escritorio, claro y oscuro.

## 1. Pantallas a revisar
| # | Pantalla | Qué mirar |
|---|---|---|
| 1 | Login / cualquier pantalla (modo claro) | Texto secundario más suave que el principal; ámbar legible; botón secundario distinguible de la tarjeta |
| 2 | Menú (sidebar y barra inferior móvil) | 5 grupos: Inicio, Dinero, Almacén, Tienda, Cuenta; 5 pestañas sin cortarse a 360 px; Mostrador a 2 toques; contador de notificaciones; hoja de Cuenta con scroll; usuario Editor sin Cuenta |
| 3 | Finanzas | Un solo botón primario «Nuevo movimiento» + menú «Más»; pestañas Movimientos / Resumen; filtros plegables en móvil; KPI 2×2 con importes largos |
| 4 | Modal «Nuevo movimiento» | Modo simple; «Más opciones» despliega el resto; al editar se ve todo; estado Pagado/Por cobrar |
| 5 | Almacén | Botón «Registrar entrada o salida» + asistente; «Nuevo producto» arriba; menú «Más»; KPI y filtros plegados en móvil; Comprobantes/Alertas solo con permiso |
| 6 | Mostrador (móvil) | Barra de cobro fija sobre la navegación; hoja del ticket con teclado abierto; no tapa la píldora «Sin conexión»; chips de stock bajo |
| 7 | Mostrador (escritorio) | Ticket fijo al lado; Cobrar siempre visible; F2/Ctrl+Enter, F3, F4 |
| 8 | Sitio Web | Sin publicar: asistente de 3 pasos; publicada: abre en Pedidos; Ajustes con 4 secciones plegables y un «Guardar cambios» por sección; mapa; modo oscuro |
| 9 | Planes (/cuenta/plan) | Tabla con Sitio Web y Mostrador solo en Élite |
| 10 | Términos y Privacidad | Nombres Inicial/Negocio/Élite; secciones nuevas (Google, push, compradores); pide re-aceptar |
| 11 | Tienda pública /tienda/:slug | Tuteo; texto «Menciónalo si hablas con el negocio sobre tu pedido» |
| 12 | Filas de filtros y formularios (Dashboard, Equipo, Reportes, Logs, Contactos, Por cobrar/pagar, Recurrentes) | Mismas alturas (40 px escritorio, 44 px táctil), nada desalineado |
| 13 | Reportes | Vista previa: nombres de categoría con `<` o `&` se ven como texto |
| 14 | Panel de inicio | Accesos rápidos filtrados por permiso (probar con un miembro) |
| 15 | Entrar con un miembro sin permiso a una URL | Aviso «No tienes acceso a esa sección» y vuelve al inicio |

## 2. Datos a comprobar
- Presupuestos y Nómina: un gasto/sueldo del último día del mes cuenta en ese mes.
- Finanzas: una venta del Mostrador del día 1 aparece en su mes, no en el anterior.
- Caja cobrada USD: 2222.86 tras corregir la fila 148 (era 2223.00).
- Un pago a una cuenta por pagar con tasa distinta: la «Diferencia de cambio» tiene el signo correcto.

## 3. Fuera de la app
- Netlify: tras el despliegue, la app y el escáner con cámara funcionan con las cabeceras nuevas.
- Abogado: revisar Términos y Privacidad (en especial §3.8 de Privacidad).

## 4. Decisiones abiertas
- «Salida» y «Ajustar» en Almacén: ¿dentro del asistente o en «Más»?
- «Estado» (Pagado/Por cobrar) en el modal: ¿al modo simple?
- CSP completo y SEC-11 (UUID del titular en URLs de imágenes).
- Descripción del permiso «Crear transacciones» (viene de BD, requiere migración).
- Bucket `transaction-images` público (SEC-08), SEC-06, ECO-09 y ECO-10.
