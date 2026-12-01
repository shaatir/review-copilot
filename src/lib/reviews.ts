"use client";

import { useSyncExternalStore } from "react";
import type { Decision, HumanReview } from "@/lib/types";

const KEY = "review-copilot.reviews";
const EMPTY: Record<string, HumanReview> = Object.freeze({});
const listeners = new Set<() => void>();
let snapshot: Record<string, HumanReview> = EMPTY;
let rawCache: string | null = null;
let storageBound = false;

function notify() {
  for (const listener of listeners) listener();
}

function browserLocalStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStoredRaw(store: Storage): string | null {
  const current = store.getItem(KEY);
  if (current) return current;
  // Older demos kept the call in sessionStorage, which died with the tab.
  try {
    const legacy = window.sessionStorage.getItem(KEY);
    if (!legacy) return null;
    store.setItem(KEY, legacy);
    return legacy;
  } catch {
    return null;
  }
}

export function displayedDecision(
  draft: Decision,
  review: HumanReview | undefined,
): { decision: Decision; source: "draft" | "human" } {
  if (review) return { decision: review.decision, source: "human" };
  return { decision: draft, source: "draft" };
}

export function loadReviews(): Record<string, HumanReview> {
  const store = browserLocalStorage();
  if (!store) return EMPTY;
  try {
    const raw = readStoredRaw(store);
    if (raw === rawCache) return snapshot;
    rawCache = raw;
    snapshot = raw ? (JSON.parse(raw) as Record<string, HumanReview>) : EMPTY;
    return snapshot;
  } catch {
    rawCache = null;
    snapshot = EMPTY;
    return snapshot;
  }
}

export function saveReview(review: HumanReview): Record<string, HumanReview> {
  const next = { ...loadReviews(), [review.detectionId]: review };
  const encoded = JSON.stringify(next);
  const store = browserLocalStorage();
  if (store) store.setItem(KEY, encoded);
  rawCache = encoded;
  snapshot = next;
  notify();
  return next;
}

function bindStorage() {
  if (storageBound || typeof window === "undefined") return;
  storageBound = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== KEY) return;
    rawCache = null;
    notify();
  });
}

export function subscribeReviews(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  bindStorage();
  return () => {
    listeners.delete(onStoreChange);
  };
}

export function getReviewsServerSnapshot() {
  return EMPTY;
}

export function useReviews(): Record<string, HumanReview> {
  return useSyncExternalStore(
    subscribeReviews,
    loadReviews,
    getReviewsServerSnapshot,
  );
}

/** Drops the in-memory snapshot so the next read hits storage. */
export function resetReviewStoreForTests() {
  snapshot = EMPTY;
  rawCache = null;
  storageBound = false;
}
