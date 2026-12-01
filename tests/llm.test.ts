import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { detections } from "../src/data/detections.ts";
import { brandById } from "../src/data/brands.ts";
import { triageHeuristic } from "../src/lib/agent/index.ts";
import { refineWithLlm } from "../src/lib/agent/llm.ts";
import type { DraftDecision } from "../src/lib/types.ts";

const detection = detections.find((item) => item.id === "DET-2401");
if (!detection) throw new Error("DET-2401 missing");
const brand = brandById[detection.brandId];
const heuristic = triageHeuristic(detection);

const previousFetch = globalThis.fetch;
const previousOpenAi = process.env.OPENAI_API_KEY;
const previousAnthropic = process.env.ANTHROPIC_API_KEY;

function restoreEnv() {
  globalThis.fetch = previousFetch;
  if (previousOpenAi === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = previousOpenAi;
  if (previousAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = previousAnthropic;
}

function useKeys(keys: { openai?: string; anthropic?: string }) {
  if (keys.openai) process.env.OPENAI_API_KEY = keys.openai;
  else delete process.env.OPENAI_API_KEY;
  if (keys.anthropic) process.env.ANTHROPIC_API_KEY = keys.anthropic;
  else delete process.env.ANTHROPIC_API_KEY;
}

function openAiResponse(content: string, status = 200): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

function assertVerdictUnchanged(result: DraftDecision, draft: DraftDecision) {
  assert.equal(result.decision, draft.decision);
  assert.equal(result.confidence, draft.confidence);
  assert.equal(result.riskScore, draft.riskScore);
  assert.equal(result.dryRun, true);
}

describe("LLM refine", { concurrency: false }, () => {
  afterEach(() => {
    restoreEnv();
  });

  test("a successful response updates the rationale and leaves the verdict", async () => {
    useKeys({ openai: "test-openai" });
    globalThis.fetch = async () =>
      openAiResponse(
        JSON.stringify({
          decision: heuristic.decision,
          confidence: 0.99,
          rationale: "Tighter rationale. A human remains the decision-maker.",
        }),
      );

    const result = await refineWithLlm(detection, brand, heuristic);
    assertVerdictUnchanged(result, heuristic);
    assert.equal(
      result.rationale,
      "Tighter rationale. A human remains the decision-maker.",
    );
    assert.equal(result.scorer, "heuristic+llm");
    assert.equal(result.llmSuggestion, undefined);
    assert.equal(result.llmFallback, undefined);
  });

  test("a disagreeing model is a suggestion and does not change the verdict", async () => {
    useKeys({ openai: "test-openai" });
    globalThis.fetch = async () =>
      openAiResponse(
        JSON.stringify({
          decision: "REJECT",
          confidence: 0.1,
          rationale: "This host looks official.",
        }),
      );

    const result = await refineWithLlm(detection, brand, heuristic);
    assert.notEqual(heuristic.decision, "REJECT");
    assertVerdictUnchanged(result, heuristic);
    assert.equal(result.rationale, heuristic.rationale);
    assert.equal(result.scorer, "heuristic+llm");
    assert.deepEqual(result.llmSuggestion, {
      decision: "REJECT",
      rationale: "This host looks official.",
    });
    assert.equal(result.llmFallback, undefined);
  });

  test("malformed JSON keeps the heuristic draft and records a fallback", async () => {
    useKeys({ openai: "test-openai" });
    globalThis.fetch = async () => openAiResponse("not json");

    const result = await refineWithLlm(detection, brand, heuristic);
    assertVerdictUnchanged(result, heuristic);
    assert.equal(result.rationale, heuristic.rationale);
    assert.equal(result.scorer, "heuristic");
    assert.equal(result.llmSuggestion, undefined);
    assert.match(result.llmFallback ?? "", /could not be read/);
  });

  test("a failed model request keeps the heuristic draft", async () => {
    useKeys({ openai: "test-openai" });
    globalThis.fetch = async () => openAiResponse("{}", 503);

    const httpFailure = await refineWithLlm(detection, brand, heuristic);
    assertVerdictUnchanged(httpFailure, heuristic);
    assert.equal(httpFailure.rationale, heuristic.rationale);
    assert.equal(httpFailure.scorer, "heuristic");
    assert.match(httpFailure.llmFallback ?? "", /request failed/);

    globalThis.fetch = async () => {
      throw new Error("network down");
    };
    const thrown = await refineWithLlm(detection, brand, heuristic);
    assertVerdictUnchanged(thrown, heuristic);
    assert.equal(thrown.rationale, heuristic.rationale);
    assert.match(thrown.llmFallback ?? "", /request failed/);
  });

  test("an Anthropic success is rationale-only as well", async () => {
    useKeys({ anthropic: "test-anthropic" });
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: JSON.stringify({
                decision: heuristic.decision,
                rationale: "Anthropic rationale. A human remains the decision-maker.",
              }),
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );

    const result = await refineWithLlm(detection, brand, heuristic);
    assertVerdictUnchanged(result, heuristic);
    assert.equal(
      result.rationale,
      "Anthropic rationale. A human remains the decision-maker.",
    );
    assert.equal(result.llmSuggestion, undefined);
    assert.equal(result.scorer, "heuristic+llm");
  });
});
