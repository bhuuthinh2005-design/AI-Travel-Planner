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

export function getConfiguredModelName(): string {
  return process.env.LLM_MODEL?.trim() || "gemini-2.5-flash";
}

/**
 * Server-side Gemini Flash client (Google AI Studio REST API).
 * Reads LLM_API_KEY strictly on the server and passes it via x-goog-api-key header (never in URLs).
 */
export function createGeminiClient(options?: { apiKey?: string; model?: string }): LlmClient {
  const apiKey = options?.apiKey ?? process.env.LLM_API_KEY?.trim();
  const model = options?.model ?? getConfiguredModelName();

  if (!apiKey) {
    throw new Error(
      "LLM_API_KEY is not configured on the server. Copy .env.example to .env and set LLM_API_KEY.",
    );
  }

  return {
    model,
    async generateJson(prompt: string, signal?: AbortSignal): Promise<LlmJsonResponse> {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: "application/json",
          },
        }),
        signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(`Gemini API error ${res.status}: ${errBody.slice(0, 240)}`);
      }

      const data = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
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
          completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
        },
      };
    },
  };
}
