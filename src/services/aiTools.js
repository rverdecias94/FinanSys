import { supabase } from '@/config/supabase'

export async function getAiUsage(businessId) {
  const { data, error } = await supabase.rpc('get_ai_usage', {
    p_business_id: businessId || null,
  })
  if (error) throw error
  return data
}

/**
 * Extrae filas desde texto de comprobante (OpenRouter free = solo texto; sin visión).
 * pageCount: se usa para cupo (aprox. por longitud si no se pasa).
 */
export async function extractDocumentFromText({ text, pageCount, businessId }) {
  const trimmed = String(text || '').trim()
  if (!trimmed) throw new Error('Escribe o pega el texto del comprobante')

  const pages = Math.max(
    1,
    Math.min(20, Number(pageCount) || Math.ceil(trimmed.length / 2500) || 1)
  )

  const { data, error } = await supabase.functions.invoke('ai-tools', {
    body: {
      action: 'extract_document',
      businessId: businessId || null,
      text: trimmed,
      pageCount: pages,
    },
  })

  if (error) throw new Error(error.message || 'Error al llamar a la herramienta IA')
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * Interruptor de la fase 2 (parse_question). Con VITE_ASSISTANT_PARSE=off el
 * asistente vuelve a mandar las preguntas no reconocidas directo a ask_business.
 */
const ASSISTANT_PARSE_ENABLED = import.meta.env?.VITE_ASSISTANT_PARSE !== 'off'

function localDateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Calcula la respuesta de una intención: carga los datos extra si los necesita
 * (categorías, tasas, Radar) y rellena la plantilla. Si faltan datos de una
 * intención que los necesita, devuelve el aviso sin IA (fallbackAnswer).
 */
export async function resolveIntentAnswer(match, snapshot, ctx = {}) {
  const [{ INTENTS_WITH_EXTRA_DATA }, { answerIntent, fallbackAnswer }] = await Promise.all([
    import('@/utils/assistantIntents'),
    import('@/utils/assistantAnswers'),
  ])
  let extra = null
  const needsExtra = INTENTS_WITH_EXTRA_DATA.includes(match.intent)
  if (needsExtra) {
    try {
      const { loadIntentData } = await import('@/services/assistantData')
      extra = await loadIntentData(match, ctx)
    } catch (err) {
      console.warn('No se pudieron cargar los datos del asistente:', err?.message)
    }
  }
  const answer = answerIntent(match, snapshot, { extra })
  if (answer) return answer
  return needsExtra || ctx.useFallback ? fallbackAnswer(match) : null
}

function withIntent(answer, match, flags) {
  // Una pregunta de aclaración no deja intención para seguimientos.
  if (answer.clarify) return { ...answer, ...flags }
  return { ...answer, ...flags, intent: match.intent, params: match.params }
}

/**
 * Pide a la IA solo la intención y sus parámetros, y responde con plantillas.
 * Devuelve null para que la pregunta siga a ask_business (IA no disponible,
 * función sin desplegar, intención 'otra' o que no encaja con la frase).
 */
export async function answerWithParsedIntent({ question, businessId, snapshot, lastIntent, ctx = {} }) {
  let data
  try {
    const res = await supabase.functions.invoke('ai-tools', {
      body: {
        action: 'parse_question',
        businessId: businessId || null,
        question,
        today: localDateKey(),
        last_intent: lastIntent?.intent ? { intent: lastIntent.intent, params: lastIntent.params || {} } : null,
      },
    })
    if (res.error || res.data?.error) return null
    data = res.data
  } catch {
    return null
  }
  if (!data || data.intent === 'otra') return null

  const { validateIntent, intentFitsQuestion } = await import('@/utils/assistantIntents')
  const match = validateIntent(data)
  if (!match || !intentFitsQuestion(match, question)) return null

  const answer = await resolveIntentAnswer(match, snapshot, { ...ctx, businessId, useFallback: true })
  if (!answer?.answer) return null
  return withIntent(answer, match, { local: false, interpreted: true, quota: data.quota })
}

/** Pregunta al asistente de negocio (snapshot del cliente + respuesta grounded). */
export async function askBusinessQuestion({
  question, businessId, userId, history, lastIntent = null, baseCurrency = null, isElite = false,
}) {
  const trimmed = String(question || '').trim()
  if (!trimmed) throw new Error('Escribe una pregunta')

  let snapshotPayload = null
  try {
    const { buildClientBusinessSnapshot } = await import('@/services/businessSnapshot')
    snapshotPayload = await buildClientBusinessSnapshot({
      userId: userId || null,
      businessId: businessId || null,
    })
  } catch (err) {
    console.warn('Snapshot cliente incompleto:', err?.message)
  }

  // Fase 1 del chat híbrido: las preguntas frecuentes se responden aquí, sin IA
  // y sin gastar cupo. Si el detector duda o falta el dato, sigue a la IA.
  const ctx = { userId: userId || null, businessId: businessId || null, baseCurrency, isElite }
  if (snapshotPayload?.snapshot) {
    try {
      const { detectIntent } = await import('@/utils/assistantIntents')
      const match = detectIntent(trimmed, { lastIntent })
      const local = match ? await resolveIntentAnswer(match, snapshotPayload.snapshot, ctx) : null
      if (local?.answer) {
        return withIntent(local, match, { local: true })
      }
    } catch (err) {
      console.warn('Respuesta local del asistente falló; se usa la IA:', err?.message)
    }

    // Fase 2: la IA solo interpreta la pregunta (sin ver tus datos) y el
    // resultado se calcula aquí. Si no la entiende, sigue a ask_business.
    if (ASSISTANT_PARSE_ENABLED) {
      const parsed = await answerWithParsedIntent({
        question: trimmed,
        businessId,
        snapshot: snapshotPayload.snapshot,
        lastIntent,
        ctx,
      })
      if (parsed) return parsed
    }
  }

  const { data, error } = await supabase.functions.invoke('ai-tools', {
    body: {
      action: 'ask_business',
      businessId: businessId || null,
      question: trimmed,
      // Últimos turnos para dar memoria al chat (preguntas de seguimiento)
      history: Array.isArray(history) ? history : null,
      // Preferimos snapshot del cliente (evita fallos de schema en la Edge)
      snapshot: snapshotPayload?.snapshot || null,
      sources: snapshotPayload?.sources || null,
    },
  })

  const fromData =
    typeof data?.error === 'string'
      ? data.error
      : (data?.error?.message || null)

  if (fromData && String(fromData).trim()) {
    throw new Error(String(fromData).trim())
  }

  if (error) {
    let detail = ''
    try {
      const ctx = error.context
      if (ctx) {
        if (typeof ctx.json === 'function') {
          const body = await ctx.json()
          detail = typeof body?.error === 'string' ? body.error : (body?.error?.message || '')
        } else if (typeof ctx.text === 'function') {
          const raw = await ctx.text()
          try {
            const body = JSON.parse(raw)
            detail = typeof body?.error === 'string' ? body.error : ''
          } catch {
            detail = raw
          }
        }
      }
    } catch {
      // ignore
    }
    const fallback = (error.message || '').trim()
    const msg = (detail || fallback || '').trim()
    if (!msg || /non-2xx|failed to (send|fetch)/i.test(msg)) {
      throw new Error(
        'No pude responder ahora. Espera unos segundos y pulsa Reintentar (no consume tu cupo).'
      )
    }
    if (/openrouter|modelo free|:free|provider returned|models' array/i.test(msg)) {
      throw new Error(
        'El asistente no está disponible en este momento. Espera un minuto y pulsa Reintentar.'
      )
    }
    throw new Error(msg)
  }
  return data
}

/** Lee un .txt / .csv como texto plano. */
export function readPlainTextFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'))
    reader.readAsText(file, 'UTF-8')
  })
}

/** OCR local (Tesseract.js) — sin visión de pago. Carga diferida del worker. */
export async function ocrImageToText(fileOrBlob, { onProgress } = {}) {
  if (!fileOrBlob) throw new Error('No hay imagen')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('spa', 1, {
    logger: (m) => {
      if (typeof onProgress === 'function' && m?.status === 'recognizing text') {
        onProgress(Math.round((m.progress || 0) * 100))
      }
    },
  })
  try {
    const { data } = await worker.recognize(fileOrBlob)
    return String(data?.text || '').trim()
  } finally {
    await worker.terminate()
  }
}
