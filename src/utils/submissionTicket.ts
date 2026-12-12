/**
 * The reference number the server gives a submission (POST /api/submit-form answers with
 * `ticketId`, e.g. "MOT-12345678"), or null when the answer has none. Never throws: a missing
 * reference must not turn a sent form into a failure.
 */
export async function readTicketId(response: Pick<Response, 'json'> & { clone?: () => Pick<Response, 'json'> }): Promise<string | null> {
  try {
    const source = typeof response.clone === 'function' ? response.clone() : response;
    const data = await source.json();
    const ticketId = data && typeof data === 'object' ? (data as { ticketId?: unknown }).ticketId : null;
    return typeof ticketId === 'string' && ticketId.trim() ? ticketId.trim() : null;
  } catch {
    return null;
  }
}
