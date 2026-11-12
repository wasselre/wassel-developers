import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { scopeFor, useAccessStore } from "@/lib/access/useAccess";
import { useAppStore } from "@/stores/appStore";
import type { AppRecord } from "@/types";

export interface InventoryEvent {
  id: string;
  unit_id: string;
  transaction_id: string | null;
  action: string;
  before_status: string | null;
  after_status: string | null;
  actor_id: string;
  created_at: string;
  details: { notes?: string };
}
export interface InventoryDocument {
  id: string;
  unit_id: string;
  transaction_id: string;
  kind: "offer" | "reservation";
  language: "ar" | "en";
  snapshot: Record<string, unknown>;
  template_json: Record<string, unknown> | null;
  file_id: string | null;
  created_at: string;
}
interface InventoryState {
  ready: boolean;
  loading: boolean;
  /** A real failure (network, server): the inventory could not be reached. Never set for a refusal. */
  error: string | null;
  /** The server refused this person the inventory's figures (42501 / 403): view-only, not "cannot be reached". */
  refused: boolean;
  events: InventoryEvent[];
  documents: InventoryDocument[];
  discountLimit: number;
  serverTime: string | null;
}
export const useInventoryState = create<InventoryState>(() => ({
  ready: false,
  loading: false,
  error: null,
  refused: false,
  events: [],
  documents: [],
  discountLimit: 0,
  serverTime: null,
}));
/** Models the snapshot replaces wholesale in the store. */
const SNAPSHOT_MODELS = [
  "units",
  "all_projects",
  "our_projects",
  "offer_prices",
  "reservations",
];
let pending: Promise<void> | null = null;
type InventoryRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;
let previewRpc: InventoryRpc | null = null;
/** The design preview answers the inventory's two functions from sample data (no network); dev and tests only. */
export function installInventoryPreviewRpc(fn: InventoryRpc) {
  if (!import.meta.env.DEV && import.meta.env.MODE !== "test") throw new Error("Preview fixtures are development-only");
  previewRpc = fn;
}
interface RpcError { message: string; code?: string; status?: number }
async function inventoryRpc(name: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: RpcError | null }> {
  if (previewRpc) {
    try {
      return { data: await previewRpc(name, args), error: null };
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      return { data: null, error: { message: error instanceof Error ? error.message : String(error), code: typeof code === "string" ? code : undefined } };
    }
  }
  if (!supabase) throw new Error("Inventory backend is not configured.");
  const { data, error, status } = await supabase.rpc(name, args);
  return { data, error: error ? { message: error.message, code: error.code, status } : null };
}
/** The server's permission refusal (insufficient_privilege, HTTP 403): an expected answer, not an outage. */
export const isRefusal = (error: unknown): boolean => {
  const e = error as { code?: unknown; status?: unknown } | null;
  return e?.code === "42501" || e?.status === 403;
};
/**
 * Whether this person may run the hold-expiry step (`app_inventory_action('refresh')`). It mirrors the server's own
 * check (app_private.inventory_action: inventory projects.edit or sales reservations.manage, or a system owner) only
 * to leave out a call the server would refuse; the server still decides. While access is unknown it is tried, and a
 * refusal is passed over (RV-SI-2).
 */
function mayExpireHolds(): boolean {
  const { me } = useAccessStore.getState();
  if (!me) return true;
  return me.is_owner || scopeFor(me, "inventory", "projects.edit") !== "none" || scopeFor(me, "sales", "reservations.manage") !== "none";
}
export function refreshInventory(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    useInventoryState.setState({ loading: true });
    try {
      // Expiring holds is an inventory manager's step; a viewer only reads the snapshot (RV-SI-2).
      if (mayExpireHolds()) {
        const expired = await inventoryRpc("app_inventory_action", {
          p_action: "refresh",
        });
        if (expired.error && !isRefusal(expired.error)) throw expired.error;
      }
      // Clients and follow-ups are not in this snapshot: the store already
      // holds them from boot and realtime keeps them current.
      const { data, error } = await inventoryRpc(
        "app_inventory_snapshot_lean",
      );
      if (error) throw error;
      const snapshot = data as {
        records: AppRecord[];
        events: InventoryEvent[];
        documents: InventoryDocument[];
        discount_limit: number;
        server_time: string;
      };
      const grouped: Record<string, AppRecord[]> = {};
      for (const model of useAppStore
        .getState()
        .models.filter((m) => SNAPSHOT_MODELS.includes(m.name)))
        grouped[model.id] = [];
      for (const row of snapshot.records)
        grouped[row.model_id]?.push(row);
      useAppStore.setState((s) => ({ records: { ...s.records, ...grouped } }));
      useInventoryState.setState({
        ready: true,
        error: null,
        refused: false,
        events: snapshot.events,
        documents: snapshot.documents,
        discountLimit: Number(snapshot.discount_limit),
        serverTime: snapshot.server_time,
      });
    } catch (error) {
      if (isRefusal(error)) {
        useInventoryState.setState({ ready: false, error: null, refused: true });
        return;
      }
      useInventoryState.setState({
        ready: false,
        refused: false,
        error:
          error instanceof Error
            ? error.message
            : String((error as { message?: string }).message ?? error),
      });
    } finally {
      useInventoryState.setState({ loading: false });
    }
  })().finally(() => {
    pending = null;
  });
  return pending;
}
export async function inventoryAction(
  action: string,
  unitId?: string,
  transactionId?: string,
  payload: Record<string, unknown> = {},
): Promise<string | null> {
  const { data, error } = await inventoryRpc("app_inventory_action", {
    p_action: action,
    p_unit: unitId ?? null,
    p_transaction: transactionId ?? null,
    p_payload: payload,
  });
  if (error) throw new Error(error.message);
  await refreshInventory();
  return (data as { transaction_id?: string } | null)?.transaction_id ?? null;
}
