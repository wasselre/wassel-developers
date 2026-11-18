// Imported first by the Documents preview, before the Supabase client is created, so the client's realtime
// channel cannot open a socket: the editor then continues single-user, as it does when realtime is down.
window.WebSocket = class {
  constructor() {
    throw new Error('The design preview opens no sockets.');
  }
} as unknown as typeof WebSocket;
export {};
