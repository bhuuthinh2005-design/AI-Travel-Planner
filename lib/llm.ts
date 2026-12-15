export interface LlmTokenUsage {
  promptTokens: number;
  completionTokens: number;
}

export interface LlmJsonResponse {
  text: string;
  usage: LlmTokenUsage;
  model: string;
}

export interface LlmClient {
  model: string;
  generateJson(prompt: string, signal?: AbortSignal): Promise<LlmJsonResponse>;
}

const GEMINI_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
];

export function getConfiguredModelName(): string {
  return process.env.LLM_MODEL?.trim() || "deepseek-chat";
}

function isOpenAiCompatible(model: string, apiKey: string, baseUrl?: string): boolean {
  if (baseUrl && baseUrl.trim().length > 0) return true;
  if (model.startsWith("deepseek") || model.startsWith("gpt-")) return true;
  if (apiKey.startsWith("sk-")) return true;
  return false;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(t);
        reject(new Error("Aborted"));
        return;
      }
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(t);
          reject(new Error("Aborted"));
        },
        { once: true },
      );
    }
  });
}

function createOpenAiCompatibleClient(options: {
  apiKey: string;
  model: string;
  baseUrl: string;
}): LlmClient {
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    model: options.model,
    async generateJson(prompt: string, signal?: AbortSignal): Promise<LlmJsonResponse> {
      let lastError = "No response from LLM API";
      for (let attempt = 0; attempt < 3; attempt++) {
        if (signal?.aborted) {
          throw new Error("LLM request aborted (time limit reached)");
        }
        const perAttempt = new AbortController();
        const timeout = setTimeout(() => perAttempt.abort(), 25_000);
        const onParentAbort = () => perAttempt.abort();
        signal?.addEventListener("abort", onParentAbort, { once: true });

        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${options.apiKey}`,
            },
            body: JSON.stringify({
              model: options.model,
              temperature: 0.2,
              response_format: { type: "json_object" },
              messages: [
                {
                  role: "system",
                  content:
                    "You are AI Travel Planner for Ho Chi Minh City. Always respond with valid JSON matching the requested schema.",
                },
                { role: "user", content: prompt },
              ],
            }),
            signal: perAttempt.signal,
          });

          if (res.ok) {
            const data = (await res.json()) as {
              model?: string;
              choices?: { message?: { content?: string } }[];
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const text = (data.choices?.[0]?.message?.content ?? "").trim();
            return {
              text,
              model: data.model ?? options.model,
              usage: {
                promptTokens: data.usage?.prompt_tokens ?? 0,
                completionTokens: data.usage?.completion_tokens ?? 0,
              },
            };
          }

          const errBody = await res.text().catch(() => "");
          lastError = `LLM API ${options.model} error ${res.status}: ${errBody.slice(0, 200)}`;
          if (res.status === 429 || res.status >= 500) {
            await sleep(800 * (attempt + 1), signal);
            continue;
          }
          break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          if (signal?.aborted) throw err;
          await sleep(500, signal);
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener("abort", onParentAbort);
        }
      }
      throw new Error(lastError);
    },
  };
}

/**
 * Server-side LLM client supporting DeepSeek (OpenAI-compatible) and Gemini (Google AI Studio).
 * Reads LLM_API_KEY strictly on the server; never shipped to the browser.
 */
export function createGeminiClient(options?: {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}): LlmClient {
  const apiKey = options?.apiKey ?? process.env.LLM_API_KEY?.trim();
  const primaryModel = options?.model ?? getConfiguredModelName();
  const baseUrl = options?.baseUrl ?? process.env.LLM_BASE_URL?.trim();

  if (!apiKey) {
    throw new Error(
      "LLM_API_KEY is not configured on the server. Copy .env.example to .env and set LLM_API_KEY.",
    );
  }

  if (isOpenAiCompatible(primaryModel, apiKey, baseUrl)) {
    return createOpenAiCompatibleClient({
      apiKey,
      model: primaryModel,
      baseUrl: baseUrl || "https://api.deepseek.com",
    });
  }

  const candidateModels = [
    primaryModel,
    ...GEMINI_FALLBACK_MODELS.filter((m) => m !== primaryModel),
  ];

  return {
    model: primaryModel,
    async generateJson(prompt: string, signal?: AbortSignal): Promise<LlmJsonResponse> {
      let lastError = "No response from Gemini API";
      for (const model of candidateModels) {
        const attempts = model === primaryModel ? 1 : 2;
        const attemptTimeoutMs = model === primaryModel ? 6_000 : 12_000;
        for (let attempt = 0; attempt < attempts; attempt++) {
          if (signal?.aborted) {
            throw new Error("LLM request aborted (time limit reached)");
          }
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
          const perAttemptController = new AbortController();
          const attemptTimeout = setTimeout(() => perAttemptController.abort(), attemptTimeoutMs);
          const onParentAbort = () => perAttemptController.abort();
          signal?.addEventListener("abort", onParentAbort, { once: true });

          try {
            const cfg: Record<string, unknown> = {
              temperature: 0.2,
              responseMimeType: "application/json",
            };
            if (model.startsWith("gemini-4")) {
              cfg.thinkingConfig = { thinkingLevel: "LOW" };
            }
            const res = await fetch(url, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey,
              },
              body: JSON.stringify({
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: cfg,
              }),
              signal: perAttemptController.signal,
            });

            if (res.ok) {
              const data = (await res.json()) as {
                candidates?: { content?: { parts?: { text?: string }[] } }[];
                usageMetadata?: {
                  promptTokenCount?: number;
                  candidatesTokenCount?: number;
                  thoughtsTokenCount?: number;
                };
              };
              const text =
                data.candidates?.[0]?.content?.parts
                  ?.map((p) => p.text ?? "")
                  .join("")
                  .trim() ?? "";
              return {
                text,
                model,
                usage: {
                  promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
                  completionTokens:
                    (data.usageMetadata?.candidatesTokenCount ?? 0) +
                    (data.usageMetadata?.thoughtsTokenCount ?? 0),
                },
              };
            }

            const errBody = await res.text().catch(() => "");
            lastError = `Gemini API ${model} error ${res.status}: ${errBody.slice(0, 200)}`;
            if (res.status === 503 || res.status === 429) {
              if (attempt + 1 < attempts) await sleep(500 * (attempt + 1), signal);
              continue;
            }
            break;
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            if (signal?.aborted) throw err;
            if (attempt + 1 < attempts) await sleep(400, signal);
          } finally {
            clearTimeout(attemptTimeout);
            signal?.removeEventListener("abort", onParentAbort);
          }
        }
      }
      throw new Error(lastError);
    },
  };
}
