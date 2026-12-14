/**
 * llm-client.mjs — 宿主之外的 OpenAI 兼容 LLM 客户端（E1 评测用）。
 *
 * 产出的 chunk 是 DSH 形状，`lib/host/llm.js` 的 `createLlm` 可以直接消费：
 *   { type:'text-delta', index:0, text }
 *   { type:'usage', usage:{ inputTokens, outputTokens } }
 *   { type:'finish', reason:{ kind:'stop'|'max-tokens'|'aborted'|'error', failure? } }
 *
 * 请求：POST {baseURL}/chat/completions，Authorization: Bearer <apiKey>，
 * body = { model, messages, stream:true, stream_options:{include_usage:true}, max_tokens }。
 * `options.system` 会转成一条 `role:'system'` 消息放在最前。
 *
 * 约束：
 * - **绝不打印 / 返回 apiKey**；本模块不读环境变量，apiKey 由调用方传入。
 * - HTTP / 网络错误不 throw，而是产出一个 error finish chunk 后结束。
 *
 * @typedef {Object} ImageAttachment
 * @property {Uint8Array|Buffer} bytes
 * @property {string} mediaType
 *
 * @typedef {Object} StreamOptions
 * @property {string} [provider]   宿主传进来的 provider（本客户端忽略）
 * @property {string} [model]      覆盖构造时的 model
 * @property {string} [system]
 * @property {object[]} [messages]
 * @property {number} [maxTokens]
 * @property {AbortSignal} [signal]
 */

export const DEFAULT_BASE_URL = '';

const RAW_ERROR_LIMIT = 500;

/** @param {unknown} value @returns {string} */
function str(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

/** 只用于错误消息，防止把响应体整段打印出来。 @param {unknown} value */
function clip(value) {
  const text = str(value).replace(/\s+/g, ' ').trim();
  return text.length > RAW_ERROR_LIMIT ? `${text.slice(0, RAW_ERROR_LIMIT)}…` : text;
}

/**
 * DSH 的消息 content（字符串或 parts 数组）→ OpenAI 的 content。
 * 图片 part：`{ type:'image', attachment:{ bytes, mediaType } }` → `image_url` data URL。
 * @param {unknown} content
 * @returns {string|object[]}
 */
function toOpenAiContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  /** @type {object[]} */
  const parts = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text') {
      parts.push({ type: 'text', text: str(part.text) });
      continue;
    }
    if (part.type === 'image') {
      const bytes = part.attachment?.bytes;
      const buffer = Buffer.isBuffer(bytes)
        ? bytes
        : bytes instanceof Uint8Array
          ? Buffer.from(bytes)
          : Buffer.alloc(0);
      const mediaType = str(part.attachment?.mediaType) || 'image/png';
      parts.push({
        type: 'image_url',
        image_url: { url: `data:${mediaType};base64,${buffer.toString('base64')}` }
      });
    }
    // 其余 part（reasoning / tool 之类）评测里用不到，丢弃。
  }
  return parts;
}

/**
 * @param {{ role?: unknown, content?: unknown }} message
 */
function toOpenAiMessage(message) {
  return {
    role: str(message?.role) || 'user',
    content: toOpenAiContent(message?.content)
  };
}

/**
 * 逐块把响应体解码成文本（兼容 ReadableStream / Node 流 / 只有 text() 的假响应）。
 * @param {any} body
 * @param {() => Promise<string>} fallbackText
 * @returns {AsyncGenerator<string>}
 */
async function* decodeBody(body, fallbackText) {
  const decoder = new TextDecoder();
  if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) {
      yield typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    }
    yield decoder.decode();
    return;
  }
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      yield typeof value === 'string' ? value : decoder.decode(value, { stream: true });
    }
    yield decoder.decode();
    return;
  }
  yield await fallbackText();
}

/**
 * 把一条 SSE `data:` 负载映射成 0..n 个 DSH chunk。
 * @param {any} payload
 * @param {{ text: string, finishReason: string|null, sawUsage: boolean }} state
 * @returns {{ chunks: object[], done: boolean }}
 */
function mapPayload(payload, state) {
  /** @type {object[]} */
  const chunks = [];
  if (!payload || typeof payload !== 'object') return { chunks, done: false };

  const choice = Array.isArray(payload.choices) ? payload.choices[0] : null;
  const delta = choice?.delta && typeof choice.delta === 'object' ? choice.delta : null;
  const content = delta?.content;
  if (typeof content === 'string' && content !== '') {
    state.text += content;
    chunks.push({ type: 'text-delta', index: 0, text: content });
  }

  if (payload.usage && typeof payload.usage === 'object') {
    state.sawUsage = true;
    chunks.push({
      type: 'usage',
      usage: {
        inputTokens: Number(payload.usage.prompt_tokens) || 0,
        outputTokens: Number(payload.usage.completion_tokens) || 0
      }
    });
  }

  const finishReason = choice?.finish_reason;
  if (typeof finishReason === 'string' && finishReason !== '') state.finishReason = finishReason;
  return { chunks, done: false };
}

