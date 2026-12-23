# Consejo GESTIA — 03 Marketing, posicionamiento y confianza
Fecha: 2026-12-14 · Modo solo lectura (no se editó código). Todo lo afirmado se verificó en el repo; lo no verificado se marca así.

## Resumen ejecutivo
GESTIA no tiene landing pública: la «portada» es el login/registro (`AuthShell`). El mensaje principal es honesto («Finanzas, inventario y reportes»), pero hay tres problemas reales: (1) los textos legales y la tabla de planes hablan idiomas distintos (Premium/Ultra/Gratuito vs Negocio/Élite/Inicial) y dicen cosas que ya no son ciertas; (2) lo que más vende (Sitio Web y Mostrador, solo Élite) no aparece en la tabla de planes; (3) la tienda pública, el canal viral en Cuba (WhatsApp), no tiene metadatos para compartir. La palabra «contable» sigue en Términos y Privacidad pese al dictamen previo.

## Hallazgos

### MKT-01 · ALTA · Términos y Privacidad usan nombres de plan que ya no existen y contradicen la UI
- Texto: Términos «El Plan Premium se activa únicamente tras…» (`src/pages/Terminos.jsx:~118`, §5.1); «el Plan Gratuito el documento puede incluir una marca de agua… Excel y Word es una función del Plan Premium» (§9.4, `Terminos.jsx:~243`); «Copiloto (Plan Ultra)» (`Terminos.jsx:~55`); «función disponible en el plan Premium» (§3.5, `Terminos.jsx:~93`). Privacidad: «En el plan Ultra, solo cuando usas Copiloto…» (`Privacidad.jsx:16`, `:38`).
- Realidad: la UI y `src/lib/plans.js:2-6` llaman Inicial/Negocio/Élite. Un grep cuenta 17 apariciones de Premium/Ultra/Gratuito en Términos y 8 en Privacidad. El propio §2 y §4.1 usan Inicial/Negocio/Élite: el documento se contradice a sí mismo.
- Riesgo: legal y de confianza. El usuario acepta un contrato que describe planes que no ve.
- Reescritura: unificar en Inicial/Negocio/Élite en todo el texto legal y subir `LEGAL.version` (fuerza re-aceptación; ya es el mecanismo previsto en `src/config/legal.js`).

### MKT-02 · ALTA · Privacidad dice que la IA es solo del plan Ultra, pero el código la da también a Negocio
- Texto: «En el plan Ultra, solo cuando usas Copiloto enviamos a un proveedor de IA…» (`Privacidad.jsx:16`); subprocesador OpenRouter «Solo plan Ultra» (`Privacidad.jsx:38`).
- Realidad: `PlansPanel.jsx` (plan Negocio) lista «15 consultas al asistente del negocio al mes» y «20 fotos de facturas digitalizadas»; `SubscriptionContext.jsx:79-91` pone `ai_tools: true`, `ai_calc_queries: 15` en premium. `Herramientas.jsx:47` ofrece «Copiloto» a Negocio. El §4.2 de Términos también dice que Negocio tiene «cupos limitados de Copiloto/OCR».
- Riesgo: legal (declaración inexacta sobre envío de datos a terceros en EE. UU.). Es el hallazgo de privacidad más serio de esta auditoría.
- Reescritura: «Con los planes Negocio y Élite, solo cuando usas el Copiloto…».

### MKT-03 · ALTA · Privacidad no cubre datos de los compradores de la tienda pública, Google Sign-In ni notificaciones push
- Verificado: `grep` de «push|notificaci|Google|comprador|WhatsApp|Sitio Web» en `Privacidad.jsx` solo devuelve la línea 15 (analytics). Términos solo menciona «catálogo de productos» de Almacén.
- Realidad: `Tienda.jsx` recoge nombre, teléfono y dirección de entrega del cliente final (`catalog_orders`, `delivery_address`); hay login con Google (`GoogleAuthButton`); hay Web Push (`public/push-handler.js`, `AdminPushCard`). Ninguno aparece en subprocesadores ni en «datos que recogemos».
- Riesgo: legal/confianza; además Términos no describe Sitio Web, Mostrador ni Notificaciones como parte del Servicio (§2).
- Reescritura: añadir en §2 de Términos «Sitio Web (tienda pública) y Mostrador (punto de venta)» y en Privacidad un apartado «Datos de tus clientes que recibes por la tienda: tú eres el responsable; nosotros los procesamos». Añadir Google (OAuth) y servicio push a subprocesadores. Revisión por abogado pendiente (ya anotado en CLAUDE.md §5.14).

