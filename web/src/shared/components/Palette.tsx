import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog } from "./Dialog";
import { itemKey, rankItems } from "./paletteRank";

export interface PaletteItem {
  group: string;
  title: string;
  hint?: string;
  /** Extra words that should find this item (not shown). */
  keywords?: string;
  run: () => void;
}

const RECENT_MAX = 8;

function loadRecent(scope: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(`palette-recent:${scope}`) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveRecent(scope: string, key: string): void {
  try {
    const next = [key, ...loadRecent(scope).filter((k) => k !== key)].slice(0, RECENT_MAX);
    localStorage.setItem(`palette-recent:${scope}`, JSON.stringify(next));
  } catch {
    /* private window: no recents */
  }
}

/**
 * Command palette (Ctrl/Cmd+K): fuzzy ranking, a Recent group, and the ARIA combobox pattern (the input owns the
 * keyboard; aria-activedescendant points at the highlighted option of the listbox). The parent decides what is
 * searchable, so the public build only indexes portfolio content. `scope` keeps each app's recent picks apart.
 */
export function Palette({
  items,
  open,
  onClose,
  scope = "app",
  placeholder = "Jump to a section, project, role, skill or service",
}: {
  items: PaletteItem[];
  open: boolean;
  onClose: () => void;
  scope?: string;
  placeholder?: string;
}) {
  if (!open) return null;
  return <PaletteDialog items={items} onClose={onClose} scope={scope} placeholder={placeholder} />;
}

function PaletteDialog({
  items,
  onClose,
  scope,
  placeholder,
}: {
  items: PaletteItem[];
  onClose: () => void;
  scope: string;
  placeholder: string;
}) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [recent] = useState(() => loadRecent(scope));

  const shown = useMemo(() => rankItems(items, q, recent), [items, q, recent]);
  const active = Math.min(sel, Math.max(0, shown.length - 1));
  const optionId = (i: number) => `${id}-o${i}`;

  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  });

  const run = (x: PaletteItem | undefined) => {
    if (!x) return;
    const original = items.find((i) => i.title === x.title && (x.group === "Recent" || i.group === x.group)) ?? x;
    saveRecent(scope, itemKey(original));
    onClose();
    x.run();
  };

  // Options grouped under their heading: role=group with aria-labelledby, as the listbox pattern expects.
  const groups: { name: string; start: number; items: PaletteItem[] }[] = [];
  shown.forEach((x, i) => {
    const g = groups[groups.length - 1];
    if (g && g.name === x.group) g.items.push(x);
    else groups.push({ name: x.group, start: i, items: [x] });
  });

  return (
    <Dialog title="Search" onClose={onClose} initialFocus={input}>
      <input
        ref={input}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown.length ? optionId(active) : undefined}
        value={q}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        aria-label="Search"
        onChange={(e) => {
          setQ(e.target.value);
          setSel(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setSel(Math.min(active + 1, shown.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSel(Math.max(active - 1, 0));
          } else if (e.key === "Home" && e.ctrlKey) {
            e.preventDefault();
            setSel(0);
          } else if (e.key === "End" && e.ctrlKey) {
            e.preventDefault();
            setSel(shown.length - 1);
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(shown[active]);
          }
        }}
      />
      <div className="res" role="listbox" id={`${id}-list`} aria-label="Results">
        {shown.length === 0 && (
          <div className="gl" role="status">
            No matches
          </div>
        )}
        {groups.map((g) => (
          <div key={g.name + g.start} role="group" aria-labelledby={`${id}-g${g.start}`}>
            <div className="gl" id={`${id}-g${g.start}`} role="presentation">
              {g.name}
            </div>
            {g.items.map((x, k) => {
              const i = g.start + k;
              return (
                <button
                  key={i}
                  type="button"
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  tabIndex={-1}
                  onClick={() => run(x)}
                  onMouseMove={() => setSel(i)}
                >
                  <span>{x.title}</span>
                  <span className="hint">{x.hint}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="pfoot2" aria-hidden="true">
        <span>↑↓ move</span>
        <span>Enter open</span>
        <span>Esc close</span>
      </div>
    </Dialog>
  );
}

/** Ctrl/Cmd+K toggles the palette. */
export function usePaletteHotkey(toggle: () => void): void {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [toggle]);
}

/** Fires the "open the palette" event that the page hosting a Palette listens for. */
export const openPalette = () => window.dispatchEvent(new Event("hub:open-palette"));
