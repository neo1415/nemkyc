import React from 'react';
import {
  Toolbar,
  ColumnsPanelTrigger,
  FilterPanelTrigger,
  QuickFilter,
  QuickFilterControl,
  QuickFilterClear,
  useGridApiContext,
  useGridSelector,
  gridDensitySelector,
  gridRowSelectionIdsSelector,
  type GridDensity,
  type GridValidRowModel,
} from '@mui/x-data-grid';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Check, Columns3, Download, Filter, Rows3, Search, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { hasAnyRole } from '../../utils/roleNormalization';
import { useToast } from '../../hooks/use-toast';
import { cn } from '../../lib/utils';

/**
 * The one toolbar every staff table has, in the same place and order: search on the left, then
 * Columns, Filters, Density and Export CSV. When rows are ticked, a bar under it shows how many,
 * and the bulk actions the signed-in role may take. Rendered by StaffDataGrid.
 */

export interface BulkActionResult {
  id: string;
  ok: boolean;
  error?: string;
  emailSent?: boolean | null;
}

export interface BulkChoice {
  value: string;
  label: string;
}

export interface StaffBulkAction<R extends GridValidRowModel = GridValidRowModel> {
  key: string;
  /** Button text, e.g. "Delete" or "Change status". */
  label: string;
  tone?: 'danger' | 'default';
  /** Roles that may take the action, the same roles as the single action. Hidden for anyone else. */
  roles: readonly string[];
  /** A choice to make in the confirmation, e.g. the new status. */
  choices?: readonly BulkChoice[];
  choiceLabel?: string;
  /** Whether a written reason is needed for this choice (a rejection). Returns an error or null. */
  checkReason?: (choice: string | undefined, reason: string) => string | null;
  needsReason?: (choice: string | undefined) => boolean;
  /** "Delete 3 submissions?" */
  confirmTitle: (count: number, choice?: string) => string;
  confirmBody?: (count: number, choice?: string) => React.ReactNode;
  /** "Delete 3 submissions" */
  confirmLabel: (count: number, choice?: string) => string;
  /** "3 submissions deleted" */
  doneMessage: (done: number, choice?: string) => string;
  run(rows: R[], options: { choice?: string; reason?: string }): Promise<BulkActionResult[]>;
  /** Called with the ids that were changed, so the page can update its rows. */
  onDone?(okIds: string[], choice?: string): void;
}

export interface StaffGridOptions {
  onExport?: () => void;
  exportDisabled?: boolean;
  bulkActions?: readonly StaffBulkAction<GridValidRowModel>[];
  searchPlaceholder?: string;
  /** Word for one row, e.g. "submission". */
  noun?: string;
  /**
   * Search done by the server (tables paged on the server, like the events log). Without it the
   * box searches the rows already loaded.
   */
  search?: { value: string; onChange: (value: string) => void };
}

export const StaffGridContext = React.createContext<StaffGridOptions>({});
/** The page's own filter controls (StaffTablePage `filters`), drawn in the toolbar after search. */
export const StaffTableFiltersContext = React.createContext<React.ReactNode>(null);

/** The page's word for one row ("submission", "batch"), so the grid can use it without repeating it. */
export const StaffTableNounContext = React.createContext<string | undefined>(undefined);

export const DENSITY_STORAGE_KEY = 'nem.staffTable.density';
const DENSITIES: { value: GridDensity; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'standard', label: 'Standard' },
  { value: 'comfortable', label: 'Comfortable' },
];

export const toolbarButtonClass =
  'inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#d9cfcb] bg-white px-3 text-sm font-medium text-[#1f1a1a] hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50';

const dangerButtonClass =
  'inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#b42318] bg-[#b42318] px-3 text-sm font-semibold text-white hover:bg-[#912018] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b42318]/40 disabled:cursor-not-allowed disabled:opacity-50';

const primaryButtonClass =
  'inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-primary bg-primary px-4 text-sm font-semibold text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50';

