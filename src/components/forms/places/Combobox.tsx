import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ComboOption = {
  /** Unique within the list. */
  key: string;
  /** What choosing it stores. */
  value: string;
  label: string;
  /** Shown after the label in grey, e.g. "Ondo, Nigeria". */
  hint?: string;
  /** An emoji flag. */
  flag?: string;
};

type Props = {
  id?: string;
  value: string;
  /** Every keystroke: free typing always works, so the answer is whatever is in the box. */
  onChange: (text: string) => void;
  /** The suggestions for the text now in the box (the caller filters them). */
  options: ComboOption[];
  /** A suggestion was chosen. Its value has already been passed to onChange. */
  onSelect?: (option: ComboOption) => void;
  /** The box lost focus, with the text it holds (a chance to tidy "nigeria" into "Nigeria"). */
  onCommit?: (text: string) => void;
  /** Called the first time the box gets focus or is typed in (e.g. to load a list). */
  onFirstUse?: () => void;
  /** A flag shown inside the box, for the current answer. */
  leadingFlag?: string;
  placeholder?: string;
  invalid?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  name?: string;
  'aria-describedby'?: string;
  'aria-required'?: boolean;
  /** Shown in the list when nothing matches. Empty hides the list instead. */
  emptyText?: string;
  className?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
  /** Small print under the suggestions (e.g. where the list comes from). */
  footer?: React.ReactNode;
};

/**
 * A text box with a list of suggestions under it (ARIA 1.2 combobox). Type to narrow the list,
 * arrow keys to move, Enter to choose, Escape to close. Nothing has to come from the list: what is
 * typed is kept. Options are at least 44px tall so they are easy to tap.
 */
export function Combobox({
  id, value, onChange, options, onSelect, onCommit, onFirstUse, leadingFlag, placeholder, invalid, disabled,
  autoComplete = 'off', name, emptyText = '', className, inputRef, onBlur, footer, ...aria
}: Props) {
  const autoId = useId().replace(/:/g, '');
  const inputId = id ?? `combo-${autoId}`;
  const listId = `${inputId}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const used = useRef(false);
  const listRef = useRef<HTMLUListElement>(null);

  const firstUse = () => {
    if (used.current) return;
    used.current = true;
    onFirstUse?.();
  };

  useEffect(() => { setActive(-1); }, [options]);

  useEffect(() => {
    if (!open || active < 0) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const choose = (option: ComboOption) => {
    onChange(option.value);
    onSelect?.(option);
    setOpen(false);
    setActive(-1);
  };

  const showList = open && !disabled && (options.length > 0 || !!emptyText);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      firstUse();
      if (!open) { setOpen(true); return; }
      setActive(i => Math.min(options.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(i => Math.max(0, i - 1));
    } else if (event.key === 'Enter') {
      if (open && active >= 0 && options[active]) {
        event.preventDefault();
        choose(options[active]);
      }
    } else if (event.key === 'Escape') {
      if (open) { event.preventDefault(); setOpen(false); }
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div className={cn('relative', className)}>
      {leadingFlag && (
        <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-lg leading-none">
          {leadingFlag}
        </span>
      )}
      <input
        ref={inputRef}
        id={inputId}
        name={name}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={aria['aria-describedby']}
        aria-required={aria['aria-required'] || undefined}
        autoComplete={autoComplete}
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        onFocus={() => { firstUse(); }}
        onClick={() => { firstUse(); setOpen(true); }}
        onChange={event => { firstUse(); onChange(event.target.value); setOpen(true); }}
        onKeyDown={onKeyDown}
        onBlur={event => {
          setOpen(false);
          onCommit?.(event.target.value);
          onBlur?.(event);
        }}
        className={cn(
          'flex h-11 w-full rounded-lg border bg-white py-2 pr-10 text-base text-foreground outline-none md:text-sm',
          'placeholder:text-muted-foreground focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-50',
          leadingFlag ? 'pl-10' : 'pl-3',
          invalid ? 'border-destructive focus-visible:ring-destructive/25' : 'border-input focus-visible:border-primary focus-visible:ring-primary/25',
        )}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={showList ? 'Close the list' : 'Open the list'}
        disabled={disabled}
        onMouseDown={event => event.preventDefault()}
        onClick={() => {
          firstUse();
          setOpen(o => !o);
          document.getElementById(inputId)?.focus();
        }}
        className="absolute right-0 top-0 flex h-11 w-10 items-center justify-center text-muted-foreground"
      >
        <ChevronDown className={cn('h-4 w-4 transition-transform motion-reduce:transition-none', showList && 'rotate-180')} aria-hidden />
      </button>
      {showList && (
        <div className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-border bg-white shadow-lg">
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="max-h-72 overflow-y-auto overscroll-contain py-1"
        >
          {options.length === 0 && (
            <li className="px-3 py-3 text-sm text-muted-foreground" role="presentation">{emptyText}</li>
          )}
          {options.map((option, index) => (
            <li
              key={option.key}
              id={`${listId}-${index}`}
              data-index={index}
              role="option"
              aria-selected={index === active}
              onMouseDown={event => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option)}
              className={cn(
                'flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 text-[15px] text-foreground',
                index === active ? 'bg-accent' : 'hover:bg-background',
              )}
            >
              {option.flag !== undefined && <span aria-hidden className="w-6 flex-none text-lg leading-none">{option.flag}</span>}
              <span className="min-w-0 flex-1 truncate">
                {option.label}
                {option.hint && <span className="ml-2 text-sm text-muted-foreground">{option.hint}</span>}
              </span>
            </li>
          ))}
        </ul>
        {footer && (
          // Pressing here keeps focus in the box, so the list stays open long enough for a link to work.
          <div className="border-t border-border px-3 py-1.5 text-xs text-muted-foreground" onMouseDown={event => event.preventDefault()}>
            {footer}
          </div>
        )}
        </div>
      )}
    </div>
  );
}
