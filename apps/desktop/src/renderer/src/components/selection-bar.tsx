import { useLocale } from "../i18n/locale.tsx";
import type { Selection } from "../state.ts";
import { Button } from "./button.tsx";

export function SelectionBar({
  selection,
  movingCount,
  emptying,
  progress,
  hasItems,
  onTrash,
  onEmptyTrash,
}: {
  selection: Selection;
  movingCount: number;
  emptying: boolean;
  /** How far the running scan is. */
  progress: { finished: number; total: number } | null;
  hasItems: boolean;
  onTrash(): void;
  onEmptyTrash(): void;
}) {
  const { texts, bytes } = useLocale();
  const count = selection.ids.length;
  const busy = movingCount > 0 || emptying;

  function title(): string {
    if (movingCount > 0) return texts.selection.moving(movingCount);
    if (emptying) return texts.selection.emptying;
    if (count === 0) return texts.selection.none;
    return texts.selection.count(count, bytes(selection.bytes));
  }

  function hint(): string {
    if (progress) {
      return texts.header.progress(progress.finished, progress.total);
    }
    if (count > 0) return texts.selection.recoverable;
    return hasItems ? texts.selection.pickSomething : texts.selection.scanFirst;
  }

  return (
    <footer>
      <div className="selection">
        <strong>{title()}</strong>
        <p className="muted">{hint()}</p>
      </div>
      <Button disabled={busy} onClick={onEmptyTrash}>
        {texts.selection.emptyTrash}
      </Button>
      <Button look="primary" disabled={busy || count === 0} onClick={onTrash}>
        {texts.selection.trash}
      </Button>
    </footer>
  );
}