/** "batch" -> "batches", "entry" -> "entries", "claim" -> "claims". */
export function pluralOf(noun: string): string {
  if (/(s|x|ch|sh)$/.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
}

const plural = (count: number, noun: string) => `${count.toLocaleString('en-NG')} ${count === 1 ? noun : pluralOf(noun)}`;

function DensityMenu() {
  const apiRef = useGridApiContext();
  const density = useGridSelector(apiRef, gridDensitySelector);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const choose = (value: GridDensity) => {
    apiRef.current.setDensity(value);
    try {
      window.localStorage.setItem(DENSITY_STORAGE_KEY, value);
    } catch {
      /* the choice is only kept for this visit */
    }
    setAnchor(null);
  };
  return (
    <>
      <button
        type="button"
        className={toolbarButtonClass}
        aria-haspopup="menu"
        aria-expanded={anchor ? 'true' : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        <Rows3 className="h-4 w-4" aria-hidden />
        Density
      </button>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        {DENSITIES.map((option) => (
          <MenuItem key={option.value} selected={density === option.value} onClick={() => choose(option.value)} sx={{ minWidth: 180, gap: 1 }}>
            <span className="inline-flex w-4 justify-center">{density === option.value && <Check className="h-4 w-4" aria-hidden />}</span>
            {option.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

interface PendingAction {
  action: StaffBulkAction;
  rows: GridValidRowModel[];
}

type Outcome = { done: number; failures: BulkActionResult[] } | null;

function BulkDialog({ pending, noun, onClose, onFinished }: { pending: PendingAction; noun: string; onClose: () => void; onFinished: (okIds: string[]) => void }) {
  const { action, rows } = pending;
  const count = rows.length;
  const { toast } = useToast();
  const [choice, setChoice] = React.useState<string | undefined>(action.choices?.[0]?.value);
  const [reason, setReason] = React.useState('');
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [running, setRunning] = React.useState(false);
  const [outcome, setOutcome] = React.useState<Outcome>(null);
  const showReason = action.needsReason?.(choice) ?? false;

  const confirm = async () => {
    if (showReason && action.checkReason) {
      const error = action.checkReason(choice, reason);
      if (error) {
        setReasonError(error);
        return;
      }
    }
    setRunning(true);
    let results: BulkActionResult[];
    try {
      results = await action.run(rows, { choice, reason: showReason ? reason.trim() : undefined });
    } catch (error) {
      results = rows.map((row) => ({ id: String(row.id), ok: false, error: (error as Error)?.message || 'Not saved. Try again.' }));
    }
    setRunning(false);
    const okIds = results.filter((r) => r.ok).map((r) => r.id);
    const failures = results.filter((r) => !r.ok);
    if (okIds.length > 0) {
      action.onDone?.(okIds, choice);
      onFinished(okIds);
    }
    if (failures.length === 0) {
      toast({ title: action.doneMessage(okIds.length, choice) });
      onClose();
      return;
    }
    setOutcome({ done: okIds.length, failures });
  };

  const close = () => {
    if (!running) onClose();
  };
  const labelFor = (id: string) => {
    const row = rows.find((r) => String(r.id) === id);
    return String(row?.ticketId || row?.ticket || id);
  };

  return (
    <Dialog open onClose={close} maxWidth="xs" fullWidth aria-labelledby="bulk-dialog-title">
      {outcome ? (
        <>
          <DialogTitle id="bulk-dialog-title">
            {outcome.done} of {count} done
          </DialogTitle>
          <DialogContent>
            <p className="text-[15px] text-[#3d3534]">
              {plural(outcome.failures.length, noun)} {outcome.failures.length === 1 ? 'was' : 'were'} not changed:
            </p>
            <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto text-sm" aria-label="Not changed">
              {outcome.failures.map((failure) => (
                <li key={failure.id} className="rounded-lg border border-[#ece3df] px-3 py-2">
                  <span className="font-medium text-[#1f1a1a]">{labelFor(failure.id)}</span>
                  <span className="block text-[#b42318]">{failure.error || 'Not saved. Try again.'}</span>
                </li>
              ))}
            </ul>
          </DialogContent>
          <DialogActions>
            <button type="button" className={toolbarButtonClass} onClick={onClose}>
              Close
            </button>
          </DialogActions>
        </>
      ) : (
        <>
          <DialogTitle id="bulk-dialog-title">{action.confirmTitle(count, choice)}</DialogTitle>
          <DialogContent>
            {action.choices && (
              <fieldset className="mb-4">
                <legend className="mb-2 text-sm font-medium text-[#1f1a1a]">{action.choiceLabel ?? 'Choose'}</legend>
                <div className="flex flex-col gap-2">
                  {action.choices.map((option) => (
                    <label key={option.value} className="flex min-h-[40px] cursor-pointer items-center gap-3 rounded-lg border border-[#ece3df] px-3 text-[15px] has-[:checked]:border-primary">
                      <input
                        type="radio"
                        name="bulk-choice"
                        value={option.value}
                        checked={choice === option.value}
                        onChange={() => {
                          setChoice(option.value);
                          setReasonError(null);
                        }}
                        className="h-4 w-4 accent-[#9e3234]"
                      />
                      {option.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {action.confirmBody && <div className="text-[15px] text-[#3d3534]">{action.confirmBody(count, choice)}</div>}
            {showReason && (
              <div className="mt-4">
                <label htmlFor="bulk-reason" className="mb-1 block text-sm font-medium text-[#1f1a1a]">
                  Reason (sent to each customer)
                </label>
                <textarea
                  id="bulk-reason"
                  rows={3}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setReasonError(null);
                  }}
                  aria-invalid={reasonError ? 'true' : undefined}
                  aria-describedby={reasonError ? 'bulk-reason-error' : undefined}
                  className="w-full rounded-xl border border-[#d9cfcb] px-3 py-2 text-[15px] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
                />
                {reasonError && (
                  <p id="bulk-reason-error" className="mt-1 text-sm text-[#b42318]">
                    {reasonError}
                  </p>
                )}
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <button type="button" className={toolbarButtonClass} onClick={close} disabled={running}>
              Cancel
            </button>
            <button type="button" className={action.tone === 'danger' ? dangerButtonClass : primaryButtonClass} onClick={() => void confirm()} disabled={running}>
              {running ? 'Working…' : action.confirmLabel(count, choice)}
            </button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}

function BulkBar() {
  const apiRef = useGridApiContext();
  const selected = useGridSelector(apiRef, gridRowSelectionIdsSelector);
  const { bulkActions = [], noun = 'record' } = React.useContext(StaffGridContext);
  const { user } = useAuth();
  const [pending, setPending] = React.useState<PendingAction | null>(null);
  const count = selected.size;
  const allowed = bulkActions.filter((action) => hasAnyRole(user?.role, [...action.roles]));

  const clear = () => apiRef.current.setRowSelectionModel({ type: 'include', ids: new Set() });
  const rows = () => [...selected.values()];
  const exportSelected = () => apiRef.current.exportDataAsCsv({ getRowsToExport: () => [...selected.keys()], fileName: `${pluralOf(noun)}-selected` });

  if (count === 0 && !pending) return null;

  return (
    <div
      role="region"
      aria-label="Selected rows"
      className="flex w-full flex-wrap items-center gap-2 rounded-xl border border-[#ead5d5] bg-[#fbf1f1] px-3 py-2"
    >
      <span className="mr-auto text-sm font-semibold text-[#1f1a1a]" aria-live="polite">
        {plural(count, noun)} selected
      </span>
      <button type="button" className={toolbarButtonClass} onClick={clear}>
        <X className="h-4 w-4" aria-hidden />
        Clear
      </button>
      <button type="button" className={toolbarButtonClass} onClick={exportSelected}>
        <Download className="h-4 w-4" aria-hidden />
        Export selected
      </button>
      {allowed.map((action) => (
        <button
          key={action.key}
          type="button"
          className={action.tone === 'danger' ? dangerButtonClass : toolbarButtonClass}
          onClick={() => setPending({ action, rows: rows() })}
        >
          {action.label}
        </button>
      ))}
      {pending && (
        <BulkDialog
          pending={pending}
          noun={noun}
          onClose={() => setPending(null)}
          onFinished={(okIds) => {
            const left = new Set([...selected.keys()].filter((id) => !okIds.includes(String(id))));
            apiRef.current.setRowSelectionModel({ type: 'include', ids: left });
          }}
        />
      )}
    </div>
  );
}

/** The toolbar slot for StaffDataGrid. */
export function StaffGridToolbar() {
  const apiRef = useGridApiContext();
  const { onExport, exportDisabled, search, searchPlaceholder = 'Search this table' } = React.useContext(StaffGridContext);
  const filters = React.useContext(StaffTableFiltersContext);
  const exportCsv = onExport ?? (() => apiRef.current.exportDataAsCsv());

  return (
    <Toolbar className="staff-grid-toolbar" render={<div />}>
      <div className="flex w-full flex-col gap-3 border-b border-[#ece3df] p-3">
        <div className="flex w-full flex-wrap items-center gap-2">
          {search ? (
            <div className="relative min-w-0 flex-1 basis-[220px] sm:max-w-[360px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7d7a]" aria-hidden />
              <input
                type="search"
                value={search.value}
                onChange={(event) => search.onChange(event.target.value)}
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                className="h-10 w-full rounded-xl border border-[#d9cfcb] bg-white pl-9 pr-3 text-[15px] text-[#1f1a1a] placeholder:text-[#8a7d7a] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
          ) : (
            <QuickFilter debounceMs={300} className="min-w-0 flex-1 basis-[220px] sm:max-w-[360px]" expanded render={<div />}>
              <div className="relative w-full">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a7d7a]" aria-hidden />
                <QuickFilterControl
                  render={({ ref, ...controlProps }, state) => (
                    <input
                      {...(controlProps as React.InputHTMLAttributes<HTMLInputElement>)}
                      ref={ref as React.Ref<HTMLInputElement>}
                      type="search"
                      aria-label={searchPlaceholder}
                      placeholder={searchPlaceholder}
                      className={cn(
                        'h-10 w-full rounded-xl border border-[#d9cfcb] bg-white pl-9 text-[15px] text-[#1f1a1a] placeholder:text-[#8a7d7a] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30',
                        state.value ? 'pr-9' : 'pr-3',
                      )}
                    />
                  )}
                />
                <QuickFilterClear
                  render={(props, state) =>
                    state.value ? (
                      <button
                        {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)}
                        type="button"
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-[#5b5150] hover:bg-[#f6efec]"
                      >
                        <X className="h-4 w-4" aria-hidden />
                      </button>
                    ) : (
                      <span />
                    )
                  }
                />
              </div>
            </QuickFilter>
          )}
          {filters && <div className="flex flex-wrap items-center gap-2">{filters}</div>}
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            <ColumnsPanelTrigger
              render={(props) => (
                <button {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" className={toolbarButtonClass}>
                  <Columns3 className="h-4 w-4" aria-hidden />
                  Columns
                </button>
              )}
            />
            <FilterPanelTrigger
              render={(props, state) => (
                <button {...(props as React.ButtonHTMLAttributes<HTMLButtonElement>)} type="button" className={toolbarButtonClass}>
                  <Filter className="h-4 w-4" aria-hidden />
                  Filters
                  {state.filterCount > 0 && (
                    <span className="rounded-full bg-primary px-1.5 text-xs font-semibold text-white">{state.filterCount}</span>
                  )}
                </button>
              )}
            />
            <DensityMenu />
            <button type="button" className={toolbarButtonClass} onClick={exportCsv} disabled={exportDisabled}>
              <Download className="h-4 w-4" aria-hidden />
              Export CSV
            </button>
          </div>
        </div>
        <BulkBar />
      </div>
    </Toolbar>
  );
}

export default StaffGridToolbar;
