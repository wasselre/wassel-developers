import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/standard/Button";
import { FailureBanner } from "@/components/ui/standard/FailureBanner";
import { LoadingShapes } from "@/components/ui/standard/States";
import { useCanAccessPage } from "@/hooks/usePermission";
import { loadLinkedInComments, startLinkedInCommentImport, type LinkedInComment, type LinkedInCommentsView } from "@/lib/marketingOS/instagram";
import { ErrorNotice, dateText, useStudio } from "../StudioWorkspace";

const latinNumber = new Intl.NumberFormat("en-US");
const CONNECTIONS_HOLDER: [string, string] = ["يربطها من يملك صلاحية إدارة الحسابات المتصلة.", "Someone with permission to manage Connections links it."];
const GENERIC_ERROR: [string, string] = ["تعذر تحميل التعليقات. تحقق من الاتصال ثم أعد المحاولة.", "Could not load the comments. Check your connection and try again."];
const ERROR_TEXT: Record<string, [string, string]> = {
  not_enabled: ["قراءة تعليقات لينكدإن غير مفعّلة لهذه الشركة. تواصل مع فريق الدعم لتفعيلها.", "LinkedIn comment reading is not enabled for this company. Contact the support team to enable it."],
  not_allowed: ["ليست لديك صلاحية قراءة تعليقات المنشورات. اطلبها من مسؤول مساحة التسويق.", "You do not have permission to read post comments. Ask a Marketing workspace administrator to grant it."],
  not_linkedin: ["هذا ليس منشور لينكدإن منشوراً عبر التطبيق. اختر منشور لينكدإن من صفحة النتائج.", "This is not a LinkedIn post published by the app. Choose a LinkedIn post on the Results page."],
  not_published: ["يمكن قراءة التعليقات بعد اكتمال نشر المنشور على لينكدإن. افتحها بعد اكتمال النشر.", "Comments can be read after the post finishes publishing on LinkedIn. Open them after publishing finishes."],
  no_post_reference: ["لا يتوفر مرجع صالح لهذا المنشور على لينكدإن.", "A readable LinkedIn reference is unavailable for this post."],
  not_in_house: ["لا يمكن قراءة تعليقات هذا المنشور هنا لأنه لم يُرسل عبر مسار لينكدإن المباشر.", "This post was not sent through the direct LinkedIn connection, so its comments cannot be read here."],
  reconnect: ["أعد ربط صفحة لينكدإن بصلاحية قراءة التعليقات، ثم افتح التعليقات مجدداً.", "Reconnect the LinkedIn Page with permission to read comments, then open the comments again."],
  unclear: ["تعذر تحميل التعليقات من لينكدإن. أعد المحاولة.", "Could not load comments from LinkedIn. Try again."],
  bad_request: ["تعذر تحديد المنشور. أغلق التعليقات وافتحها من صفحة النتائج مجدداً.", "The post could not be identified. Close the comments and open them again from Results."],
};

export function arabicCommentNoun(count: number): string {
  if (count > 100) {
    const remainder = count % 100;
    if (remainder >= 3 && remainder <= 10) return "تعليقات";
    return remainder >= 11 ? "تعليقاً" : "تعليق";
  }
  if (count === 2) return "تعليقين";
  if (count === 0 || count === 1 || count === 100) return "تعليق";
  return count >= 3 && count <= 10 ? "تعليقات" : "تعليقاً";
}

function authorLabel(comment: LinkedInComment, ownPageName: string | null, text: (a: string, e: string) => string) {
  if (comment.from === "member") return text("عضو على لينكدإن", "LinkedIn member");
  if (comment.from === "own_page") return ownPageName || text("صفحتك", "Your Page");
  if (comment.from === "other") return text("كاتب آخر", "Another author");
  return text("صفحة على لينكدإن", "A LinkedIn Page");
}

function errorReason(error: unknown): string {
  if (error && typeof error === "object" && "reason" in error && typeof error.reason === "string" && error.reason) return error.reason;
  return "unknown";
}

