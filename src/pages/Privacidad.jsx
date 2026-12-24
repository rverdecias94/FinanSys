import { Link } from 'react-router-dom'
import { Check, X } from 'lucide-react'
import LegalLayout, { Callout } from '@/pages/legal/LegalLayout'
import { LEGAL } from '@/config/legal'
import { cn } from '@/lib/utils'

const resumen = [
  { ok: true, text: 'Usamos tus datos solo para prestarte el Servicio (gestionar tu negocio) y para mantenerlo seguro.' },
  { ok: true, text: 'Tus contraseñas se guardan cifradas por nuestro proveedor de autenticación; nunca las vemos ni se almacenan en texto legible.' },
  { ok: true, text: 'Cada negocio está aislado del resto mediante seguridad a nivel de base de datos.' },
  { ok: true, text: 'Personal autorizado de GESTIA puede acceder técnicamente a la información de los negocios, solo para operar, dar soporte, proteger y administrar el Servicio (sección 7).' },
  { ok: false, text: 'No modificamos tu información de gestión (transacciones, productos, contactos, saldos) salvo que tú nos lo pidas, con las únicas excepciones legales y de seguridad de la sección 7.' },
  { ok: false, text: 'No vendemos tus datos.' },
  { ok: false, text: 'No mostramos publicidad ni usamos rastreadores publicitarios de terceros.' },
  { ok: false, text: 'No usamos herramientas de analítica de terceros (como Google Analytics).' },
  { ok: true, text: 'En los planes Negocio y Élite, solo cuando usas Copiloto enviamos a un proveedor de IA el texto de tu pregunta (solo si el asistente no la reconoce por sí mismo) o el texto del comprobante que tú eliges. No le enviamos tus saldos, movimientos ni otros datos del negocio: las cifras de las respuestas se calculan en GESTIA. El OCR de fotos se hace en tu dispositivo; no enviamos la imagen.' },
  { ok: false, text: 'No recogemos ni almacenamos datos de tarjetas de crédito o débito.' },
]

const subprocesadores = [
  {
    nombre: 'Supabase (Supabase Inc.)',
    uso: 'Base de datos, autenticación, almacenamiento de archivos y envío de correos del sistema (confirmación de cuenta y recuperación de contraseña).',
    lugar: 'EE. UU.',
  },
  {
    nombre: 'Netlify (Netlify Inc.)',
    uso: 'Alojamiento (hosting) y distribución de la aplicación.',
    lugar: 'EE. UU.',
  },
  {
    nombre: 'ipify (api.ipify.org)',
    uso: 'Obtención de la dirección IP pública para los registros de auditoría.',
    lugar: 'Internet',
  },
  {
    nombre: 'OpenRouter (OpenRouter, Inc.)',
    uso: 'Solo planes Negocio y Élite y solo bajo tu acción: enruta a un modelo de lenguaje el texto de tu pregunta (cuando el asistente no la reconoce por sí mismo, junto con el tipo de la pregunta anterior para entender seguimientos) o el texto del comprobante. No enviamos los datos de tu negocio, fotos ni archivos completos; el OCR corre en tu navegador. No usamos esos datos para publicidad.',
    lugar: 'EE. UU. / según el modelo que atienda la petición',
  },
  {
    nombre: 'Google (Google LLC)',
    uso: 'Solo si eliges «Continuar con Google»: Google verifica tu identidad y nos entrega tu correo (y el nombre de tu cuenta de Google, si lo comparte) para crear o abrir tu cuenta. No accedemos a tus contactos, correos ni archivos de Google.',
    lugar: 'EE. UU.',
  },
  {
    nombre: 'Servicio de notificaciones push de tu navegador',
    uso: 'Solo si activas las notificaciones push en un dispositivo: el aviso viaja por el servicio push del fabricante de tu navegador (por ejemplo Google, Apple o Mozilla) hasta ese dispositivo.',
    lugar: 'Según tu navegador',
  },
]

