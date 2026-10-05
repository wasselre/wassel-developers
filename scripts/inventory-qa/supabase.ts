import type { SupabaseClient } from "@supabase/supabase-js";
export const CLIENT_TAB_ID = "inventory-local-qa";
export const CLIENT_BUILD_ID = "inventory-local-qa";
export const isSupabaseConfigured = () => true;
const request = async (path: string, data?: unknown) =>
  (
    await fetch("/.inventory-qa/" + path, {
      method: data ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: data ? JSON.stringify(data) : undefined,
    })
  ).json();
class Query {
  table: string;
  filters: Record<string, unknown> = {};
  row?: unknown;
  one = false;
  constructor(table: string) {
    this.table = table;
  }
  select() {
    return this;
  }
  eq(k: string, v: unknown) {
    this.filters[k] = v;
    return this;
  }
  in() {
    return this;
  }
  order() {
    return this;
  }
  limit() {
    return this;
  }
  is() {
    return this;
  }
  or() {
    return this;
  }
  not() {
    return this;
  }
  insert(row: unknown) {
    this.row = row;
    return this;
  }
  single() {
    this.one = true;
    return this;
  }
  maybeSingle() {
    this.one = true;
    return this;
  }
  async then(resolve: Function, reject: Function) {
    try {
      let data: any = [];
      if (this.table === "files") {
        const result = await request("files", this.row);
        if (result.error) throw new Error(result.error.message);
        data = this.row
          ? result.data
          : result.data.filter((r: any) =>
              Object.entries(this.filters).every(([k, v]) => r[k] === v),
            );
      }
      resolve({
        data: this.one
          ? Array.isArray(data)
            ? (data[0] ?? null)
            : data
          : data,
        error: null,
      });
    } catch (e) {
      reject(e);
    }
  }
}
const fixture = {
  rpc: (name: string, args?: unknown) => request("rpc", { name, args }),
  from: (table: string) => new Query(table),
  auth: {
    getSession: async () => ({
      data: {
        session: {
          user: { id: "00000000-0000-4000-8000-000000000002" },
          access_token: "synthetic-local-only",
        },
      },
      error: null,
    }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  },
  storage: {
    from: () => ({
      upload: async (path: string, file: File) => {
        await fetch("/.inventory-qa/blob?path=" + encodeURIComponent(path), {
          method: "PUT",
          body: file,
        });
        return { data: { path }, error: null };
      },
      list: async () => ({ data: [], error: null }),
      createSignedUrl: async (path: string) => ({
        data: {
          signedUrl:
            location.origin +
            "/.inventory-qa/blob?path=" +
            encodeURIComponent(path),
        },
        error: null,
      }),
      remove: async () => ({ data: [], error: null }),
    }),
  },
};
export const supabase = fixture as unknown as SupabaseClient;
