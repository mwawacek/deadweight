import { type ReactNode, useEffect, useId, useRef } from "react";
import { useLocale } from "../i18n/locale.tsx";

const CONFIRMED = "confirmed";

/**
 * Asks once and is open as long as it is rendered. The native dialog keeps the
 * focus inside, closes on Escape and gives the focus back afterwards.
 */
export function ConfirmDialog({
  title,
  text,
  children,
  confirm,
  look,
  onClose,
}: {
  title: string;
  text: string;
  /** Details between the question and its explanation. */
  children?: ReactNode;
  confirm: string;
  look: "primary" | "danger";
  onClose(confirmed: boolean): void;
}) {
  const { cancel } = useLocale().texts;
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-details ${id}-text`}
      onClose={(event) =>
        onClose(event.currentTarget.returnValue === CONFIRMED)
      }
    >
      <form method="dialog">
        <h2 id={`${id}-title`}>{title}</h2>
        <div id={`${id}-details`}>{children}</div>
        <p id={`${id}-text`} className="dialog-text">
          {text}
        </p>
        {/* Cancel comes first, so that it has the focus. */}
        <div className="dialog-buttons">
          <button type="submit" className="button plain">
            {cancel}
          </button>
          <button type="submit" className={`button ${look}`} value={CONFIRMED}>
            {confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}
