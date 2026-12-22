import type { ComponentProps } from "react";

interface ButtonProps extends ComponentProps<"button"> {
  look?: "plain" | "primary" | "danger" | "link";
}

/**
 * Stays focusable while disabled: many buttons lock themselves by being
 * clicked, and keyboard users would lose their place otherwise.
 */
export function Button({
  look = "plain",
  disabled = false,
  onClick,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      className={`button ${look}`}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onClick}
      {...rest}
    />
  );
}
