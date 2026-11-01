import { LayoutTemplate } from "lucide-react";
import { useStudio } from "../StudioWorkspace";
import { StudioNav } from "./common";

/** The designer's place in the Studio. It has not been built: nothing here works yet, and nothing pretends to. */
export function DesignerPlace() {
  const s = useStudio();
  return (
    <>
      <div className="app-section-head">
        <div>
          <h2>{s.text("المصمم", "The designer")}</h2>
          <p>{s.text("لم يُبنَ بعد.", "Not built yet.")}</p>
        </div>
      </div>
      <StudioNav />
      <div className="app-empty sec-place" role="status">
        <div className="app-empty-icon"><LayoutTemplate size={32} /></div>
        <h3>{s.text("مكان المصمم", "The designer's place")}</h3>
        <p>{s.text("سيأتي المصمم هنا عند بنائه. حتى ذلك الحين، تنتهي الكتابة بكلمات معتمدة تُرسل إلى المحتوى.", "The designer comes here when it is built. Until then, writing ends with approved words that go to production.")}</p>
      </div>
    </>
  );
}
