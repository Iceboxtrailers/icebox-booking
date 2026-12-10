"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/Input";

const MIN_CHARS = 3;
const DEBOUNCE_MS = 300;

// A text field that suggests addresses as the client types (Google Places, through our own server). It is still a
// plain text field: if the suggestions do not load, the client types the whole address and carries on.
export function AddressInput({
  value,
  onChange,
  placeholder,
  required,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  const listId = useId();
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // Only what the client types asks for suggestions: choosing one, or the saved value on arrival, must not.
  const typed = useRef(false);
  // One token per typing session, renewed after a choice, so Google bills the session once.
  const session = useRef<string>("");

  useEffect(() => {
    if (!typed.current) return;
    const query = value.trim();
    if (query.length < MIN_CHARS) {
      // Applied after the effect ran: nothing to ask for, so nothing to show.
      void Promise.resolve().then(() => {
        setSuggestions([]);
        setOpen(false);
      });
      return;
    }
    if (!session.current) session.current = crypto.randomUUID();
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/address/suggest?q=${encodeURIComponent(query)}&s=${session.current}`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : { suggestions: [] }))
        .then((body: { suggestions?: string[] }) => {
          const list = Array.isArray(body.suggestions) ? body.suggestions : [];
          setSuggestions(list);
          setActive(-1);
          setOpen(list.length > 0);
        })
        .catch(() => {
          // Offline or aborted by the next keystroke: the field keeps working as a plain one.
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value]);

  function choose(address: string) {
    typed.current = false;
    session.current = "";
    onChange(address);
    setSuggestions([]);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (!open || suggestions.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => (i + 1) % suggestions.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      choose(suggestions[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <Input
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        autoCorrect="off"
        value={value}
        onChange={(e) => {
          typed.current = true;
          onChange(e.target.value);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => suggestions.length > 0 && setOpen(true)}
        onBlur={() => setOpen(false)}
        placeholder={placeholder}
        required={required}
      />
      <span role="status" className="sr-only">
        {open ? `${suggestions.length} suggestion${suggestions.length > 1 ? "s" : ""} d'adresse` : ""}
      </span>
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Suggestions d'adresse"
          className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-lg border border-border bg-white shadow-lg"
        >
          {suggestions.map((address, i) => (
            <li
              key={address}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: the field loses focus first, which would close the list before the click lands.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(address);
              }}
              className={`min-h-11 cursor-pointer px-3 py-2.5 text-[14px] ${i === active ? "bg-tint" : "hover:bg-hover"}`}
            >
              {address}
            </li>
          ))}
          <li role="presentation" className="border-t border-border-light px-3 py-1 text-[10px] text-muted">
            Suggestions : Google
          </li>
        </ul>
      )}
    </div>
  );
}
