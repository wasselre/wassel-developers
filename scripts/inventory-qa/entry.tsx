import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import "../../src/index.css";
import i18n from "../../src/lib/i18n";
import { useAppStore } from "../../src/stores/appStore";
import InventoryHome from "../../src/pages/ProjectsInventory/InventoryHome";
import { resolveProjectView } from "../../src/lib/projects/projectView";
import { resolveUnitView } from "../../src/lib/projects/unitView";
import { buildUnitPdf } from "../../src/lib/projects/unitsPdf";
import { buildInventoryTablePdf } from "../../src/lib/inventory/inventoryPdf";
const fixture = await (await fetch("/.inventory-qa/bootstrap")).json();
await i18n.changeLanguage("en");
const records = Object.groupBy(fixture.records, (r: any) => r.model_id);
useAppStore.setState({
  models: fixture.models,
  records,
  users: fixture.users,
  roles: [],
  profiles: [
    {
      id: "ed8349bc-e083-46cb-9bcb-34727fb7fb78",
      label_ar: "QA",
      label_en: "QA",
      model_permissions: [],
      is_admin: true,
      is_system: true,
    },
  ],
  currentUserId: fixture.ids.user,
  language: "en",
  previewProfileId: null,
});
function App() {
  const lang = useAppStore((s) => s.language);
  const [result, setResult] = React.useState("");
  const capture = async (kind: "unit" | "inventory" | "multipage") => {
    try {
      const s = useAppStore.getState();
      const units = s.records[fixture.ids.units] ?? [];
      const project = resolveProjectView(
        s,
        s.records[fixture.ids.projects]![0],
        { isAr: lang === "ar" },
      );
      const views = units.map((u) => resolveUnitView(s, u));
      const pdfUnits =
        kind === "multipage"
          ? Array.from({ length: 24 }, (_, i) => ({
              ...views[i % views.length],
              unitNumber: String(101 + i),
            }))
          : views;
      const pdfProject =
        kind === "multipage"
          ? {
              ...project,
              name:
                lang === "ar"
                  ? "مشروع الخيول السكني التجريبي للتحقق من التفاف أسماء المشاريع الطويلة"
                  : "Synthetic Alkhoyool residential project with a deliberately long wrapping name",
            }
          : project;
      const blob =
        kind === "unit"
          ? await buildUnitPdf({ project, unit: views[0], isAr: lang === "ar" })
          : await buildInventoryTablePdf(
              pdfUnits,
              new Map([[project.id, pdfProject]]),
              lang === "ar",
            );
      const name = `qa-${kind}-${lang}.pdf`;
      await fetch("/.inventory-qa/capture?name=" + name, {
        method: "PUT",
        body: blob,
      });
      setResult("Captured " + name);
    } catch (e) {
      setResult(String(e));
    }
  };
  return (
    <>
      <aside className="bg-amber-100 px-6 py-2 text-xs flex flex-wrap gap-3 justify-between">
        LOCAL QA · Synthetic records · No remote connections
        <button onClick={() => void capture("unit")}>Capture unit PDF</button>
        <button onClick={() => void capture("inventory")}>
          Capture inventory PDF
        </button>
        <button onClick={() => void capture("multipage")}>
          Capture multipage PDF
        </button>
        <span role="status">{result}</span>
        <button
          onClick={() => {
            const next = lang === "en" ? "ar" : "en";
            useAppStore.setState({ language: next });
            void i18n.changeLanguage(next);
          }}
        >
          {lang === "en" ? "العربية" : "English"}
        </button>
      </aside>
      <MemoryRouter initialEntries={["/projects-inventory/overview"]}>
        <Routes>
          <Route
            path="/projects-inventory/:section"
            element={<InventoryHome />}
          />
          <Route path="*" element={<p>Fixture route only</p>} />
        </Routes>
      </MemoryRouter>
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