/**
 * 创建评测用的 OpenAI 兼容客户端。
 * @param {{ apiKey?: string, baseURL?: string, model?: string, fetchImpl?: Function }} [options]
 * @returns {{ stream: (options: StreamOptions) => AsyncGenerator<object> }}
 */
export function createEvalClient({ apiKey, baseURL = DEFAULT_BASE_URL, model, fetchImpl } = {}) {
  const key = str(apiKey);
  let base = str(baseURL).replace(/\/+$/, '');
  if (base === '') base = str(process.env.WIKI_BRAIN_EVAL_BASE_URL).replace(/\/+$/, '');
  if (base === '') {
    throw new Error('没有配置评测端点：请设置 WIKI_BRAIN_EVAL_BASE_URL（任意 OpenAI 兼容的 /chat/completions 地址）');
  }
  const url = `${base}/chat/completions`;
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch.bind(globalThis);

  /**
   * @param {StreamOptions} [options]
   * @returns {AsyncGenerator<object>}
   */
  async function* stream(options = {}) {
    const selectedModel = str(options.model) || str(model);
    const system = str(options.system);
    /** @type {object[]} */
    const messages = [];
    if (system !== '') messages.push({ role: 'system', content: system });
    for (const message of Array.isArray(options.messages) ? options.messages : []) {
      messages.push(toOpenAiMessage(message));
    }

    /** @type {Record<string, unknown>} */
    const body = {
      model: selectedModel,
      messages,
      stream: true,
      stream_options: { include_usage: true }
    };
    if (Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
      body.max_tokens = options.maxTokens;
    }
    // 推理档位：llm.js 只会传模型支持的档位；该 provider 上 'off' 会产出畸形文本，所以不传。
    if (typeof options.reasoningEffort === 'string' && options.reasoningEffort !== 'off') {
      body.reasoning_effort = options.reasoningEffort;
    }
    if (Number.isFinite(options.temperature)) {
      body.temperature = options.temperature;
    }

    /** @type {any} */
    let response;
    try {
      response = await doFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Bearer ${key}`
        },
        body: JSON.stringify(body),
        signal: options.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        yield { type: 'finish', reason: { kind: 'aborted' } };
        return;
      }
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            code: str(err?.code) || 'network_error',
            message: clip(err?.message ?? err)
          }
        }
      };
      return;
    }

    if (!response || response.ok === false) {
      const status = Number(response?.status);
      /** @type {string} */
      let detail = '';
      try {
        detail = clip(typeof response?.text === 'function' ? await response.text() : '');
      } catch {
        detail = '';
      }
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: {
            status: Number.isFinite(status) ? status : undefined,
            code: Number.isFinite(status) ? `http_${status}` : 'http_error',
            message: detail || `HTTP ${Number.isFinite(status) ? status : '错误'}`
          }
        }
      };
      return;
    }

    const state = { text: '', finishReason: null, sawUsage: false };
    let buffer = '';
    let done = false;
    const fallbackText = async () => {
      try {
        return typeof response.text === 'function' ? await response.text() : '';
      } catch {
        return '';
      }
    };

    try {
      for await (const piece of decodeBody(response.body, fallbackText)) {
        buffer += piece;
        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
          if (!line.startsWith('data:')) continue; // 注释 / event: / id: 一律忽略
          const data = line.slice(5).trim();
          if (data === '') continue;
          if (data === '[DONE]') {
            done = true;
            break;
          }
          /** @type {any} */
          let payload;
          try {
            payload = JSON.parse(data);
          } catch {
            continue; // 单条坏事件不影响整个流
          }
          const mapped = mapPayload(payload, state);
          for (const chunk of mapped.chunks) yield chunk;
        }
        if (done) break;
      }
      if (!done) {
        const tail = buffer.replace(/\r$/, '').trim();
        if (tail.startsWith('data:')) {
          const data = tail.slice(5).trim();
          if (data !== '' && data !== '[DONE]') {
            try {
              const mapped = mapPayload(JSON.parse(data), state);
              for (const chunk of mapped.chunks) yield chunk;
            } catch {
              /* 尾行不完整：忽略 */
            }
          }
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        yield { type: 'finish', reason: { kind: 'aborted' } };
        return;
      }
      yield {
        type: 'finish',
        reason: {
          kind: 'error',
          failure: { code: str(err?.code) || 'stream_error', message: clip(err?.message ?? err) }
        }
      };
      return;
    }

    if (state.finishReason === 'length') {
      yield { type: 'finish', reason: { kind: 'max-tokens' } };
    } else {
      // stop / tool_calls / 未知 / 没给：一律按正常结束处理（约定 §5.7）。
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }

  return { stream };
}

export default createEvalClient;
