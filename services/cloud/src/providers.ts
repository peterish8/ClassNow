import { GEMINI_SCHEMA, SYSTEM_PROMPT, userPrompt } from './prompt';
import { normaliseResult, parseModelJson, type CloudResult } from './normalize';

export type Env = {
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  GROQ_API_KEY?: string;
  APP_TOKEN?: string;
  GEMINI_MODELS?: string;
  OPENROUTER_MODELS?: string;
  GROQ_MODELS?: string;
  RATE_LIMIT_PER_HOUR?: string;
  RATE_LIMIT?: KVNamespace;
  STORE?: KVNamespace;
  /** Comma-separated origins of the website, e.g. https://classnow.vercel.app */
  WEB_ORIGINS?: string;
};

export type ExtractInput = { imageBase64: string; mimeType: string; fallbackMonday: string | null };
export type Success = { provider: string; model: string; result: CloudResult };
export type Failure = { provider: string; model: string; reason: string };

/** Per-call cap. The first (strongest) model gets longer; the whole chain stays inside the app's 100 s wait. */
const TIMEOUT_MS = 25_000;
const FIRST_MODEL_TIMEOUT_MS = 50_000;
const TOTAL_BUDGET_MS = 88_000;
const MIN_ATTEMPT_MS = 8_000;

class ProviderError extends Error {}

const models = (value: string | undefined, fallback: string[]) =>
  (value ?? '').split(',').map(item => item.trim()).filter(Boolean).concat(value ? [] : fallback);

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    throw new ProviderError(controller.signal.aborted ? 'timeout' : `network error: ${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ');
    // Provider error bodies never contain our keys; they are trimmed anyway.
    throw new ProviderError(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  try {
    return await response.json();
  } catch {
    throw new ProviderError('response was not JSON');
  }
}

function checked(raw: string | undefined | null): CloudResult {
  if (!raw) throw new ProviderError('empty reply');
  let parsed: unknown;
  try {
    parsed = parseModelJson(raw);
  } catch {
    throw new ProviderError('reply was not valid JSON');
  }
  const result = normaliseResult(parsed);
  if (!result) throw new ProviderError('reply did not match the expected shape');
  return result;
}

async function gemini(env: Env, model: string, input: ExtractInput, timeoutMs: number): Promise<CloudResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const headers = { 'x-goog-api-key': env.GEMINI_API_KEY! };
  // Image first, then the short request: Gemini reads images best when they precede the text.
  const base = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{
      role: 'user',
      parts: [
        { inline_data: { mime_type: input.mimeType, data: input.imageBase64 } },
        { text: userPrompt(input.fallbackMonday) },
      ],
    }],
  };
  // Reading a table needs little reasoning; low thinking keeps Gemini 3 models inside the timeout.
  const thinking = /^gemini-3/i.test(model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {};
  const body = (strict: boolean) => ({
    ...base,
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      ...(strict ? { responseSchema: GEMINI_SCHEMA, ...thinking } : {}),
    },
  });
  let data: any;
  try {
    data = await post(url, headers, body(true), timeoutMs);
  } catch (error) {
    // A 400 usually means this model rejected the schema or thinking option; the prompt alone still describes the shape.
    if (error instanceof ProviderError && error.message.startsWith('HTTP 400')) data = await post(url, headers, body(false), timeoutMs);
    else throw error;
  }
  const parts: Array<{ text?: string }> = data?.candidates?.[0]?.content?.parts ?? [];
  return checked(parts.map(part => part.text ?? '').join(''));
}

async function chat(url: string, key: string, model: string, input: ExtractInput, timeoutMs: number, extraHeaders: Record<string, string> = {}): Promise<CloudResult> {
  const body = {
    model,
    temperature: 0,
    max_tokens: 8192,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:${input.mimeType};base64,${input.imageBase64}` } },
          { type: 'text', text: userPrompt(input.fallbackMonday) },
        ],
      },
    ],
  };
  const headers = { authorization: `Bearer ${key}`, ...extraHeaders };
  let data: any;
  try {
    data = await post(url, headers, body, timeoutMs);
  } catch (error) {
    // Some models reject response_format; retry once without it.
    if (error instanceof ProviderError && error.message.startsWith('HTTP 400')) {
      const { response_format: _unused, ...plain } = body;
      data = await post(url, headers, plain, timeoutMs);
    } else throw error;
  }
  const content = data?.choices?.[0]?.message?.content;
  return checked(typeof content === 'string' ? content : Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? '').join('') : '');
}

type Attempt = { provider: string; models: string[]; configured: boolean; run: (model: string, timeoutMs: number) => Promise<CloudResult> };

/** Tries Gemini, then OpenRouter, then Groq; the first valid answer wins. */
export async function extract(env: Env, input: ExtractInput): Promise<{ success?: Success; failures: Failure[] }> {
  const attempts: Attempt[] = [
    {
      provider: 'gemini',
      models: models(env.GEMINI_MODELS, ['gemini-3.5-flash-lite', 'gemini-3.8-flash']),
      configured: !!env.GEMINI_API_KEY,
      run: (model, timeoutMs) => gemini(env, model, input, timeoutMs),
    },
    {
      provider: 'openrouter',
      models: models(env.OPENROUTER_MODELS, ['google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free']),
      configured: !!env.OPENROUTER_API_KEY,
      run: (model, timeoutMs) => chat('https://openrouter.ai/api/v1/chat/completions', env.OPENROUTER_API_KEY!, model, input, timeoutMs, {
        'x-title': 'ClassNow',
      }),
    },
    {
      provider: 'groq',
      models: models(env.GROQ_MODELS, ['qwen/qwen3.8-27b']),
      configured: !!env.GROQ_API_KEY,
      run: (model, timeoutMs) => chat('https://api.groq.com/openai/v1/chat/completions', env.GROQ_API_KEY!, model, input, timeoutMs),
    },
  ];
  const failures: Failure[] = [];
  const started = Date.now();
  let first = true;
  const isPdf = input.mimeType === 'application/pdf';
  for (const attempt of attempts) {
    if (isPdf && attempt.provider !== 'gemini') {
      failures.push({ provider: attempt.provider, model: '-', reason: 'does not read PDFs' });
      continue;
    }
    if (!attempt.configured) {
      failures.push({ provider: attempt.provider, model: '-', reason: 'not configured' });
      continue;
    }
    for (const model of attempt.models) {
      const left = TOTAL_BUDGET_MS - (Date.now() - started);
      if (left < MIN_ATTEMPT_MS) {
        failures.push({ provider: attempt.provider, model, reason: 'skipped: out of time' });
        continue;
      }
      const timeoutMs = Math.min(first ? FIRST_MODEL_TIMEOUT_MS : TIMEOUT_MS, left);
      first = false;
      try {
        const result = await attempt.run(model, timeoutMs);
        if (!result.events.length) throw new ProviderError('no events were found in the image');
        return { success: { provider: attempt.provider, model, result }, failures };
      } catch (error) {
        failures.push({ provider: attempt.provider, model, reason: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return { failures };
}
