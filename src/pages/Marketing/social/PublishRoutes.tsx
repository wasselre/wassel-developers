import type { PublishRouteView } from "@/lib/marketingOS/instagram";
import { routeReasonText, routeText } from "@/lib/marketingOS/publishRoutes";
import { Status } from "../StudioWorkspace";
import { platformName } from "./SocialPage";

/**
 * Where each platform's posts go (B1): the platform's own connection, the bridge (bundle.social), or
 * nowhere yet, with the reason. One row per platform, the chosen one marked.
 */
export function PublishRoutes({ routes, chosen, ar }: { routes: PublishRouteView[]; chosen?: string; ar: boolean }) {
  return (
    <ul className="app-stack" aria-label={ar ? "طريق النشر لكل منصة" : "How each platform is posted to"}>
      {routes.map((r) => (
        <li className="app-card-footer" key={r.platform} aria-current={r.platform === chosen ? "true" : undefined}>
          <span>
            <strong>{platformName(r.platform, ar)}</strong>
            {r.handle && <span className="app-muted" dir="ltr"> · {r.handle}</span>}
            <br />
            <span className="app-muted">{r.route ? routeText(r.route, ar) : routeReasonText(r.platform, r.reason, ar)}</span>
          </span>
          <Status tone={r.route ? "success" : "attention"}>
            {r.route === "in_house" ? (ar ? "مباشر" : "Own connection") : r.route === "bundle" ? (ar ? "مؤقت" : "Bridge") : (ar ? "غير متاح" : "Unavailable")}
          </Status>
        </li>
      ))}
    </ul>
  );
}
