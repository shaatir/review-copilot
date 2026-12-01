import type { Brand, Detection, DraftDecision } from "@/lib/types";

/**
 * Pinned Haiku 4.5 snapshot. `claude-3-5-haiku-latest` is retired and the
 * Messages call fails, while the UI still treats a set key as ready.
 * Haiku 4.5 still accepts this request's temperature. Override with ANTHROPIC_MODEL.
 * Newer `claude-haiku-5-5` rejects temperature, so it is not the drop-in default.
 */
export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-4-5-20251001";

const SYSTEM = `You are Review Copilot, a dry-run triage assistant for crypto brand-protection analysts.
You never block, approve, or submit IOCs anywhere. You only refine the rationale for a heuristic draft.
Return compact JSON: {"decision":"APPROVE"|"REJECT"|"WATCHLIST","rationale":"..."}.
APPROVE = recommend adding to a blocklist (malicious). REJECT = dismiss as false positive. WATCHLIST = hold.
The decision field is advisory. The heuristic verdict stays in force until a human changes it.
If you agree, write a tighter rationale for that verdict. If you disagree, set decision to your alternative and explain why; the product shows that as a suggestion and does not change the verdict.
Mention that a human remains the decision-maker.`;

export function isLlmConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY);
}

export async function refineWithLlm(
  detection: Detection,
  brand: Brand,
  draft: DraftDecision,
): Promise<DraftDecision> {
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;

  if (!openaiKey && !anthropicKey) {
    return draft;
  }

  const user = JSON.stringify(
    {
      brand: { name: brand.name, officialDomain: brand.officialDomain },
      detection: {
        id: detection.id,
        domain: detection.suspicious.domain,
        urls: detection.suspicious.urls,
        wallets: detection.suspicious.wallets,
        htmlKit: detection.suspicious.htmlKit,
        whoisDays: detection.suspicious.whois.registeredDaysAgo,
        excerpt: detection.suspicious.pageExcerpt,
      },
      heuristic: {
        decision: draft.decision,
        confidence: draft.confidence,
        riskScore: draft.riskScore,
        signals: draft.signals,
        evidence: draft.evidence,
        rationale: draft.rationale,
      },
    },
    null,
    2,
  );

  try {
    const parsed = openaiKey
      ? await callOpenAi(openaiKey, user)
      : await callAnthropic(anthropicKey as string, user);
    const rationale = parsed.rationale?.trim() ?? "";
    const disagrees = Boolean(parsed.decision && parsed.decision !== draft.decision);

    if (disagrees && parsed.decision) {
      return {
        ...draft,
        scorer: "heuristic+llm",
        dryRun: true,
        llmSuggestion: {
          decision: parsed.decision,
          rationale: rationale || "The model proposed a different verdict.",
        },
      };
    }

    return {
      ...draft,
      rationale: rationale || draft.rationale,
      scorer: "heuristic+llm",
      dryRun: true,
    };
  } catch (error) {
    const malformed = error instanceof LlmCallError && error.kind === "malformed";
    return {
      ...draft,
      dryRun: true,
      llmFallback: malformed
        ? "The model response could not be read, so the heuristic draft was kept."
        : "The model request failed, so the heuristic draft was kept.",
    };
  }
}

type LlmJson = {
  decision?: DraftDecision["decision"];
  confidence?: number;
  rationale?: string;
};

class LlmCallError extends Error {
  constructor(readonly kind: "http" | "malformed") {
    super(kind);
    this.name = "LlmCallError";
  }
}

async function callOpenAi(apiKey: string, user: string): Promise<LlmJson> {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
      temperature: 0.1,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: user },
      ],
    }),
  });
  if (!response.ok) throw new LlmCallError("http");
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const parsed = safeJson(data.choices?.[0]?.message?.content);
  if (!parsed) throw new LlmCallError("malformed");
  return parsed;
}

async function callAnthropic(
  apiKey: string,
  user: string,
): Promise<LlmJson> {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.ANTHROPIC_MODEL ?? DEFAULT_ANTHROPIC_MODEL,
      max_tokens: 400,
      temperature: 0.1,
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
    }),
  });
  if (!response.ok) throw new LlmCallError("http");
  const data = (await response.json()) as {
    content?: { type: string; text?: string }[];
  };
  const text = data.content?.find((part) => part.type === "text")?.text;
  const parsed = safeJson(text);
  if (!parsed) throw new LlmCallError("malformed");
  return parsed;
}

function safeJson(text: string | undefined): LlmJson | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text) as LlmJson;
    if (
      parsed.decision &&
      !["APPROVE", "REJECT", "WATCHLIST"].includes(parsed.decision)
    ) {
      delete parsed.decision;
    }
    return parsed;
  } catch {
    return null;
  }
}
