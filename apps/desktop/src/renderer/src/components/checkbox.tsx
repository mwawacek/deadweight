import { type ComponentProps, useEffect, useRef } from "react";

/** A checkbox that can also show that only a part is selected. */
export function Checkbox({
  indeterminate = false,
  ...rest
}: ComponentProps<"input"> & { indeterminate?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // There is no HTML attribute for this.
    if (input.current) input.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return <input ref={input} type="checkbox" {...rest} />;
}
