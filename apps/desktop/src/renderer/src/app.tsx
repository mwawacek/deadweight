import { CATEGORY_IDS } from "@deadweight/core/types";
import { useEffect, useRef, useState } from "react";
import { Button } from "./components/button.tsx";
import { CategorySection } from "./components/category-section.tsx";
import { ConfirmDialog } from "./components/confirm-dialog.tsx";
import { Header } from "./components/header.tsx";
import { Notice } from "./components/notice.tsx";
import { SelectionBar } from "./components/selection-bar.tsx";
import { useLocale } from "./i18n/locale.tsx";
import {
  allItems,
  finishedCount,
  type Selection,
  scanFailure,
  selection,
} from "./state.ts";
import { type Message, useCleaner } from "./use-cleaner.ts";

/**
 * The selection is the one the user was asked about: a running scan may add to
 * the current one while the dialog is open.
 */
type Question = { type: "trash"; selection: Selection } | { type: "empty" };

export function App() {
  const { texts, bytes } = useLocale();
  const cleaner = useCleaner();
  const { state, dispatch, message } = cleaner;
  const demo = useDemo();
  const [question, setQuestion] = useState<Question | null>(null);

  const selected = selection(state);
  const items = allItems(state);
  const progress = {
    finished: finishedCount(state),
    total: CATEGORY_IDS.length,
  };
  const busy = state.movingCount > 0 || cleaner.emptying;
  const shown = message ?? scanFailureMessage();

  const scanButton = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!message) return;
    // The button that led here may be gone, and the keyboard focus with it.
    if (document.activeElement === document.body) notice.current?.focus();
    if (message.failedItems) {
      const failed = document.querySelector(".item.failed");
      failed?.scrollIntoView({ block: "nearest" });
    }
  }, [message]);

  function scanFailureMessage(): Message | null {
    const { allLocked, scanFailed } = texts.result;
    switch (scanFailure(state)) {
      case "locked":
        return {
          tone: "error",
          text: allLocked,
          action: "open-privacy-settings",
        };
      case "error":
        return { tone: "error", text: scanFailed, action: "scan" };
      case null:
        return null;
    }
  }

  function scanAgain() {
    // The button of the message goes away, the one in the header does not.
    scanButton.current?.focus();
    void cleaner.startScan();
  }

  function messageButton(action: Message["action"]) {
    switch (action) {
      case "empty-trash":
        return (
          <Button
            look="primary"
            disabled={busy}
            onClick={() => setQuestion({ type: "empty" })}
          >
            {texts.selection.emptyTrash}
          </Button>
        );
      case "open-privacy-settings":
        return (
          <Button look="primary" onClick={cleaner.openPrivacySettings}>
            {texts.category.openPrivacySettings}
          </Button>
        );
      case "scan":
        return (
          <Button
            look="primary"
            disabled={state.scanning || busy}
            onClick={scanAgain}
          >
            {texts.header.scanAgain}
          </Button>
        );
      case undefined:
        return undefined;
    }
  }

  return (
    <>
      <Header
        disk={cleaner.disk}
        demo={demo}
        scan={{
          running: state.scanning,
          first: state.scanId === null,
          disabled: state.scanning || busy,
          ...progress,
        }}
        scanButton={scanButton}
        onScan={cleaner.startScan}
      />
      {/* Always there, as screen readers only announce changes to it. */}
      <div className="visually-hidden" role="status" aria-atomic={false}>
        <p>{cleaner.scanSummary}</p>
        <p>{shown?.text}</p>
      </div>
      {shown && (
        <Notice
          ref={notice}
          tone={shown.tone}
          action={messageButton(shown.action)}
        >
          {shown.text}
        </Notice>
      )}
      {state.scanId === null && !shown && (
        <Notice tone="info">{texts.welcome}</Notice>
      )}
      <main>
        {CATEGORY_IDS.map((id) => (
          <CategorySection
            key={id}
            id={id}
            category={state.categories[id]}
            expanded={cleaner.expanded.has(id)}
            locked={state.movingCount > 0}
            onToggleExpanded={() => cleaner.toggleExpanded(id)}
            onToggleAll={() =>
              dispatch({ type: "toggle-category", categoryId: id })
            }
            onToggleItem={(itemId) => dispatch({ type: "toggle-item", itemId })}
            onReveal={cleaner.revealItem}
            onOpenPrivacySettings={cleaner.openPrivacySettings}
          />
        ))}
      </main>
      <SelectionBar
        selection={selected}
        movingCount={state.movingCount}
        emptying={cleaner.emptying}
        progress={state.scanning ? progress : null}
        hasItems={items.length > 0}
        onTrash={() => setQuestion({ type: "trash", selection: selected })}
        onEmptyTrash={() => setQuestion({ type: "empty" })}
      />
      {question?.type === "trash" && (
        <ConfirmDialog
          title={texts.trashDialog.title(question.selection.ids.length)}
          text={texts.trashDialog.text(
            bytes(question.selection.bytes),
            question.selection.incomplete,
          )}
          confirm={texts.selection.trash}
          look="primary"
          onClose={(confirmed) => {
            setQuestion(null);
            if (confirmed) void cleaner.moveToTrash(question.selection.ids);
          }}
        >
          <ul className="dialog-list">
            {question.selection.categories.map((category) => (
              <li key={category.id}>
                <span>{texts.categories[category.id].name}</span>{" "}
                <span className="muted">
                  {texts.trashDialog.items(category.count)}
                </span>{" "}
                <span className="number">{bytes(category.bytes)}</span>
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
      {question?.type === "empty" && (
        <ConfirmDialog
          {...texts.emptyDialog}
          look="danger"
          onClose={(confirmed) => {
            setQuestion(null);
            if (confirmed) void cleaner.emptyTrash();
          }}
        />
      )}
    </>
  );
}

function useDemo(): boolean {
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    window.deadweight
      .getAppInfo()
      .then((info) => setDemo(info.demo))
      .catch((error: unknown) => {
        console.error("Reading the app info failed", error);
      });
  }, []);
  return demo;
}
