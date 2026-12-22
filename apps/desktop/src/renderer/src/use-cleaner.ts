import type { CategoryId } from "@deadweight/core/types";
import { useEffect, useEffectEvent, useReducer, useRef, useState } from "react";
import { hasScannedBefore, rememberScan } from "./first-start.ts";
import { useLocale } from "./i18n/locale.tsx";
import { request } from "./request.ts";
import {
  allItems,
  initialState,
  reduce,
  scanFailure,
  summarizeTrash,
  totalBytes,
} from "./state.ts";

export interface Message {
  tone: "info" | "error";
  text: string;
  /** What the button of the message does, if it has one. */
  action?: "empty-trash" | "open-privacy-settings" | "scan";
  /** Whether the list has items now that say why they were not moved. */
  failedItems?: boolean;
}

export type DiskUsage =
  | { status: "loading" | "failed" }
  | { status: "known"; totalBytes: number; freeBytes: number };

/** Connects the state of the interface with the main process. */
export function useCleaner() {
  const api = window.deadweight;
  const { texts, bytes } = useLocale();
  const { errors, result } = texts;

  const [state, dispatch] = useReducer(reduce, initialState);
  const [disk, setDisk] = useState<DiskUsage>({ status: "loading" });
  const [emptying, setEmptying] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  /** What the last scan found; stays the same when items are moved later. */
  const [scanSummary, setScanSummary] = useState("");
  const [expanded, setExpanded] = useState<ReadonlySet<CategoryId>>(new Set());

  const showError = (text: string) => setMessage({ tone: "error", text });

  async function refreshDisk() {
    const usage = await request(api.getDiskUsage());
    setDisk(
      usage.ok ? { status: "known", ...usage.value } : { status: "failed" },
    );
  }

  async function startScan() {
    const started = await request(api.startScan());
    if (!started.ok) {
      const texts = { ...errors.startScan, unexpected: errors.unexpected };
      return showError(texts[started.code]);
    }
    setMessage(null);
    setScanSummary("");
    dispatch({ type: "scan-started", scanId: started.value.scanId });
    rememberScan();
  }

  async function moveToTrash(itemIds: string[]) {
    if (state.scanId === null) return;
    setMessage(null);
    dispatch({ type: "trash-started", itemIds });
    const moved = await request(api.trashItems(state.scanId, itemIds));
    const outcomes = moved.ok ? moved.value : [];
    dispatch({ type: "trash-finished", outcomes });
    if (moved.ok) {
      const summary = summarizeTrash(state, outcomes);
      setExpanded((ids) => new Set([...ids, ...summary.failedCategories]));
      setMessage(describeTrash(summary));
    } else if (moved.code === "unexpected") {
      const text = errors.trashInterrupted;
      setMessage({ tone: "error", text, action: "scan" });
    } else {
      showError(errors.trashItems[moved.code]);
    }
    await refreshDisk();
  }

  function describeTrash(summary: ReturnType<typeof summarizeTrash>): Message {
    const { moved, failed } = summary;
    const text = [
      moved > 0 && result.moved(moved, bytes(summary.bytes)),
      moved > 0 && result.freeSpace,
      failed > 0 && result.notMoved(failed),
    ];
    return {
      tone: failed > 0 ? "error" : "info",
      text: text.filter(Boolean).join(" "),
      failedItems: failed > 0,
      ...(moved > 0 && { action: "empty-trash" }),
    };
  }

  async function emptyTrash() {
    // Otherwise the same error twice in a row would not be announced again.
    setMessage(null);
    setEmptying(true);
    const emptied = await request(api.emptyTrash());
    setEmptying(false);
    if (emptied.ok) {
      setMessage({ tone: "info", text: result.emptied });
    } else {
      const texts = { ...errors.emptyTrash, unexpected: errors.unexpected };
      showError(texts[emptied.code]);
    }
    await refreshDisk();
  }

  async function revealItem(itemId: string) {
    if (state.scanId === null) return;
    const revealed = await request(api.revealItem(state.scanId, itemId));
    if (revealed.ok) return;
    const texts = { ...errors.revealItem, unexpected: errors.unexpected };
    showError(texts[revealed.code]);
  }

  async function openPrivacySettings() {
    const opened = await request(api.openPrivacySettings());
    if (opened.ok) return;
    const texts = {
      ...errors.openPrivacySettings,
      unexpected: errors.unexpected,
    };
    showError(texts[opened.code]);
  }

  function toggleExpanded(categoryId: CategoryId) {
    setExpanded((ids) => {
      const next = new Set(ids);
      if (!next.delete(categoryId)) next.add(categoryId);
      return next;
    });
  }

  useEffect(
    () =>
      window.deadweight.onScanEvent((update) =>
        dispatch({ type: "scan-update", update }),
      ),
    [],
  );

  const onScanEnd = useEffectEvent(() => {
    void refreshDisk();
    if (scanFailure(state)) return;
    const items = allItems(state);
    setScanSummary(result.scanned(items.length, bytes(totalBytes(items))));
  });
  useEffect(() => {
    if (state.scanId !== null && !state.scanning) onScanEnd();
  }, [state.scanId, state.scanning]);

  const opened = useRef(false);
  const onOpen = useEffectEvent(() => {
    // Strict mode runs effects twice, but a second scan would be refused.
    if (opened.current) return;
    opened.current = true;
    void refreshDisk();
    if (hasScannedBefore()) void startScan();
  });
  useEffect(() => onOpen(), []);

  return {
    state,
    dispatch,
    disk,
    emptying,
    message,
    scanSummary,
    expanded,
    toggleExpanded,
    startScan,
    moveToTrash,
    emptyTrash,
    revealItem,
    openPrivacySettings,
  };
}
