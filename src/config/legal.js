// Datos legales centralizados para las páginas de Términos y Privacidad.
// EDITA ESTE ARCHIVO para personalizar los documentos legales de tu negocio.
// Es la única fuente de verdad: las páginas /terminos y /privacidad leen de aquí.

export const LEGAL = {
  // Nombre del producto/servicio.
  producto: 'GESTIA',

  // Responsable legal (figura como persona física).
  responsable: 'Roberto Verdecia Sánchez',

  // Correo de contacto para soporte, privacidad y ejercicio de derechos.
  email: 'soporteprofesional247@gmail.com',

  // Ciudad y país para el foro legal (sección "Ley aplicable" de los Términos).
  ciudadPais: '10 de Octubre, La Habana, Cuba',

  // Fecha de la última revisión de los documentos. Actualízala cuando los cambies.
  ultimaActualizacion: '24 de diciembre de 2026',

  // Versión de los documentos para el registro de aceptación (consentimiento).
  // Súbela (p. ej. una nueva fecha ISO) cada vez que cambies los Términos o la
  // Privacidad: el sistema volverá a pedir la aceptación a TODOS los usuarios y
  // quedará registrada por cuenta en la tabla `legal_acceptances`.
  version: '2026-12-24',

  // Resumen de lo que cambió en esta versión. Se muestra en el aviso de aceptación
  // solo a quien ya había aceptado una versión anterior. Actualízalo junto con `version`
  // (2 o 3 frases cortas, en lenguaje simple). Déjalo vacío si no quieres mostrar resumen.
  cambios: [
    'El Copiloto ya no envía los datos de tu negocio a la IA: las cifras de sus respuestas se calculan en GESTIA.',
    'A la IA solo llega el texto de tu pregunta, cuando el asistente no la reconoce, o el del comprobante que importas.',
    'En la tienda web, si un cliente paga por transferencia, la foto de su comprobante se guarda en GESTIA vinculada a su pedido.',
  ],
}
