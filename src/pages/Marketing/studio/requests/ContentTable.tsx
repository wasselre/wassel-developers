import { Link } from "react-router-dom";
import { approved, openTask, overdue, stepsFor, type Content } from "@/lib/marketingOS/app";
import { useStudio, ProjectChip, Status, dateText } from "../../StudioWorkspace";

export function ContentTable({ items }: { items: Content[] }) {
  const s = useStudio();
  return (
    <div className="app-table-wrap">
      <table className="app-table">
        <thead>
          <tr>
            {[
              s.text("المحتوى", "Content"),
              s.text("المشروع", "Project"),
              s.text("الغرض", "Purpose"),
              s.text("المرحلة", "Stage"),
              s.text("المسؤول", "Owner"),
              s.text("الموعد", "Due"),
            ].map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((c) => {
            const t = openTask(c, s.data.tasks);
            const step = stepsFor(c, s.data.versions).find(
              (x) => x.key === t?.step_key,
            );
            const ready = approved(c, s.data.tasks);
            return (
              <tr key={c.id}>
                <td className="app-title-cell">
                  <Link to={s.href(`/m/content/${c.id}`)}>{c.title}</Link>
                  <span className="app-muted">
                    {c.ref}
                    {c.row_id
                      ? ` · ${s.text("مجموعة منشورات", "Grouped posts")}`
                      : ""}
                  </span>
                  {t?.blocked && (
                    <div>
                      <Status tone="danger">
                        {t.blocked_reason || s.text("متوقف", "Blocked")}
                      </Status>
                    </div>
                  )}
                </td>
                <td>
                  <ProjectChip id={c.project_id} />
                </td>
                <td>
                  <Status tone={c.purpose === "paid" ? "harvest" : "purple"}>
                    {c.purpose === "both"
                      ? s.text("مدفوع + عضوي", "Paid + organic")
                      : c.purpose === "paid"
                        ? s.text("مدفوع", "Paid")
                        : s.text("عضوي", "Organic")}
                  </Status>
                </td>
                <td>
                  <Status
                    tone={ready ? "success" : t?.blocked ? "danger" : "purple"}
                  >
                    {ready
                      ? s.text("معتمد", "Approved")
                      : step
                        ? s.ar
                          ? step.label_ar
                          : step.label_en
                        : (t?.step_key ?? s.text("بلا مهمة", "No open task"))}
                  </Status>
                </td>
                <td>{s.personName(t?.assignee_user_id ?? null)}</td>
                <td>
                  <span
                    style={{
                      color: overdue(c, s.data.tasks) ? "#b96e60" : undefined,
                    }}
                  >
                    {dateText(t?.due_at ?? c.due_at, s.ar)}
                  </span>
                  {overdue(c, s.data.tasks) && (
                    <div>
                      <Status tone="attention">
                        {s.text("متأخر", "Overdue")}
                      </Status>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
