/**
 * MiniMax cloud speech recognition for DeepSeek Harness voice input (dictation).
 *
 * Registers a recognizer named "minimax-asr" on ctx.speechToText. The bundled
 * voice input UI keeps working unchanged; the complete DSH recording WAV is
 * sent once to MiniMax's speech_to_text endpoint. The API key comes from the
 * existing MINIMAX_CN_API_KEY credential and never enters configuration.
 */

import { randomUUID } from 'node:crypto'

export const name = 'minimax-asr'
export const inject = ['speechToText', 'credentials']

const PROVIDER_ID = 'minimax-asr'
const ENDPOINT = 'https://api.minimax.cn/v1/speech_to_text'
const API_KEY_REF = 'MINIMAX_CN_API_KEY'
const MODEL = 'asr-1.0'
const MAX_BYTES = 50 * 1024 * 1024
const MAX_SECONDS = 500

/** Language hints accepted by MiniMax ASR; `auto` makes it detect and mix languages. */
export const LANGUAGES = [
  'auto', 'zh', 'yue', 'ja', 'ko', 'en', 'fr', 'de', 'es', 'it', 'pt',
  'pl', 'ru', 'uk', 'ar', 'tr', 'th', 'vi', 'id', 'ms', 'fil',
]

function speechFailure(code, message) {
  const error = new Error(message)
  error.name = 'SpeechTranscriptionError'
  error.code = code
  return error
}

function failureCodeFor(status) {
  if (status === 400 || status === 413) return 'invalid-audio'
  if (status === 401) return 'api-key-invalid'
  if (status === 402) return 'quota-exceeded'
  if (status === 408 || status === 504) return 'timeout'
  if (status === 429) return 'rate-limited'
  if (status === 503) return 'service-unavailable'
  return 'service-error'
}

/** Read a RIFF/WAVE header well enough to validate and measure a recording. */
function waveInfo(audio) {
  if (!(audio instanceof Uint8Array) || audio.byteLength < 44) return undefined
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength)
  const tag = (offset) => String.fromCharCode(audio[offset], audio[offset + 1], audio[offset + 2], audio[offset + 3])
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return undefined
  let offset = 12
  let format
  let dataBytes
  while (offset + 8 <= audio.byteLength) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + size > audio.byteLength) return undefined
    if (id === 'fmt ') {
      if (size < 16) return undefined
      format = {
        audioFormat: view.getUint16(start, true),
        channels: view.getUint16(start + 2, true),
        sampleRate: view.getUint32(start + 4, true),
        byteRate: view.getUint32(start + 8, true),
        bitsPerSample: view.getUint16(start + 14, true),
      }
    } else if (id === 'data') {
      dataBytes = size
    }
    offset = start + size + (size % 2)
  }
  if (!format || dataBytes === undefined || format.channels === 0 || format.byteRate === 0) return undefined
  return { ...format, dataBytes, seconds: dataBytes / format.byteRate }
}

/**
 * @param {object} ctx - Host context with credentials and speechToText services.
 * @param {{ model?: string }} [config] - optional MiniMax ASR model.
 */
export function apply(ctx, config) {
  const model = typeof config?.model === 'string' && config.model.length > 0 ? config.model : MODEL

  async function transcribe(input, signal) {
    signal.throwIfAborted()
    const started = performance.now()

    const info = waveInfo(input.audio)
    if (info === undefined) throw speechFailure('invalid-audio', '录音不是有效的 RIFF/WAVE 文件')
    if (input.audio.byteLength > MAX_BYTES) {
      throw speechFailure('invalid-audio', `录音为 ${input.audio.byteLength} 字节，超过 MiniMax 的 50 MB 上限`)
    }
    if (info.seconds > MAX_SECONDS) {
      throw speechFailure('invalid-audio', `录音约 ${info.seconds.toFixed(1)} 秒，超过 MiniMax 的 500 秒上限`)
    }

    let raw
    try {
      const hit = await ctx.credentials.resolve(API_KEY_REF)
      raw = hit?.value ?? hit
    } catch (error) {
      throw speechFailure('service-error', `无法读取 ${API_KEY_REF}：${error instanceof Error ? error.message : String(error)}`)
    }
    if (typeof raw !== 'string' || raw.trim() === '') {
      throw speechFailure('service-unavailable', `MiniMax 听写需要凭据 ${API_KEY_REF}，请先在设置中配置`)
    }
    const key = raw.trim()

    const boundary = `dsh-asr-${randomUUID()}`
    const field = (fieldName, value) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"\r\n\r\n${value}\r\n`)
    const body = Buffer.concat([
      field('model', model),
      field('response_format', 'json'),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="recording.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      input.audio,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ])
    const headers = {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(body.byteLength),
      authorization: `Bearer ${key}`,
    }
    if (input.language !== 'auto' && LANGUAGES.includes(input.language)) headers.language = input.language

    let response
    let rawBody
    try {
      response = await fetch(ENDPOINT, { method: 'POST', redirect: 'error', signal, headers, body })
      rawBody = await response.text()
    } catch (error) {
      if (signal.aborted) throw error
      throw speechFailure('service-unavailable', `MiniMax 听写请求失败：${error instanceof Error ? error.message : String(error)}`)
    }

    let json
    try {
      json = JSON.parse(rawBody)
    } catch {
      throw speechFailure('service-error', `MiniMax 返回了无法解析的响应（HTTP ${response.status}）`)
    }

    if (!response.ok) {
      const detail = String(json?.error?.message ?? json?.error?.type ?? json?.message ?? 'unknown error').slice(0, 200)
      console.error(`[speech-to-text-minimax] speech_to_text HTTP ${response.status}: ${detail}`)
      throw speechFailure(failureCodeFor(response.status), `MiniMax 听写失败（HTTP ${response.status}）：${detail}`)
    }

    if (typeof json?.text !== 'string') {
      throw speechFailure('service-error', 'MiniMax 听写响应缺少 text 字段')
    }
    const audioSeconds = typeof json.duration === 'number' && Number.isFinite(json.duration) && json.duration >= 0
      ? json.duration : info.seconds
    return {
      text: json.text,
      audioSeconds,
      inferenceSeconds: (performance.now() - started) / 1000,
    }
  }

  ctx.effect(() => ctx.speechToText.register({
    info: { id: PROVIDER_ID, name: 'MiniMax', location: 'cloud', languages: LANGUAGES },
    transcribe,
  }), 'minimax-asr: provider')
}