### MKT-04 · ALTA · Sitio Web y Mostrador (lo más vendible) no figuran en la tabla de planes
- Verificado: `PlansPanel.jsx` 117-160 lista monedas, movimientos, productos, áreas, usuarios, fotos, asistente, radar, reportes. No hay ninguna línea sobre Sitio Web/tienda online ni Mostrador/POS en Élite. Pero `MiTiendaPage.jsx:123` y `MostradorPage.jsx:55` bloquean por «Disponible en el plan Élite».
- Realidad: el usuario Negocio paga y descubre al abrir el menú que la tienda es del plan superior (`navConfig.js:73` «Sitio web y punto de venta Élite», solo en descripción móvil). Quien compara planes no ve el principal diferenciador de Élite.
- Riesgo: conversión (upsell invisible) y reputacional (sensación de bait-and-switch).
- Reescritura: Élite → «Tienda online con tu enlace y pedidos por WhatsApp» y «Mostrador: cobra en persona, también sin internet». Negocio: línea «Sitio Web y Mostrador: disponibles en Élite».

### MKT-05 · ALTA · «Contable» sigue en el texto legal pese al dictamen
- Texto: «plataforma de gestión financiera y contable» (`Privacidad.jsx:51`), «software como servicio (SaaS) de gestión financiera y contable para PYMES» (`Terminos.jsx:23`), «el contenido de tu contabilidad» (`Terminos.jsx:265`, `Privacidad.jsx:257`, `:138`, `:332`).
- Realidad: el producto se autodescribe correctamente en manifest («Gestión de caja, cobros/pagos e inventario», `vite.config.js:38`), README («caja e inventario») y en los PDFs («No constituye un estado financiero preparado mediante contabilidad de partida doble», `documentModel.js:20`). No hay partida doble, asientos, estados oficiales ni facturación electrónica (verificado: no existen en `src`). Términos §11 sí da el descargo «No constituye asesoría contable».
- Riesgo: legal (Decreto 360 / certificación MFP-MINCOM, según dictamen) y de expectativa: el contrato dice «contable», el PDF dice «no es contabilidad».
- Reescritura: «gestión de caja, cobros, pagos e inventario»; «tu información de gestión» en vez de «tu contabilidad».

### MKT-06 · ALTA · La tienda pública no se puede compartir bien: sin Open Graph, sin SEO por tienda
- Verificado: `index.html` solo tiene `<title>Gestia</title>`, sin `description`, `og:*`, `twitter:*`; no hay `robots.txt`, `sitemap`, `netlify.toml` ni edge function (Glob de `public/`, raíz). `public/_redirects` manda `/*` a `/index.html`. `Tienda.jsx:513-526` cambia `document.title` y el favicon solo en cliente.
- Realidad: los rastreadores de WhatsApp/Facebook no ejecutan JS, así que el enlace `/tienda/:slug` se previsualiza como «Gestia» sin imagen ni descripción, en el canal que `Tienda.jsx` usa para todo (pedidos por WhatsApp). Google tampoco ve productos.
- Riesgo: conversión de las tiendas de los clientes (el valor central de Élite) y retención.
- Reescritura: función de borde de Netlify (o prerender) que inyecte `og:title`, `og:description`, `og:image` con el logo/portada de la tienda; mientras tanto, texto `description` genérico en `index.html`.

### MKT-07 · MEDIA · Tono inconsistente en la tienda pública: voseo argentino en un producto cubano
- Texto: «Pedidos por WhatsApp · coordinás pago y entrega» (`Tienda.jsx:702`), «¿Cómo querés recibir el pedido?» (`Tienda.jsx:1306`). El resto usa tuteo: «Guárdalo», «Envías tu pedido».
- Riesgo: reputacional/pulido; es el texto que ven los clientes finales del negocio.
- Reescritura: «coordinas pago y entrega», «¿Cómo quieres recibir el pedido?».

### MKT-08 · MEDIA · «Guárdalo para dar seguimiento» promete un seguimiento que no existe
- Texto: «Tu número de pedido … Guárdalo para dar seguimiento.» (`Tienda.jsx:1190`).
- Realidad: no hay página ni consulta de estado del pedido para el cliente (grep «seguimiento|track» solo da esa línea; no hay RPC pública de estado). El número solo sirve para citarlo por WhatsApp.
- Reescritura: «Guarda este número: menciónalo cuando hables con el negocio.»

