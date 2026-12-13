/**
 * What a person can do with one design now. Each step has one main button: draw it, approve it, send it. Everything else
 * stays listed, with the reason it can't be used yet; only a missing permission takes an action away (P1.5).
 * The server applies the same rules again (api/_lib/studio/designActions.ts).
 */
import type { DesignStep } from "@/lib/studioDesigner/client";

export type DesignAction = "draw" | "redraw" | "approve" | "reopen" | "archive" | "send";
export type DesignReason = "off" | "not_drawn" | "drawing" | "approved" | "not_approved" | "nothing_to_reopen";

export interface DesignPlan {
  /** The screen's one main button; null when this person has nothing to press now. */
  main: "draw" | "approve" | "send" | null;
  /** The actions this person holds; null when the action can be used now, else why not. */
  actions: Partial<Record<DesignAction, DesignReason | null>>;
}

export function designPlan({ step, drawn, sent, off, canMake, canApprove }: {
  step: DesignStep;
  /** Some sizes have been drawn, now or before. */
  drawn: boolean;
  /** It already went to a content item. */
  sent: boolean;
  /** The designer is switched off for this company. */
  off: boolean;
  canMake: boolean;
  canApprove: boolean;
}): DesignPlan {
  const drawable = step === "brief" || step === "review";
  const why: DesignReason | null = off ? "off" : null;
  const blocked: DesignReason | null = step === "drawing" ? "drawing" : step === "approved" ? "approved" : null;
  const reviewable = step === "review" && drawn;
  return {
    main: reviewable ? (canApprove ? "approve" : null) : drawable ? (canMake ? "draw" : null) : step === "approved" && canMake && !sent ? "send" : null,
    actions: {
      ...(canMake ? {
        draw: blocked ?? why,
        redraw: blocked ?? (drawn ? why : "not_drawn"),
        archive: step === "drawing" ? "drawing" as const : null,
        send: step === "approved" ? null : "not_approved" as const,
      } : {}),
      ...(canApprove ? {
        approve: blocked ?? (reviewable ? null : "not_drawn"),
        reopen: step === "approved" ? null : "nothing_to_reopen" as const,
      } : {}),
    },
  };
}

/** Why «Create the design» is greyed: what has not been chosen yet. */
export const missingForDesign = (cardId: string, profileId: string): "both" | "words" | "profile" | null =>
  (!cardId && !profileId ? "both" : !cardId ? "words" : !profileId ? "profile" : null);
