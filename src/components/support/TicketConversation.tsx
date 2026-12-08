import React, { useState } from 'react';
import {
  STATUS_LABELS, STATUS_TONES, TONE_CLASSES, statusChangeText, whenText,
  type TicketMessage, type TicketStatus,
} from '@/utils/supportTickets';

export const StatusPill: React.FC<{ status: TicketStatus }> = ({ status }) => (
  <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[STATUS_TONES[status]]}`}>
    {STATUS_LABELS[status]}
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
          <li key={i} className="text-sm text-[#5b5150]">
            {statusChangeText(message.status)}
            {viewer === 'staff' && message.author ? ` by ${message.author}` : ''} · {whenText(message.at)}
          </li>
        );
      }
      const mine = message.kind === viewer;
      const fromStaff = message.kind === 'staff';
      return (
        <li key={i} className={`rounded-xl border p-4 ${fromStaff ? 'border-[#e6cfd4] bg-[#fbf3f4]' : 'border-[#ece3df] bg-white'}`}>
          <p className="text-sm text-[#5b5150]">
            <span className="font-semibold text-[#1f1a1a]">{mine && viewer === 'customer' ? 'You' : message.author}</span> · {whenText(message.at)}
          </p>
          <p className="mt-1.5 whitespace-pre-wrap text-[15px] leading-relaxed [overflow-wrap:anywhere]">{message.text}</p>
        </li>
      );
    })}
  </ol>
);

// The customer site uses the theme's primary red; the staff screens use NEM burgundy.
const SEND_BUTTON = {
  customer: 'bg-primary hover:bg-primary/90',
  staff: 'bg-[#800020] hover:bg-[#600018]',
};

interface ReplyBoxProps {
  viewer: 'customer' | 'staff';
  label: string;
  hint?: string;
  buttonLabel: string;
  /** Rejects with an Error whose message is shown under the box. */
  onSend: (text: string) => Promise<void>;
}

export const ReplyBox: React.FC<ReplyBoxProps> = ({ viewer, label, hint, buttonLabel, onSend }) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!text.trim()) { setError('Write a message first.'); return; }
    setSending(true);
    setError('');
    try {
      await onSend(text.trim());
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your message was not sent. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
      <label htmlFor="ticket-reply" className="font-semibold">{label}</label>
      {hint && <p id="ticket-reply-hint" className="text-sm text-[#5b5150]">{hint}</p>}
      <textarea
        id="ticket-reply" rows={4} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)}
        aria-describedby={[hint ? 'ticket-reply-hint' : '', error ? 'ticket-reply-error' : ''].filter(Boolean).join(' ') || undefined}
        aria-invalid={Boolean(error)}
        className="w-full rounded-xl border border-[#d9cfcb] bg-white p-3 text-base focus:border-[#800020] focus:outline-none focus:ring-2 focus:ring-[#800020]/20"
      />
      {error && <p id="ticket-reply-error" role="alert" className="text-sm text-red-700">{error}</p>}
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
