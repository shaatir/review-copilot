import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { DEFAULT_ANTHROPIC_MODEL } from "../src/lib/agent/llm.ts";
import {
  displayedDecision,
  loadReviews,
  resetReviewStoreForTests,
  saveReview,
} from "../src/lib/reviews.ts";

const KEY = "review-copilot.reviews";

function memoryStorage(initial?: Record<string, string>): Storage {
  const data = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
    removeItem(key: string) {
      data.delete(key);
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
  };
}

function installWindow() {
  const local = memoryStorage();
  const session = memoryStorage();
  const target = globalThis as unknown as { window?: Window };
  target.window = {
    localStorage: local,
    sessionStorage: session,
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Window;
  resetReviewStoreForTests();
  return { local, session };
}

describe("human decisions", { concurrency: false }, () => {
  afterEach(() => {
    const target = globalThis as unknown as { window?: Window };
    delete target.window;
    resetReviewStoreForTests();
  });

  test("displayed decision prefers a recorded human call", () => {
    assert.deepEqual(
      displayedDecision("APPROVE", {
        detectionId: "DET-2401",
        decision: "REJECT",
        note: "",
        recordedAt: "2026-12-01T00:00:00.000Z",
      }),
      { decision: "REJECT", source: "human" },
    );
    assert.deepEqual(displayedDecision("WATCHLIST", undefined), {
      decision: "WATCHLIST",
      source: "draft",
    });
  });

  test("saveReview persists in localStorage and reloads after the tab snapshot is cleared", () => {
    const { local, session } = installWindow();
    saveReview({
      detectionId: "DET-2401",
      decision: "REJECT",
      note: "official docs",
      recordedAt: "2026-12-01T00:00:00.000Z",
    });
    assert.equal(session.getItem(KEY), null);
    assert.ok(local.getItem(KEY)?.includes("DET-2401"));

    resetReviewStoreForTests();
    const loaded = loadReviews();
    assert.equal(loaded["DET-2401"]?.decision, "REJECT");
    assert.equal(loaded["DET-2401"]?.note, "official docs");
  });

  test("a sessionStorage call is copied into localStorage", () => {
    const { local, session } = installWindow();
    session.setItem(
      KEY,
      JSON.stringify({
        "DET-2413": {
          detectionId: "DET-2413",
          decision: "REJECT",
          note: "allowlist",
          recordedAt: "2026-11-01T00:00:00.000Z",
        },
      }),
    );
    const loaded = loadReviews();
    assert.equal(loaded["DET-2413"]?.decision, "REJECT");
    assert.equal(local.getItem(KEY), session.getItem(KEY));
  });

  test("corrupt storage does not throw", () => {
    const { local } = installWindow();
    local.setItem(KEY, "{not json");
    assert.deepEqual(loadReviews(), {});
  });
});

test("anthropic fallback default is the current haiku 4.5 snapshot", () => {
  assert.equal(DEFAULT_ANTHROPIC_MODEL, "claude-haiku-4-5-20251001");
  assert.notEqual(DEFAULT_ANTHROPIC_MODEL, "claude-3-5-haiku-latest");
});
