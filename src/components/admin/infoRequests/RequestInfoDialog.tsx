import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  TextField,
} from '@mui/material';
import { Plus, Search, Trash2 } from 'lucide-react';
import {
  infoRequestsApi,
  InfoRequestError,
  type CustomRequest,
  type CustomType,
  type FieldsResponse,
  type InfoRequest,
} from '@/services/infoRequestsApi';
import { BRAND } from '@/theme/brand';

/**
 * Ask the person who sent a submission to correct or complete some answers. Staff tick questions
 * of the form and/or add their own (label, type, required), and write a message. The server checks
 * everything again and emails the link (apps/backend/src/routes/infoRequests.cjs).
 */

export const MESSAGE_MIN = 10;
export const MESSAGE_MAX = 2000;

const TYPE_LABELS: Record<CustomType, string> = {
  text: 'Short answer',
  longtext: 'Long answer',
  date: 'Date',
  number: 'Number',
  file: 'File upload',
};

export interface RequestInfoDialogProps {
  open: boolean;
  onClose: () => void;
  collection: string;
  id: string;
  /** Called with the saved request and whether the email went. */
  onSent: (result: { request: InfoRequest; requests: InfoRequest[]; emailSent: boolean }) => void;
}

type Row = CustomRequest & { rowId: number };

