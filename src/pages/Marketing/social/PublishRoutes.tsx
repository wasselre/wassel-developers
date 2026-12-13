import type { ReactNode } from "react";
import { PlatformMark } from "@/components/ui/standard/PlatformMark";
import type { PublishRouteView } from "@/lib/marketingOS/instagram";
import { routeBadge, routeReasonText, routeText } from "@/lib/marketingOS/publishRoutes";
import { Status } from "../StudioWorkspace";
import { accountName } from "./accountName";
import { platformName } from "./SocialPage";
import "./publishRoutes.css";

/**
 * Where each platform's posts go (B1): the platform's own connection, a partner service until the
 * platform approves it, or nowhere yet, with the reason. The chosen platform is marked. `action` is
 * what the person can do about a row's reason: words go on with the reason, a link stands beside it.
 */
export function PublishRoutes({ routes, chosen, ar, action }: { routes: PublishRouteView[]; chosen?: string; ar: boolean; action?: (route: PublishRouteView) => ReactNode }) {
  return (
    <ul className="publish-routes publish-routes--cards" aria-label={ar ? "النشر لكل منصة" : "Publishing for each platform"}>
      {routes.map((r) => {
        const can = action?.(r), who = accountName(r.platform, r.handle);
        return (
        <li className="publish-routes__row" key={r.platform} aria-current={r.platform === chosen ? "true" : undefined}>
          <PlatformMark platform={r.platform} size={32} />
          <span className="publish-routes__name">{platformName(r.platform, ar)}</span>
          <Status tone={r.route ? "success" : "attention"}>{routeBadge(r.route, ar)}</Status>
          {(who || r.platform === chosen) && <span className="publish-routes__who">
            {who && <bdi className="publish-routes__handle" dir="ltr">{who}</bdi>}
            {r.platform === chosen && <span className="publish-routes__chosen">{who ? " · " : ""}{ar ? "المختارة" : "Chosen"}</span>}
          </span>}
          <span className="publish-routes__detail">{r.route ? routeText(r.platform, r.route, ar) : routeReasonText(r.platform, r.reason, ar)}{typeof can === "string" && <> {can}</>}</span>
          {can && typeof can !== "string" && <span className="publish-routes__action">{can}</span>}
        </li>
        );
      })}
    </ul>
  );
}