### MKT-09 · MEDIA · Propuesta de valor del login: invisible en móvil y genérica en desktop
- Verificado: el hero con «Gestiona tu negocio en un solo lugar. / Finanzas, inventario y reportes — simple y confiable.» (`AuthShell.jsx:~35`) vive en `<aside class="hidden … lg:flex">`: en móvil (el dispositivo principal del público objetivo) solo se ve «Iniciar sesión» o «Crear cuenta / Empieza tu espacio de trabajo en Gestia.» (`Signup.jsx:112`).
- Realidad: no se menciona nada de lo diferencial: funciona sin conexión (PWA + cola offline en Finanzas/Almacén/Mostrador), multimoneda con tasa del día, tienda por WhatsApp. La frase del README «Tu caja y tu inventario, simples y en un solo lugar.» es mejor que la del producto.
- Reescritura (subtítulo móvil y hero): «Tu caja, tu inventario y tu tienda por WhatsApp. En CUP y USD, también sin internet.» Solo afirmar «sin internet» para lo verificado (cola de Finanzas, Mostrador y Movimiento rápido; Recibir con comprobante y Copiloto exigen conexión: `ReceiveGoodsModal.jsx:208`, `Herramientas.jsx:72`).

### MKT-10 · MEDIA · Fricción de registro y activación
- Verificado: registro = correo + contraseña + repetir contraseña + medidor de fuerza + casilla de términos obligatoria + confirmación por correo (enlace válido ~1 h, Términos §3.1) + volver a iniciar sesión (`Signup.jsx:76-100`). Hay botón de Google que lo evita. Después, onboarding de 3 pasos (Negocio, Región, Moneda; solo el nombre es obligatorio, `OnboardingWizard.jsx:221`) y tarjeta «Empieza en 3 pasos» (`Dashboard.jsx:327`). Esto último es bueno.
- Riesgo: el correo de confirmación depende de que el usuario acceda a su correo en el móvil con datos caros; si el enlace caduca, se pierde al usuario. No hay prueba de que se cumpla «primer valor en <10 min»: el flujo lo permite, no hay métrica (no verificado en producción).
- Mejora: destacar Google primero; mensaje de reenvío del enlace más visible tras el registro; quitar «repetir contraseña» (ya hay mostrar/ocultar).

### MKT-11 · MEDIA · Upsell genérico y sin momento contextual claro
- Verificado: botón fijo del sidebar «Mejorar plan» sin beneficio (`SidebarLayout.jsx:~511`); `PremiumFeatureScreen` dice «Pasa a Negocio o Élite para desbloquear esta función y muchas más» (`PremiumFeatureScreen.jsx:16`). Los bloqueos de Sitio Web/Mostrador usan `<a href="/cuenta/plan">` (recarga completa, `MiTiendaPage.jsx:~130`, `MostradorPage.jsx:~58`) en vez de `Link`, lo que rompe la navegación SPA/offline. Cosas bien resueltas: aviso de Radar «15 días en Negocio; 30/60/90 en Élite» (`CashRadar.jsx:168`) y aviso de tope por límite.
- Reescritura: «Mejorar plan» → texto contextual (p. ej. «Vende por WhatsApp con Élite»); sustituir `<a>` por `Link`.

### MKT-12 · MEDIA · Precio en USD con pago «Transferencia nacional»: ambiguo para el cliente cubano
- Verificado: `PlansPanel.jsx:232` «Precios en USD; el pago se confirma fuera de la app»; opciones de pago «Transferencia nacional / Efectivo / Acuerdo comercial» (`:468-470`); Términos §5.2 «transferencia bancaria u otro medio acordado». No se indica en qué moneda/tasa se transfiere en Cuba ni cómo se coordina (solo teléfono/WhatsApp en el formulario).
- Riesgo: conversión (dudas antes de pagar). No se verificó si hay instrucciones en el correo/aviso tras solicitar (fuera del alcance leído).
- Reescritura: línea bajo el precio: «Pagas en CUP al cambio del día o en USD en efectivo; te contactamos por WhatsApp para coordinarlo» (solo si es cierto; confirmar con Roberto).

### MKT-13 · BAJA · Nombre de marca: Gestia vs GESTIA
- Verificado: «Gestia» en `index.html` título, manifest, `apple-mobile-web-app-title`, `receptionReportPdf.js:193` («Generado en Gestia»), `Signup.jsx:112`; «GESTIA» en legal, README, PRODUCT.md, footer de tienda (`Tienda.jsx:959` «Hecho con GESTIA»), `documentModel.js:20`. NexGest/ContaSync: ya no aparecen en `src` (Grep 0 resultados); solo restan en `CLAUDE.md`/`README.md` según lo indicado ahí (no se re-verificó en README por tiempo).
- Reescritura: elegir una forma (recomendado «Gestia» en prosa y logo; «GESTIA» solo en documentos formales) y fijarla en `src/config/legal.js` + una constante de marca.

