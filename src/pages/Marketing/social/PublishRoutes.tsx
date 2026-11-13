import type { PublishRouteView } from "@/lib/marketingOS/instagram";
import { routeBadge, routeReasonText, routeText } from "@/lib/marketingOS/publishRoutes";
import { Status } from "../StudioWorkspace";
import { platformName } from "./SocialPage";
import "./publishRoutes.css";

/**
 * Where each platform's posts go (B1): the platform's own connection, a partner service until the
 * platform approves it, or nowhere yet, with the reason. The chosen platform is marked.
 */
export function PublishRoutes({ routes, chosen, ar }: { routes: PublishRouteView[]; chosen?: string; ar: boolean }) {
  return (
    <ul className="publish-routes" aria-label={ar ? "النشر لكل منصة" : "Publishing for each platform"}>
      {routes.map((r) => (
        <li className="publish-routes__row" key={r.platform} aria-current={r.platform === chosen ? "true" : undefined}>
          <span>
            <span className="publish-routes__name">{platformName(r.platform, ar)}</span>
            {r.handle && <span className="publish-routes__handle" dir="ltr"> · @{r.handle}</span>}
            {r.platform === chosen && <span className="publish-routes__chosen"> · {ar ? "المختارة" : "Chosen"}</span>}
            <span className="publish-routes__detail">{r.route ? routeText(r.platform, r.route, ar) : routeReasonText(r.platform, r.reason, ar)}</span>
          </span>
          <Status tone={r.route ? "success" : "attention"}>{routeBadge(r.route, ar)}</Status>
        </li>
      ))}
    </ul>
  );
}