const RequestInfoDialog: React.FC<RequestInfoDialogProps> = ({ open, onClose, collection, id, onSent }) => {
  const [data, setData] = useState<FieldsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [nextRow, setNextRow] = useState(1);

  useEffect(() => {
    if (!open) return;
    setPicked(new Set());
    setRows([]);
    setMessage('');
    setSearch('');
    setError(null);
    setLoadError(null);
    setData(null);
    let live = true;
    infoRequestsApi.fields(collection, id)
      .then((d) => { if (live) setData(d); })
      .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : 'The questions could not be loaded.'); });
    return () => { live = false; };
  }, [open, collection, id]);

  const groups = useMemo(() => {
    const term = search.trim().toLowerCase();
    const out: { section: string; fields: FieldsResponse['fields'] }[] = [];
    for (const field of data?.fields ?? []) {
      if (term && !field.label.toLowerCase().includes(term) && !field.section.toLowerCase().includes(term)) continue;
      const section = field.section || 'Questions';
      const group = out.find((g) => g.section === section);
      if (group) group.fields.push(field);
      else out.push({ section, fields: [field] });
    }
    return out;
  }, [data, search]);

  const count = picked.size + rows.length;
  const toggle = (key: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
  const addRow = () => {
    setRows((prev) => [...prev, { rowId: nextRow, label: '', type: 'text', required: true }]);
    setNextRow((n) => n + 1);
  };
  const updateRow = (rowId: number, patch: Partial<CustomRequest>) => setRows((prev) => prev.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));

  const check = (): string | null => {
    if (count === 0) return 'Tick at least one question, or add one of your own.';
    if (count > 20) return 'Ask for at most 20 things at once.';
    const blank = rows.find((r) => r.label.trim().length < 2);
    if (blank) return 'Give each question of your own a name of at least 2 characters.';
    if (message.trim().length < MESSAGE_MIN) return `Write a message to the customer of at least ${MESSAGE_MIN} characters.`;
    return null;
  };

  const send = async () => {
    const problem = check();
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSending(true);
    try {
      const fieldOrder = (data?.fields ?? []).map((f) => f.key).filter((k) => picked.has(k));
      const result = await infoRequestsApi.create(collection, id, {
        fields: fieldOrder,
        custom: rows.map(({ label, type, required }) => ({ label: label.trim(), type, required })),
        message: message.trim(),
      });
      onSent(result);
      onClose();
    } catch (e) {
      setError(e instanceof InfoRequestError || e instanceof Error ? e.message : 'The request was not sent. Try again.');
    } finally {
      setSending(false);
    }
  };

  const noRecipient = data !== null && !data.recipientEmail;

  return (
    <Dialog open={open} onClose={sending ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="request-info-title">
      <DialogTitle id="request-info-title" sx={{ pb: 0.5 }}>Request information</DialogTitle>
      <DialogContent dividers sx={{ borderColor: BRAND.border }}>
        {loadError && <Alert severity="error">{loadError}</Alert>}
        {!data && !loadError && <p className="py-6 text-sm text-muted-foreground">Loading the questions of this form…</p>}
        {data && (
          <div className="space-y-6" data-testid="request-info-form">
            <p className="text-sm text-muted-foreground">
              {data.recipientEmail
                ? <>We will email <strong className="text-foreground">{data.recipientEmail}</strong> a link to answer. It works once and expires in {data.expiryDays} days. Their current answers are filled in for them.</>
                : null}
            </p>
            {noRecipient && <Alert severity="warning">This submission has no email address, so there is nobody to send the request to.</Alert>}

            <section aria-labelledby="ri-form-questions">
              <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
                <h3 id="ri-form-questions" className="text-[15px] font-semibold text-foreground">Questions from the form</h3>
                <span className="text-[13px] text-muted-foreground">{picked.size} ticked</span>
              </div>
              {data.fields.length === 0 ? (
                <p className="text-sm text-muted-foreground">This form has no questions that can be asked again here. Add your own below.</p>
              ) : (
                <>
                  <label className="relative mb-2 block">
                    <span className="sr-only">Find a question</span>
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
                    <input
                      type="search"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Find a question"
                      className="min-h-[40px] w-full rounded-lg border border-input bg-white pl-9 pr-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                  </label>
                  <div className="max-h-[260px] overflow-y-auto rounded-xl border border-border">
                    {groups.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">No question matches “{search}”.</p>}
                    {groups.map((group) => (
                      <fieldset key={group.section} className="border-b border-border px-4 py-2 last:border-b-0">
                        <legend className="sr-only">{group.section}</legend>
                        <p aria-hidden className="pb-1 pt-1 text-[12px] font-semibold uppercase tracking-wide text-subtle">{group.section}</p>
                        {group.fields.map((field) => (
                          <label key={field.key} className="flex min-h-[40px] cursor-pointer items-center gap-3 rounded-md px-1 hover:bg-background">
                            <input
                              type="checkbox"
                              checked={picked.has(field.key)}
                              onChange={() => toggle(field.key)}
                              className="h-4 w-4 accent-primary"
                            />
                            <span className="min-w-0 flex-1 text-sm text-foreground">{field.label}</span>
                            {field.type === 'file' || field.type === 'files' ? <span className="text-[12px] text-muted-foreground">Upload</span> : null}
                            {!field.answered && <span className="text-[12px] text-subtle">Not answered</span>}
                          </label>
                        ))}
                      </fieldset>
                    ))}
                  </div>
                </>
              )}
            </section>

            <section aria-labelledby="ri-own-questions">
              <h3 id="ri-own-questions" className="mb-1 text-[15px] font-semibold text-foreground">Questions of your own</h3>
              <p className="mb-2 text-[13px] text-muted-foreground">For something the form does not ask, such as a recent utility bill.</p>
              <div className="space-y-2">
                {rows.map((row, index) => (
                  <div key={row.rowId} className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-2 sm:flex-nowrap">
                    <TextField
                      size="small"
                      label={`Question ${index + 1}`}
                      value={row.label}
                      onChange={(e) => updateRow(row.rowId, { label: e.target.value })}
                      inputProps={{ maxLength: 120 }}
                      sx={{ flex: '1 1 220px' }}
                    />
                    <TextField
                      select
                      size="small"
                      label="Answer type"
                      value={row.type}
                      onChange={(e) => updateRow(row.rowId, { type: e.target.value as CustomType })}
                      sx={{ flex: '0 0 160px' }}
                    >
                      {(data.customTypes.length ? data.customTypes : (Object.keys(TYPE_LABELS) as CustomType[]).map((v) => ({ value: v, label: TYPE_LABELS[v] }))).map((t) => (
                        <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>
                      ))}
                    </TextField>
                    <FormControlLabel
                      sx={{ mr: 0, whiteSpace: 'nowrap' }}
                      control={<Checkbox size="small" checked={row.required} onChange={(e) => updateRow(row.rowId, { required: e.target.checked })} />}
                      label="Required"
                    />
                    <IconButton aria-label={`Remove question ${index + 1}`} size="small" onClick={() => setRows((prev) => prev.filter((r) => r.rowId !== row.rowId))}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                ))}
              </div>
              <Button size="small" startIcon={<Plus size={16} />} onClick={addRow} sx={{ mt: 1 }} disabled={count >= 20}>
                Add a question
              </Button>
            </section>

            <TextField
              fullWidth
              required
              multiline
              minRows={3}
              label="Message to the customer"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              inputProps={{ maxLength: MESSAGE_MAX, 'data-testid': 'request-message' }}
              helperText={`Shown in the email and on the page they answer on. ${message.trim().length} of ${MESSAGE_MAX} characters.`}
            />

            {error && <Alert severity="warning" role="alert">{error}</Alert>}
          </div>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2, gap: 1 }}>
        <span className="mr-auto text-[13px] text-muted-foreground" aria-live="polite">
          {count === 0 ? 'Nothing chosen yet' : `${count} ${count === 1 ? 'thing' : 'things'} will be asked for`}
        </span>
        <Button onClick={onClose} disabled={sending} variant="outlined">Cancel</Button>
        <Button onClick={send} variant="contained" disabled={sending || !data || noRecipient}>
          {sending ? 'Sending…' : 'Send request'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default RequestInfoDialog;
