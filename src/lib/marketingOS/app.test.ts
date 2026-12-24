import { describe, it, expect, vi } from "vitest";
import {
  openTask,
  approved,
  publicationState,
  filterContent,
  type Content,
  type Task,
  type Publication,
  type WorkspaceData,
  type Execution,
} from "./app";

// Transport is not exercised here; workflow/execution distinctions are the contract.
vi.mock("@/lib/supabase", () => ({ supabase: null }));
const content = {
  id: "c",
  title: "Villa launch",
  ref: "P1",
  row_id: "row",
  purpose: "both",
  project_id: "p",
  content_type_id: "post",
  data: { app_approval: { round: 1 } },
  created_at: "2026-01-01",
} as Content;
const task = {
  id: "t",
  subject_table: "mos_content_rows",
  subject_id: "row",
  step_key: "writing",
  status: "open",
  assignee_user_id: "u",
  due_at: "2020-01-01",
} as Task;
describe("marketing production and execution", () => {
  it("derives grouped members from their shared task and keeps an old approval in revision", () => {
    expect(openTask(content, [task])?.id).toBe("t");
    expect(approved(content, [task])).toBe(false);
    expect(approved(content, [])).toBe(true);
  });
  it("does not claim a held or missed publication is scheduled successfully", () => {
    const p = {
      status: "scheduled",
      scheduled_at: "2030-01-01",
    } as Publication;
    expect(publicationState(p, { status: "blocked" } as Execution)).toBe(
      "attention",
    );
    expect(publicationState({ ...p, scheduled_at: "2020-01-01" })).toBe(
      "attention",
    );
    expect(publicationState(p)).toBe("scheduled");
  });
  it("requires provider evidence when reconciling success", () => {
    const p = { status: "scheduled" } as Publication;
    expect(publicationState(p, { status: "succeeded" } as Execution)).not.toBe(
      "published",
    );
    expect(
      publicationState(p, {
        status: "succeeded",
        external_url: "https://example.org/post",
        published_at: "2026-01-01",
      } as Execution),
    ).toBe("published");
    expect(publicationState(p, { status: "submitted" } as Execution)).toBe(
      "publishing",
    );
  });
  it("says publishing, not needs attention, while the platform still processes the post", () => {
    const now = Date.parse("2026-12-25T00:10:00Z");
    const p = { status: "scheduled", scheduled_at: "2026-12-25T00:07:00Z", bundle_status: "PROCESSING_DOWNLOAD", bundle_error: "TikTok is still processing this video." } as Publication;
    expect(publicationState(p, { status: "submitted" } as Execution, now)).toBe("publishing");
    expect(publicationState({ ...p, hold_reason: "error" } as Publication, { status: "failed" } as Execution, now)).toBe("attention");
    expect(publicationState({ ...p, hold_reason: "uncertain" } as Publication, { status: "submitted" } as Execution, now)).toBe("attention");
    expect(publicationState(p, undefined, now)).toBe("attention");
  });
  it("says scheduled, not publishing, while a handed-over post waits for its time", () => {
    const now = Date.parse("2026-12-13T09:00:00Z");
    const sent = { status: "submitted" } as Execution;
    const post = (bundle_status: string | null, scheduled_at: string, rest = {}) =>
      ({ status: "scheduled", bundle_status, scheduled_at, ...rest }) as Publication;
    // SCHEDULED: the partner service holds it. WAITING: Wassel's own connection holds it until its time.
    for (const held of ["SCHEDULED", "WAITING"]) {
      expect(publicationState(post(held, "2026-12-13T10:00:00Z"), sent, now)).toBe("scheduled");
      expect(publicationState(post(held, "2026-12-13T08:59:00Z"), sent, now)).toBe("publishing");
      expect(publicationState(post(held, "2026-12-13T10:00:00Z", { hold_reason: "error" }), sent, now)).toBe("attention");
    }
    expect(publicationState(post("PROCESSING", "2026-12-13T10:00:00Z"), sent, now)).toBe("publishing");
    expect(publicationState(post(null, "2026-12-13T10:00:00Z"), sent, now)).toBe("publishing");
    // Between the hand-over and the server's first look the job is only queued, with no status yet: scheduled as well.
    expect(publicationState(post(null, "2026-12-13T10:00:00Z"), { status: "queued" } as Execution, now)).toBe("scheduled");
  });
  it("filters project, mine, overdue, role assignment and paid/organic purpose together", () => {
    const data = {
      content: [content, { ...content, id: "other", project_id: "other" }],
      tasks: [task],
    } as WorkspaceData;
    const filters = {
      project: "p",
      purpose: "both",
      type: "",
      stage: "writing",
      owner: "u",
      overdue: true,
      query: "villa",
    };
    expect(filterContent(data, filters, true, "u").map((c) => c.id)).toEqual([
      "c",
    ]);
    expect(filterContent(data, filters, true, "someone-else")).toEqual([]);
  });
});
