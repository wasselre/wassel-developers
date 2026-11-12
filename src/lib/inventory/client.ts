import { create } from "zustand";
import { supabase } from "@/lib/supabase";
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
  error: string | null;
  events: InventoryEvent[];
  documents: InventoryDocument[];
  discountLimit: number;
  serverTime: string | null;
}
export const useInventoryState = create<InventoryState>(() => ({
  ready: false,
  loading: false,
  error: null,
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
async function inventoryRpc(name: string, args: Record<string, unknown> = {}): Promise<{ data: unknown; error: { message: string } | null }> {
  if (previewRpc) {
    try {
      return { data: await previewRpc(name, args), error: null };
    } catch (error) {
      return { data: null, error: { message: error instanceof Error ? error.message : String(error) } };
    }
  }
  if (!supabase) throw new Error("Inventory backend is not configured.");
  const { data, error } = await supabase.rpc(name, args);
  return { data, error };
}
export function refreshInventory(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    useInventoryState.setState({ loading: true });
    try {
      const expired = await inventoryRpc("app_inventory_action", {
        p_action: "refresh",
      });
      if (expired.error) throw expired.error;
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
        events: snapshot.events,
        documents: snapshot.documents,
        discountLimit: Number(snapshot.discount_limit),
        serverTime: snapshot.server_time,
      });
    } catch (error) {
      useInventoryState.setState({
        ready: false,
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
