// Imported first by the Documents preview, before the Supabase client is created. The realtime client gets a
// socket that never connects and sends nothing: no connection leaves the page, yet the editor's collaboration
// path (shared document, editor rebuilt around it) still runs, as it does while realtime is unreachable.
class InertSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly readyState = 0;
  binaryType = 'blob';
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  constructor(readonly url: string) {}
  send() { /* never sent */ }
  close() { /* never opened */ }
  addEventListener() { /* no events ever fire */ }
  removeEventListener() { /* nothing to remove */ }
}
window.WebSocket = InertSocket as unknown as typeof WebSocket;
export {};