export default function Privacidad() {
  const mailto = `mailto:${LEGAL.email}`

  return (
    <LegalLayout title="Política de Privacidad">
      <h2>1. Quiénes somos</h2>
      <p>
        {LEGAL.responsable} (el “Responsable”, “nosotros”) es el titular y operador de{' '}
        <strong>{LEGAL.producto}</strong>, una plataforma de gestión financiera y de inventario
        para pequeñas y medianas empresas.
      </p>
      <p>
        Esta Política explica qué datos recogemos, con qué finalidad, con quién los compartimos, cuánto
        tiempo los conservamos y qué derechos tienes.
      </p>
      <p>
        <strong>Contacto en materia de privacidad:</strong> <a href={mailto}>{LEGAL.email}</a>
      </p>

      <h2>2. Resumen rápido</h2>
      <p>Para que lo tengas claro desde el principio:</p>
      <Callout>
        <div className="space-y-2.5">
          {resumen.map((item, i) => (
            <div key={i} className="flex items-start gap-3">
              {item.ok ? (
                <Check className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              ) : (
                <X className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
              )}
              <span className="text-[15px] leading-relaxed text-muted-foreground">{item.text}</span>
            </div>
          ))}
          <p className="pt-1 text-xs leading-relaxed text-muted-foreground">
            Nota de transparencia: para la trazabilidad de seguridad usamos un servicio externo puntual
            que nos indica tu dirección IP (no es publicidad ni analítica). Lo detallamos en las
            secciones 3.4 y 8.
          </p>
        </div>
      </Callout>

      <h2>3. Qué datos recogemos</h2>

      <h3>3.1. Datos de tu cuenta</h3>
      <ul>
        <li>
          <strong>Correo electrónico</strong> (es tu identificador de acceso).
        </li>
        <li>
          <strong>Contraseña</strong>, almacenada de forma cifrada (con técnicas de <em>hashing</em>)
          por nuestro proveedor de autenticación. No tenemos acceso a tu contraseña en texto legible.
        </li>
      </ul>

      <h3>3.2. Datos del perfil de tu negocio (opcionales, los introduces tú)</h3>
      <p>
        En la configuración puedes añadir: nombre comercial, nombre legal, identificación fiscal
        (RFC/RUC/NIT), teléfono, correo de contacto del negocio, logotipo y región (país,
        provincia/estado y ciudad).
      </p>

      <h3>3.3. Información que tú introduces para gestionar tu negocio (“tu contenido”)</h3>
      <ul>
        <li>
          Transacciones financieras: importes, fechas, categorías, descripciones, estados de
          cobro/pago y vencimientos.
        </li>
        <li>Productos, existencias, costos, movimientos de almacén y ventas.</li>
        <li>
          <strong>Contactos</strong> (clientes y proveedores): nombre, correo, teléfono y notas (ver
          sección 6 sobre datos de terceros).
        </li>
        <li>Saldos, monedas y tasas de cambio.</li>
        <li>
          <strong>Archivos</strong> que adjuntes (por ejemplo, comprobantes de transacciones) y tu
          logotipo, almacenados en nuestro proveedor de almacenamiento.
        </li>
      </ul>

      <h3>3.4. Datos de uso y técnicos</h3>
      <ul>
        <li>
          <strong>Dirección IP:</strong> se obtiene a través de un servicio externo
          (api.ipify.org) y se guarda en los <strong>registros de auditoría</strong> de tu cuenta para
          fines de seguridad y trazabilidad. Es un dato “al mejor esfuerzo”: si el servicio no
          responde, puede no registrarse.
        </li>
        <li>
          <strong>Registros de auditoría (logs):</strong> qué acción se realizó, sobre qué recurso, en
          qué área, el valor anterior y el nuevo, el correo de quien la hizo, la fecha/hora y la
          dirección IP.
        </li>
        <li>
          <strong>Métricas de uso de tu cuenta:</strong> contadores y fechas de actividad (por
          ejemplo, cuántos registros has creado, qué módulos usas, tu plan y la fecha de tu última
          actividad). Son datos de uso, <strong>no el contenido</strong> de tu información de gestión: no
          incluyen el detalle de tus importes, clientes ni descripciones. Las generamos nosotros,
          dentro de la propia Plataforma, sin herramientas de analítica de terceros.
        </li>
        <li>
          <strong>Almacenamiento en tu navegador:</strong> datos técnicos necesarios para que el
          Servicio funcione (ver sección 11).
        </li>
        <li>
          <strong>No recogemos</strong> el tipo de navegador/dispositivo (<em>user-agent</em>) ni tu
          geolocalización.
        </li>
      </ul>

      <h3>3.5. Datos de suscripción y pagos</h3>
      <ul>
        <li>Tu plan (Inicial/Negocio/Élite), ciclo, estado y fechas.</li>
        <li>
          En las solicitudes de plan Negocio o Élite: el ciclo deseado, el medio de pago que declares, un teléfono y
          correo de contacto, notas y una referencia de pago en texto.
        </li>
        <li>En Negocio y Élite: contadores de uso mensual de Copiloto (páginas de importación y consultas al asistente).</li>
        <li>Historial de pagos: importe, ciclo, periodo, fecha, método y referencia.</li>
        <li>
          <strong>No recogemos ni almacenamos números de tarjeta, CVV ni credenciales bancarias.</strong>{' '}
          El pago se realiza por transferencia u otro medio acordado, fuera de la Plataforma.
        </li>
      </ul>

      <h3>3.6. Inicio de sesión con Google (opcional)</h3>
      <p>
        Puedes crear tu cuenta o entrar con tu cuenta de Google en lugar de una contraseña. En ese
        caso recibimos de Google tu <strong>correo electrónico</strong> y, si tu cuenta lo comparte,
        tu nombre, y los usamos como identificador de acceso. No guardamos tu contraseña de Google ni
        accedemos a tus contactos, correos o archivos de Google. El tratamiento que Google haga de tus
        datos se rige por su propia política de privacidad.
      </p>

      <h3>3.7. Notificaciones push (opcional)</h3>
      <p>
        Si activas las notificaciones push en un dispositivo, tu navegador te pide permiso y,
        solo si lo concedes, guardamos en tu cuenta los datos técnicos de esa suscripción (el
        identificador que asigna tu navegador y las claves necesarias para enviarte avisos) para
        poder notificarte, por ejemplo, de pedidos o recordatorios de tu negocio. Puedes desactivarlas
        en cualquier momento desde la aplicación o desde los permisos de tu navegador, y se elimina la
        suscripción de ese dispositivo.
      </p>

      <h3>3.8. Compradores de la tienda pública (Sitio Web)</h3>
      <p>
        Si un negocio con plan Élite publica su tienda, quien compra <strong>no necesita crear
        cuenta</strong>. Al enviar un pedido, el formulario recoge: <strong>nombre</strong>, un{' '}
        <strong>dato de contacto</strong> (teléfono o WhatsApp), la <strong>dirección de
        entrega</strong> (solo si eliges entrega por mensajería), una nota opcional y los productos
        pedidos. Esos datos se guardan en el pedido del negocio al que se lo envías y solo los ve ese
        negocio (el titular de la cuenta); el negocio puede escribirte por WhatsApp para coordinar
        pago y entrega. Si pagas por <strong>transferencia</strong>, la tienda te pedirá una{' '}
        <strong>foto del comprobante</strong>: se reduce de tamaño en tu dispositivo, se guarda en
        el almacenamiento de {LEGAL.producto} y queda vinculada a tu pedido, con un enlace no
        adivinable que usa el negocio para verificar el pago. Los datos de cobro del negocio (tarjeta, titular y banco) que ves al pagar son
        públicos por decisión del negocio. Cada pedido tiene además un <strong>enlace de
        seguimiento</strong> no adivinable: muestra el número, el estado, los productos, el total y
        la forma de entrega, pero no tu contacto, tu dirección ni el comprobante. Quien tenga ese
        enlace puede ver esos datos del pedido, y tu navegador lo guarda para mostrarte «Mis
        pedidos» en esa tienda. {LEGAL.producto} no procesa el pago ni la entrega. Sobre esos datos, el
        responsable es el negocio al que compras (ver sección 6); {LEGAL.producto} los aloja y
        procesa por su cuenta.
        {/* TODO-abogado: plazo de conservación de pedidos y canal para que un comprador
            ejerza derechos frente a GESTIA (hoy: el correo de contacto de esta Política). */}
      </p>

      <h2>4. Para qué usamos tus datos</h2>
      <ul>
        <li>
          <strong>Prestar y mantener el Servicio:</strong> autenticarte, mostrar y procesar tu
          información, generar reportes.
        </li>
        <li>
          <strong>Gestionar tu suscripción:</strong> procesar solicitudes de plan y registrar pagos.
        </li>
        <li>
          <strong>Copiloto (planes Negocio y Élite):</strong> responder preguntas sobre tus datos
          (finanzas, almacén, CxC, auditoría) con cifras calculadas en GESTIA; si el asistente no
          reconoce una pregunta, solo su texto se envía al proveedor de IA para interpretarla. También
          extraer filas de un comprobante (foto con OCR local o texto pegado) enviando solo ese
          contenido al proveedor de IA. Las conversaciones del Asistente se guardan en tu cuenta para que puedas
          revisarlas; puedes borrarlas desde Historial.
        </li>
        <li>
          <strong>Seguridad y trazabilidad:</strong> registros de auditoría, prevención de accesos no
          autorizados y de abusos.
        </li>
        <li>
          <strong>Soporte:</strong> atender tus consultas e incidencias.
        </li>
        <li>
          <strong>Administración y mejora del Servicio:</strong> gestionar cuentas, planes y pagos, y
          analizar las métricas de uso de la sección 3.4 para mantener y mejorar el Servicio,
          planificar su capacidad y ofrecerte, si procede, condiciones comerciales (por ejemplo,
          ofertas o bonificaciones de plan). Puedes pedirnos no recibir comunicaciones comerciales
          escribiendo a <a href={mailto}>{LEGAL.email}</a>.
        </li>
        <li>
          <strong>Cumplimiento legal:</strong> atender obligaciones que nos resulten aplicables.
        </li>
      </ul>

      <h2>5. Base/legitimación del tratamiento</h2>
      <p>Tratamos tus datos sobre la base de:</p>
      <ul>
        <li>La <strong>ejecución del acuerdo</strong> contigo (prestarte el Servicio que solicitas).</li>
        <li>Tu <strong>consentimiento</strong>, cuando proceda.</li>
        <li>Nuestro <strong>interés legítimo</strong> en operar, asegurar y mejorar el Servicio.</li>
        <li>El <strong>cumplimiento de obligaciones legales</strong>.</li>
      </ul>

      <h2>6. Datos de terceros que tú introduces</h2>
      <p>
        Cuando registras a tus clientes o proveedores (nombre, teléfono, correo, etc.), o recibes
        pedidos de compradores a través de tu Sitio Web (nombre, contacto, dirección de entrega),{' '}
        <strong>tú eres el responsable</strong> de esos datos personales y de contar con la base legal para tratarlos.{' '}
        {LEGAL.producto} actúa como <strong>proveedor que procesa esa información por tu cuenta</strong>,
        únicamente para prestarte el Servicio y según tus instrucciones. Eres tú quien debe atender los
        derechos que esas personas ejerzan sobre sus datos.
      </p>

      <h2>7. Acceso de {LEGAL.producto} a los datos de los negocios</h2>
      <p>
        Tus datos se alojan en la infraestructura que opera {LEGAL.producto}. Por ello, y de manera
        transparente, te informamos de lo siguiente.
      </p>

      <h3>7.1. Quién puede acceder</h3>
      <p>
        El Responsable y, en su caso, las personas que él designe expresamente para administrar el
        Servicio (la “Administración”) disponen de acceso técnico a la información de los negocios
        alojados en la Plataforma. Ese acceso está sujeto a deber de confidencialidad y se limita al
        mínimo necesario para cada finalidad.
      </p>

      <h3>7.2. Para qué podemos acceder</h3>
      <ul>
        <li>
          Operar, mantener, proteger y recuperar el Servicio (seguridad, continuidad, copias técnicas,
          prevención de fraude y de abusos).
        </li>
        <li>
          Prestarte <strong>soporte</strong> cuando tú, o una persona autorizada de tu negocio, nos lo
          solicita.
        </li>
        <li>Administrar tu cuenta: plan, suscripción, pagos, estado de la cuenta y equipos de trabajo.</li>
        <li>
          Obtener y analizar <strong>métricas de uso</strong> de las cuentas (sección 3.4), para mejorar
          el Servicio y planificar sus condiciones comerciales.
        </li>
        <li>Cumplir una obligación legal o el requerimiento de una autoridad competente.</li>
      </ul>
      <p>
        No accedemos a tu información con otros fines, no la vendemos ni la cedemos para publicidad.
      </p>

      <h3>7.3. No modificamos tu información sin que lo pidas</h3>
      <p>
        <strong>{LEGAL.producto} no crea, modifica, corrige ni elimina el contenido de tu información de
        gestión (transacciones, productos, existencias, contactos, saldos, documentos y demás información que
        introduces) salvo que el propio negocio nos lo solicite</strong>, a través del titular de la
        cuenta o de una persona a la que el titular haya dado autorización, desde el correo registrado
        o por otro medio que nos permita verificar su identidad. Una vez atendida la solicitud, el
        negocio es quien decide y responde del cambio que pidió.
      </p>
      <p>Las únicas excepciones, limitadas a lo estrictamente necesario, son:</p>
      <ul>
        <li>
          Restablecer la integridad o la disponibilidad de los datos tras un{' '}
          <strong>incidente técnico o de seguridad</strong> (por ejemplo, recuperar una copia o
          reparar un daño causado por un fallo del Servicio). Informaremos al titular en cuanto sea
          razonablemente posible.
        </li>
        <li>
          Cumplir una <strong>orden legal</strong> o el requerimiento vinculante de una autoridad
          competente, en la medida en que la ley permita comunicarlo.
        </li>
        <li>Eliminar una cuenta cuando tú mismo lo hayas solicitado o cuando la ley lo exija.</li>
      </ul>
      <p>
        No se consideran modificaciones de tu contenido las operaciones de administración de la
        cuenta: cambiar el plan o su vigencia, registrar un pago, suspender o reactivar el acceso por
        impago o por incumplimiento de los Términos, o gestionar los equipos de trabajo.
      </p>

      <h3>7.4. Trazabilidad</h3>
      <p>
        Las acciones de administración sobre cuentas (planes, pagos, estado, equipos) quedan
        registradas. Si intervenimos sobre tus datos por una solicitud tuya, conservaremos constancia
        de la solicitud y de lo realizado, y podrás pedirnos esa información.
      </p>

      <h2>8. Con quién compartimos los datos</h2>
      <p>
        No vendemos tus datos. Para operar el Servicio nos apoyamos en <strong>proveedores
        (subprocesadores)</strong> que tratan datos por nuestra cuenta:
      </p>
      <div className="my-6 space-y-3">
        {subprocesadores.map((s, i) => (
          <div key={i} className="rounded-lg border border-border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-foreground">{s.nombre}</span>
              <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {s.lugar}
              </span>
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.uso}</p>
          </div>
        ))}
      </div>
      <p>
        Además, podremos divulgar datos si la ley nos obliga o para proteger derechos, la seguridad o la
        integridad del Servicio.
      </p>

      <h2>9. Transferencias internacionales</h2>
      <p>
        Algunos de nuestros proveedores procesan datos fuera de tu país (por ejemplo, en Estados
        Unidos). Al usar el Servicio, entiendes que tu información puede tratarse en esas ubicaciones.
        Procuramos trabajar con proveedores que ofrecen garantías adecuadas de seguridad y protección
        de datos.
      </p>

      <h2>10. Cuánto tiempo conservamos los datos</h2>
      <ul>
        <li>Conservamos tu información <strong>mientras tu cuenta esté activa</strong>.</li>
        <li>
          Si cambias de un plan de pago al <strong>Plan Inicial</strong>, tu información histórica{' '}
          <strong>se conserva</strong> (solo se restringen algunas funciones).
        </li>
        <li>
          Los <strong>registros de auditoría</strong> se conservan durante la vida de tu negocio en la
          Plataforma; <strong>no se borran automáticamente</strong> (sirven para garantizar la
          integridad y trazabilidad de tu información).
        </li>
        <li><strong>No</strong> realizamos borrados automáticos por inactividad.</li>
        <li>
          Si solicitas la <strong>eliminación total</strong> de tu cuenta (escribiendo a{' '}
          <a href={mailto}>{LEGAL.email}</a>), se eliminarán tus datos, incluidos los registros de
          auditoría. Esta eliminación es <strong>irreversible</strong>.
        </li>
        <li>
          <strong>Equipo de trabajo:</strong> cuando se elimina a un miembro que no tiene datos propios
          en la Plataforma, su acceso (cuenta) puede eliminarse por completo. Si el miembro tiene
          información propia o pertenece a otro negocio, solo se revoca su acceso a tu negocio.
        </li>
      </ul>

      <h2>11. Cookies y almacenamiento local</h2>
      <p>
        {LEGAL.producto} <strong>no usa cookies de rastreo ni de terceros</strong>. Para funcionar,
        guarda datos técnicos en el almacenamiento local de tu navegador (<em>localStorage</em>):
      </p>
      <ul>
        <li>
          El <strong>token de tu sesión</strong> (para mantenerte conectado), gestionado por nuestro
          proveedor de autenticación.
        </li>
        <li>Tu <strong>preferencia de tema</strong> (claro/oscuro).</li>
        <li>
          Una <strong>caché</strong> de algunos datos de tu negocio para que la aplicación responda
          mejor y pueda mostrar información cuando la conexión es intermitente.
        </li>
      </ul>
      <p>
        Estos datos se eliminan al cerrar sesión. Dado que se guardan en tu navegador, te recomendamos
        usar dispositivos de confianza.
      </p>

      <h2>12. Seguridad</h2>
      <p>Aplicamos medidas técnicas y organizativas para proteger tu información, entre ellas:</p>
      <ul>
        <li><strong>Cifrado en tránsito</strong> (HTTPS/TLS) en las comunicaciones con la Plataforma.</li>
        <li>
          <strong>Contraseñas cifradas</strong> (<em>hashing</em>) gestionadas por el proveedor de
          autenticación; no se almacenan en texto legible.
        </li>
        <li>
          <strong>Aislamiento entre negocios</strong> mediante seguridad a nivel de fila en la base de
          datos (<em>Row Level Security</em>): un negocio no puede ver los datos de otro. La única
          excepción es el acceso de la Administración descrito en la sección 7.
        </li>
        <li>
          <strong>Control de acceso por roles y permisos</strong> (RBAC): cada miembro de tu equipo ve
          únicamente lo que su rol permite.
        </li>
        <li><strong>Registros de auditoría</strong> de las acciones realizadas en la cuenta.</li>
        <li><strong>Validación de los datos</strong> que se introducen.</li>
        <li>
          <strong>Gestión de secretos</strong> mediante variables de entorno (las claves no se incluyen
          en el código).
        </li>
      </ul>
      <p>Qué conviene que sepas, con transparencia:</p>
      <ul>
        <li>
          Actualmente <strong>no está disponible la verificación en dos pasos (2FA)</strong>. La
          protección frente a intentos masivos de adivinar contraseñas la aplica nuestro proveedor de
          autenticación a nivel de plataforma.
        </li>
        <li>El almacenamiento de tu navegador no está cifrado; usa equipos de confianza.</li>
        <li>
          Ningún sistema es 100 % infalible. Te pedimos que uses una contraseña única y robusta y que
          la mantengas en secreto.
        </li>
      </ul>

      <h2>13. Seguridad de tu cuenta de correo y tu contraseña</h2>
      <p>
        Como tu <strong>correo electrónico es la llave de acceso</strong> a tu cuenta y a tu
        información financiera, aplicamos lo siguiente:
      </p>
      <ul>
        <li>
          El registro requiere <strong>confirmar tu correo</strong> mediante un enlace temporal (válido
          aproximadamente 1 hora).
        </li>
        <li>La contraseña debe tener <strong>al menos 8 caracteres</strong> e incluir letras y números.</li>
        <li>
          La <strong>recuperación de contraseña</strong> se realiza por correo, mediante un enlace
          temporal (válido aproximadamente 1 hora); la nueva contraseña no puede ser igual a la
          anterior.
        </li>
        <li>
          Nunca te pediremos tu contraseña por correo, teléfono ni ningún otro canal. Si recibes un
          mensaje sospechoso, no respondas y avísanos.
        </li>
        <li>
          Eres responsable de la confidencialidad de tu contraseña y de cerrar sesión en equipos
          compartidos.
        </li>
      </ul>

      <h2>14. Tus derechos</h2>
      <p>Puedes solicitar en cualquier momento:</p>
      <ul>
        <li><strong>Acceso</strong> a los datos que tenemos sobre ti.</li>
        <li>
          <strong>Rectificación</strong> de datos inexactos (muchos puedes editarlos tú directamente en
          la aplicación).
        </li>
        <li><strong>Eliminación</strong> de tus datos o de tu cuenta.</li>
        <li><strong>Oposición</strong> o limitación a ciertos tratamientos.</li>
        <li>
          <strong>Portabilidad:</strong> puedes exportar tu información desde el módulo de Reportes. La
          exportación en <strong>PDF</strong> está disponible en todos los planes; la exportación en{' '}
          <strong>Excel y Word</strong> es una función de los planes Negocio y Élite. En cualquier caso, si necesitas
          una copia completa de tus datos puedes solicitárnosla en <a href={mailto}>{LEGAL.email}</a>.
        </li>
      </ul>
      <p>
        Para ejercer estos derechos, escríbenos a <a href={mailto}>{LEGAL.email}</a>. Atenderemos tu
        solicitud en un plazo razonable. Para proteger tu información, podremos verificar tu identidad
        antes de actuar.
      </p>

      <h2>15. Menores de edad</h2>
      <p>
        El Servicio está dirigido a la gestión de negocios y <strong>no está destinado a menores de 18
        años</strong>. No recogemos conscientemente datos de menores de edad.
      </p>

      <h2>16. Cambios en esta Política</h2>
      <p>
        Podemos actualizar esta Política. Cuando lo hagamos, modificaremos la fecha de “Última
        actualización” y, si los cambios son relevantes, te lo comunicaremos por correo electrónico o
        mediante un aviso dentro de la aplicación.
      </p>

      <h2>17. Contacto</h2>
      <p>
        Para cualquier consulta sobre privacidad o para ejercer tus derechos, escríbenos a{' '}
        <a href={mailto}>{LEGAL.email}</a>.
      </p>
    </LegalLayout>
  )
}
