import React, { useState } from 'react';
import { AttachmentLinks, AttachmentPicker } from './Attachments';
import {
  CUSTOMER_STATUS_LABELS, STATUS_LABELS, STATUS_TONES, TONE_CLASSES, statusChangeText, whenText,
  type TicketMessage, type TicketStatus,
} from '@/utils/supportTickets';

/** The status as a small coloured label. Staff and customers use different words for some. */
export const StatusPill: React.FC<{ status: TicketStatus; viewer?: 'customer' | 'staff' }> = ({ status, viewer = 'staff' }) => (
  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[STATUS_TONES[status] ?? 'neutral']}`}>
    {(viewer === 'customer' ? CUSTOMER_STATUS_LABELS : STATUS_LABELS)[status] ?? status}
  </span>
);

/**
 * A ticket's messages, oldest first: the report, then replies, with status changes as quiet
 * lines in between. `viewer` decides whose messages read "You".
 */
export const TicketConversation: React.FC<{ messages: TicketMessage[]; viewer: 'customer' | 'staff' }> = ({ messages, viewer }) => (
  <ol className="flex flex-col gap-3" data-testid="ticket-conversation">
    {messages.map((message, i) => {
      if (message.kind === 'status') {
        return (
          <li key={i} className="text-sm text-muted-foreground">
            {statusChangeText(message.status)}
            {viewer === 'staff' && message.author ? ` by ${message.author}` : ''} · {whenText(message.at)}
          </li>
        );
      }
      const mine = message.kind === viewer;
      const fromStaff = message.kind === 'staff';
      return (
        <li key={i} className={`rounded-xl border p-4 ${fromStaff ? 'border-accent-line bg-accent' : 'border-border bg-white'}`}>
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">{mine && viewer === 'customer' ? 'You' : message.author}</span> · {whenText(message.at)}
          </p>
          {message.text && <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">{message.text}</p>}
          <AttachmentLinks attachments={message.attachments} />
        </li>
      );
    })}
  </ol>
);

// The customer site uses the theme's primary red; the staff screens use NEM red too.
const SEND_BUTTON = {
  customer: 'bg-primary hover:bg-primary/90',
  staff: 'bg-primary hover:bg-primary-dark',
};

interface ReplyBoxProps {
  viewer: 'customer' | 'staff';
  label: string;
  hint?: string;
  buttonLabel: string;
  /** Rejects with an Error whose message is shown under the box. */
  onSend: (text: string, files: File[]) => Promise<void>;
}

export const ReplyBox: React.FC<ReplyBoxProps> = ({ viewer, label, hint, buttonLabel, onSend }) => {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim() && files.length === 0) { setError('Write a message first.'); return; }
    setSending(true);
    setError('');
    try {
      await onSend(text.trim(), files);
      setText('');
      setFiles([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message was not sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <label htmlFor="ticket-reply" className="font-semibold">{label}</label>
        {hint && <p id="ticket-reply-hint" className="text-sm text-muted-foreground">{hint}</p>}
        <textarea
          id="ticket-reply" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)}
          aria-describedby={[hint ? 'ticket-reply-hint' : '', error ? 'ticket-reply-error' : ''].filter(Boolean).join(' ') || undefined}
          aria-invalid={Boolean(error)}
          className="w-full rounded-xl border border-input bg-white p-3 text-base focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        />
        {error && <p id="ticket-reply-error" role="alert" className="text-sm text-destructive-strong">{error}</p>}
      </div>
      <AttachmentPicker files={files} onChange={setFiles} label="Attach files" disabled={sending} />
      <div>
        <button
          type="submit" disabled={sending}
          className={`inline-flex min-h-[44px] items-center justify-center rounded-xl px-5 font-semibold text-white disabled:opacity-60 ${SEND_BUTTON[viewer]}`}
        >
          {sending ? 'Sending…' : buttonLabel}
        </button>
      </div>
    </form>
  );
};
