import { useId } from "react";
import { useLocale } from "../i18n/locale.tsx";
import type { Item } from "../state.ts";
import { Button } from "./button.tsx";
import { Checkbox } from "./checkbox.tsx";

export function ItemRow({
  item,
  share,
  locked,
  onToggle,
  onReveal,
}: {
  item: Item;
  /** Its size relative to the largest item of the category, from 0 to 1. */
  share: number;
  locked: boolean;
  onToggle(): void;
  onReveal(): void;
}) {
  const { texts, bytes } = useLocale();
  const id = useId();
  return (
    <li className={item.failure ? "item failed" : "item"}>
      <Checkbox
        id={id}
        checked={item.selected}
        disabled={locked}
        aria-describedby={`${id}-size ${id}-notes`}
        onChange={onToggle}
      />
      <div className="item-text">
        <label htmlFor={id}>
          <span className="item-name">{item.name}</span>
          <span className="muted">{item.displayPath}</span>
        </label>
        <div id={`${id}-notes`}>
          {item.incomplete && (
            <p className="warning">{texts.item.incomplete}</p>
          )}
          {item.failure && (
            <p className="problem">{texts.item.notMoved[item.failure]}</p>
          )}
        </div>
      </div>
      <div className="bar" aria-hidden="true">
        <div style={{ width: `${Math.max(share * 100, 2)}%` }} />
      </div>
      <span id={`${id}-size`} className="number item-size">
        {bytes(item.bytes)}
      </span>
      <Button
        look="link"
        aria-label={texts.item.revealNamed(item.name)}
        onClick={onReveal}
      >
        {texts.item.reveal}
      </Button>
    </li>
  );
}
