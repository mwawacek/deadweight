import type { ReactNode, Ref } from "react";

/** A message above the list, with room for one button. */
export function Notice({
  tone,
  children,
  action,
  ref,
}: {
  tone: "info" | "error";
  children: ReactNode;
  action?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} className={`notice ${tone}`} tabIndex={-1}>
      <p>{children}</p>
      {action}
    </div>
  );
}