### MKT-14 · BAJA · Documentación y cabeceras desactualizadas
- `PRODUCT.md` afirma «The public catalog … are new work, not existing functionality» y «no product-image field was found»; hoy la tienda, imágenes y pedidos existen (`Tienda.jsx`, `image_url` en `services/store.js`). `README.md` describe «Saldo Actual (inicial + ingresos − gastos)», mientras el producto usa «Caja cobrada» (CLAUDE.md §5.2). `public/_headers:13-20` fija caché inmutable para iconos `-v3`, pero los activos actuales son `-v5` (`index.html`, `vite.config.js`): los iconos v5 no reciben esas cabeceras.
- Riesgo: bajo; pero PRODUCT.md alimenta a agentes de diseño con información falsa.

### MKT-15 · BAJA · Contacto/soporte: un único Gmail personal, solo en documentos legales
- Verificado: `LEGAL.email = 'soporteprofesional247@gmail.com'` (`src/config/legal.js`), usado solo en Términos/Privacidad. No hay enlace de «Ayuda/Soporte» ni WhatsApp de soporte en login, sidebar o menú (grep de `mailto|wa.me` en `src` fuera de legal: solo WhatsApp de pedidos de tienda). Responsable nombrado como persona física con dirección «10 de Octubre, La Habana» (transparente; buena señal de confianza, pero sin canal ágil).
- Mejora: «Ayuda» en Cuenta + WhatsApp de soporte; correo con dominio propio cuando haya dominio.

### MKT-16 · BAJA · Retención: avisos útiles pero sin hábito semanal
- Verificado: centro de notificaciones con tipos (stock bajo, pago recurrente, pedido de tienda, ciclo del plan; `notificationTypes.js`), sonido apagado por defecto, push opcional. No hay resumen semanal ni hito (p. ej. «tu primera semana») ni correos de reactivación; `period_close_due` está definido con default apagado.
- No hay datos para medir retención (no verificado).

## Matriz promesa → estado
| Promesa (dónde) | Estado | Evidencia |
|---|---|---|
| «Finanzas, inventario y reportes» (AuthShell) | Cumple | módulos Finanzas, Almacén, Reportes activos |
| «Gestión financiera y contable» (Términos §2, Privacidad) | No cumple | sin partida doble ni estados oficiales; PDFs lo desmienten (`documentModel.js:20`) |
| Offline (PWA; no se anuncia al usuario) | Parcial | Finanzas, Movimiento rápido, Mostrador encolan; Recibir con comprobante y Copiloto requieren red; adjuntos no |
| Multimoneda | Cumple / Parcial | Inicial 1 moneda, Negocio/Élite sin tope; cambio de moneda con tasa del día obligatoria |
| Reportes + exportación PDF/Excel/Word | Cumple | Excel/Word solo Negocio (`Reportes.jsx:94`); PDF con marca de agua en Inicial; la ficha del plan no lo dice |
| Auditoría («historial de cambios») | Cumple | solo Negocio/Élite (`LogsMejorado.jsx:392`) |
| Equipo/roles | Cumple | Negocio 5 usuarios, Élite 10; Inicial 0 |
| Tienda web con pedidos por WhatsApp | Cumple, no anunciada en planes | solo Élite (`MiTiendaPage.jsx:123`) |
| «Guárdalo para dar seguimiento» (tienda) | No cumple | no hay consulta de estado para el cliente |
| «Pedir no es comprar; confirman antes» (tienda) | Cumple | el pedido queda pendiente hasta `accept_store_order` |
| Mostrador/POS | Cumple, no anunciado en planes | solo Élite |
| Copiloto/IA (Privacidad: «solo Ultra») | No cumple (texto legal) | Negocio también lo tiene |
| «Cada negocio aislado» (Privacidad) | No verificado aquí | corresponde a la auditoría de seguridad/RLS |
| Plan «Ahorra 20 %» anual | Cumple | `plans.js`, migración `20261029` (el comentario de `20260620` aún dice 15 %, ya superado) |
| Compartir tienda (SEO/OG) | No cumple | sin metadatos por tienda |

## 5 mejoras de mensaje de mayor impacto
1. Unificar nombres de plan y corregir la declaración de IA en Términos/Privacidad (MKT-01, 02) y subir `LEGAL.version`. Es lo único con riesgo legal directo y cuesta pocas líneas.
2. Cambiar «contable/contabilidad» por «gestión de caja, cobros, pagos e inventario» en el texto legal (MKT-05), alineado con el dictamen y con los PDFs.
3. Poner Sitio Web y Mostrador en las fichas de plan, con upsell contextual (MKT-04, 11): es la razón principal para pasar a Élite.
4. Permitir que el enlace de la tienda se comparta con vista previa en WhatsApp (OG por tienda) (MKT-06): multiplica el canal de cada cliente de pago.
5. Reescribir la propuesta de valor del registro, visible también en móvil: «Tu caja, tu inventario y tu tienda por WhatsApp. En CUP y USD, también sin internet» (MKT-09), acompañada de registro más corto/Google primero (MKT-10).
