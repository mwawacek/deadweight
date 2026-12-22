import {
  CATEGORY_RISK,
  type CategoryId,
  MIN_ITEM_BYTES,
} from "@deadweight/core/types";
import { useId } from "react";
import { useLocale } from "../i18n/locale.tsx";
import { type Category, itemsOf, totalBytes } from "../state.ts";
import { Button } from "./button.tsx";
import { Checkbox } from "./checkbox.tsx";
import { ItemRow } from "./item-row.tsx";

interface CategorySectionProps {
  id: CategoryId;
  category: Category;
  expanded: boolean;
  /** Whether the selection cannot be changed right now. */
  locked: boolean;
  onToggleExpanded(): void;
  onToggleAll(): void;
  onToggleItem(itemId: string): void;
  onReveal(itemId: string): void;
  onOpenPrivacySettings(): void;
}

export function CategorySection(props: CategorySectionProps) {
  const { id, category, expanded, locked } = props;
  const { texts } = useLocale();
  const { name, hint } = texts.categories[id];
  const domId = useId();
  const items = itemsOf(category);
  const selected = items.filter((item) => item.selected).length;
  const risk = CATEGORY_RISK[id];

  return (
    <section className="category" aria-labelledby={`${domId}-name`}>
      <div className="category-head">
        <Checkbox
          aria-label={texts.category.selectAll(name)}
          checked={items.length > 0 && selected === items.length}
          indeterminate={selected > 0 && selected < items.length}
          disabled={locked || items.length === 0}
          onChange={props.onToggleAll}
        />
        <div>
          <h2>
            <button
              type="button"
              id={`${domId}-name`}
              className="disclosure"
              aria-expanded={expanded}
              aria-describedby={`${domId}-total ${domId}-hint`}
              onClick={props.onToggleExpanded}
            >
              {name}
            </button>
          </h2>
          <p id={`${domId}-hint`} className="muted">
            {hint}
          </p>
        </div>
        <span className={`pill ${risk}`}>{texts.risk[risk]}</span>
        <div id={`${domId}-total`} className="total">
          <Total category={category} />
        </div>
      </div>
      {expanded && <Details {...props} />}
    </section>
  );
}

function Total({ category }: { category: Category }) {
  const { texts, bytes } = useLocale();
  switch (category.status) {
    case "idle":
      return "–";
    case "scanning":
      return <span className="muted">{texts.category.measuring}</span>;
    case "failed":
      return category.code === "access-denied" ? (
        <span className="warning">{texts.category.locked}</span>
      ) : (
        <span className="problem">{texts.category.failed}</span>
      );
    case "done": {
      const total = bytes(totalBytes(category.items));
      return (
        <>
          {category.items.length > 0 ? (
            <>
              <span className="muted">{texts.category.upTo}</span>{" "}
              <span className="number">{total}</span>
            </>
          ) : (
            <span className="muted">{texts.category.empty}</span>
          )}
          {category.unreadable.length > 0 && (
            <small className="warning">{texts.category.partial}</small>
          )}
        </>
      );
    }
  }
}

function Details(props: CategorySectionProps) {
  const { category, locked } = props;
  const texts = useLocale().texts.category;
  const settingsButton = (
    <Button onClick={props.onOpenPrivacySettings}>
      {texts.openPrivacySettings}
    </Button>
  );

  switch (category.status) {
    case "idle":
      return <p className="category-note">{texts.waiting}</p>;
    case "scanning":
      return <p className="category-note">{texts.measuring}</p>;
    case "failed":
      return category.code === "access-denied" ? (
        <div className="category-note">
          <p>{texts.lockedDetail(category.path)}</p>
          {settingsButton}
        </div>
      ) : (
        <p className="category-note">{texts.failedDetail(category.path)}</p>
      );
    case "done": {
      const { items, unreadable } = category;
      const largest = Math.max(MIN_ITEM_BYTES, ...items.map((i) => i.bytes));
      return (
        <>
          {unreadable.length > 0 && (
            <div className="category-note">
              <div>
                <p>{texts.partialDetail(unreadable.length)}</p>
                <ul>
                  {unreadable.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
              </div>
              {settingsButton}
            </div>
          )}
          {items.length === 0 ? (
            <p className="category-note">
              {category.emptied ? texts.nothingLeft : texts.nothingFound}
            </p>
          ) : (
            <ul className="items">
              {items.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  share={item.bytes / largest}
                  locked={locked}
                  onToggle={() => props.onToggleItem(item.id)}
                  onReveal={() => props.onReveal(item.id)}
                />
              ))}
            </ul>
          )}
        </>
      );
    }
  }
}