export function LinkedInComments({
  publicationId,
  panelId,
  load = loadLinkedInComments,
}: {
  publicationId: string;
  panelId: string;
  load?: (publicationId: string) => Promise<LinkedInCommentsView>;
}) {
  const s = useStudio();
  const canOpenConnections = useCanAccessPage("marketing_connections");
  const [view, setView] = useState<LinkedInCommentsView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retryingRef = useRef(false);
  const headingId = `${panelId}-heading`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailure(null);
    void load(publicationId).then(next => {
      if (active) setView(next);
    }).catch((error: unknown) => {
      if (active) setFailure(errorReason(error));
    }).finally(() => {
      if (!active) return;
      setLoading(false);
      if (retryingRef.current) {
        retryingRef.current = false;
        headingRef.current?.focus();
      }
    });
    return () => { active = false; };
  }, [attempt, load, publicationId, s.text]);

  async function importComments() {
    if (loading) return;
    setLoading(true);
    setFailure(null);
    try { setView(await startLinkedInCommentImport(publicationId)); }
    catch (error) { setFailure(errorReason(error)); }
    finally { setLoading(false); }
  }

  const errorCopy = failure ? ERROR_TEXT[failure] : undefined;
  const localizedError = failure ? s.text(...(errorCopy ?? GENERIC_ERROR)) : null;
  const canRetry = failure === "unclear" || (failure !== null && !errorCopy);

  return (
    <section id={panelId} className="app-card linkedin-comments" role="region" aria-labelledby={headingId}>
      <div className="app-card-top linkedin-comments__top">
        <h3 id={headingId} className="linkedin-comments__title" ref={headingRef} tabIndex={-1}>{s.text("تعليقات لينكدإن", "LinkedIn comments")}</h3>
        {view?.external_url && (
          <a className="app-btn linkedin-comments__post-link" href={view.external_url} target="_blank" rel="noopener noreferrer">
            {s.text("فتح المنشور على لينكدإن", "Open the post on LinkedIn")} <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>
      <p className="linkedin-comments__privacy">{s.text("تقيّد قواعد لينكدإن بيانات ملفات الأعضاء، لذا يعرض وصل نص التعليق ووقته ونوع كاتبه فقط ولا يحفظ شيئاً. لمعرفة الكاتب أو للرد، افتح المنشور على لينكدإن.", "LinkedIn's rules for apps limit member profile data, so Wassel shows only each comment's text, time and author type, and saves nothing. To see who commented or to reply, open the post on LinkedIn.")}</p>
      {loading && <LoadingShapes variant="list" rows={2} label={s.text("جارٍ تحميل التعليقات…", "Loading comments…")} />}
      {!loading && localizedError && (
        <div className="linkedin-comments__failure">
          <ErrorNotice error={localizedError} />
          {failure === "reconnect" && (canOpenConnections
            ? <Link className="app-btn" to={s.href("/m/connections")}>{s.text("فتح الحسابات المتصلة", "Open Connections")}</Link>
            : <p className="linkedin-comments__detail">{CONNECTIONS_HOLDER[s.ar ? 0 : 1]}</p>)}
          {canRetry && <button type="button" className="app-btn" onClick={() => { retryingRef.current = true; setAttempt(value => value + 1); }}>{s.text("أعد المحاولة", "Try again")}</button>}
        </div>
      )}
      {!failure && view?.imports && (
        <div className="app-stack">
          {view.imports === "pending" && <p role="status">{s.text("جارٍ جلب التعليقات من لينكدإن.", "Fetching comments from LinkedIn.")}</p>}
          {view.imports === "failed" && <FailureBanner placement="in-place" attempt={attempt}
            message={s.text("لم يكتمل جلب التعليقات.", "The comment import did not finish.")} />}
          <Button tone="secondary" busy={loading} onClick={view.imports === "pending" ? () => setAttempt(value => value + 1) : importComments}>
            {view.imports === "pending" ? s.text("تحقق من الحالة", "Check status") : s.text("جلب التعليقات من لينكدإن", "Fetch comments from LinkedIn")}
          </Button>
        </div>
      )}
      {!loading && !failure && view && (!view.imports || view.imports === "ready") && !view.comments.length && (
        <div className="app-notice" role="status">{s.text("لا تعليقات على هذا المنشور بعد.", "No comments on this post yet.")}</div>
      )}
      {!loading && !failure && view && view.comments.length > 0 && (
        <>
          {view.total !== null && view.total > view.comments.length && (
            <p className="app-notice linkedin-comments__count" role="status">
              <span>{s.text("يعرض", "Showing")} <bdi>{latinNumber.format(view.comments.length)}</bdi> {s.text("من", "of")} <bdi>{latinNumber.format(view.total)}</bdi> {s.ar ? arabicCommentNoun(view.total) : "comments"}. {s.text("افتح المنشور على لينكدإن لرؤيتها كلها.", "Open the post on LinkedIn to see all of them.")}</span>
            </p>
          )}
          <ul className="linkedin-comments__list">
            {view.comments.map(comment => (
              <li key={comment.id} className="linkedin-comments__item">
                <article aria-label={authorLabel(comment, view.ownPageName, s.text)}>
                  <div className="linkedin-comments__meta">
                    <strong>{authorLabel(comment, view.ownPageName, s.text)}</strong>
                    <time dateTime={comment.createdAt ?? undefined}>{dateText(comment.createdAt, s.ar, true)}</time>
                  </div>
                  <p dir="auto" className="linkedin-comments__text">{comment.text}</p>
                  {comment.hasImage && <p className="app-muted linkedin-comments__detail">{s.text("يحتوي على صورة، افتحه على لينكدإن", "Has an image; open it on LinkedIn")}</p>}
                  {comment.replies > 0 && <p className="app-muted linkedin-comments__detail">{s.text(`ردود: ${latinNumber.format(comment.replies)}`, `Replies: ${latinNumber.format(comment.replies)}`)}</p>}
                </article>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
