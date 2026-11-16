import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { loadLinkedInComments, type LinkedInComment, type LinkedInCommentsView } from "@/lib/marketingOS/instagram";
import { ErrorNotice, dateText, useStudio } from "../StudioWorkspace";

const latinNumber = new Intl.NumberFormat("en-US");

function authorLabel(comment: LinkedInComment, ownPageName: string | null, text: (a: string, e: string) => string) {
  if (comment.from === "member") return text("عضو على لينكدإن", "LinkedIn member");
  if (comment.from === "own_page") return ownPageName || text("صفحتك", "Your Page");
  return text("صفحة على لينكدإن", "A LinkedIn Page");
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
  const [view, setView] = useState<LinkedInCommentsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const headingId = `${panelId}-heading`;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void load(publicationId).then(next => {
      if (active) setView(next);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : s.text("تعذر تحميل التعليقات. أعد المحاولة.", "Could not load the comments. Try again."));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt, load, publicationId, s.text]);

  return (
    <section id={panelId} className="app-card" role="region" aria-labelledby={headingId} style={{ minWidth: 0, maxWidth: "100%", overflowWrap: "anywhere" }}>
      <div className="app-card-top" style={{ flexWrap: "wrap" }}>
        <h3 id={headingId}>{s.text("تعليقات لينكدإن", "LinkedIn comments")}</h3>
        {view?.external_url && (
          <a className="app-btn" href={view.external_url} target="_blank" rel="noopener noreferrer" style={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%" }}>
            {s.text("فتح المنشور على لينكدإن", "Open the post on LinkedIn")} <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>
      {loading && <div className="app-loading" role="status">{s.text("جارٍ تحميل التعليقات…", "Loading comments…")}</div>}
      {!loading && error && (
        <>
          <ErrorNotice error={error} />
          <button type="button" className="app-btn" onClick={() => setAttempt(value => value + 1)}>{s.text("أعد المحاولة", "Try again")}</button>
        </>
      )}
      {!loading && !error && view && !view.comments.length && (
        <div className="app-notice" role="status">{s.text("لا تعليقات على هذا المنشور بعد.", "No comments on this post yet.")}</div>
      )}
      {!loading && !error && view && view.comments.length > 0 && (
        <>
          {view.total !== null && view.total > view.comments.length && (
            <p className="app-notice" role="status">
              {s.text(`يعرض أحدث ${latinNumber.format(view.comments.length)} تعليقاً من أصل ${latinNumber.format(view.total)}.`, `Showing the newest ${latinNumber.format(view.comments.length)} of ${latinNumber.format(view.total)} comments.`)}
            </p>
          )}
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 12 }}>
            {view.comments.map(comment => (
              <li key={comment.id} style={{ minWidth: 0 }}>
                <article aria-label={authorLabel(comment, view.ownPageName, s.text)}>
                  <div className="app-card-top" style={{ flexWrap: "wrap" }}>
                    <strong>{authorLabel(comment, view.ownPageName, s.text)}</strong>
                    <time dateTime={comment.createdAt ?? undefined}>{dateText(comment.createdAt, s.ar, true)}</time>
                  </div>
                  <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{comment.text}</p>
                  {comment.hasImage && <p className="app-muted">{s.text("يحتوي على صورة، افتحه على لينكدإن", "Has an image; open it on LinkedIn")}</p>}
                  {comment.replies > 0 && <p className="app-muted">{s.text(`ردود: ${latinNumber.format(comment.replies)}`, `Replies: ${latinNumber.format(comment.replies)}`)}</p>}
                </article>
              </li>
            ))}
          </ul>
          <p className="app-muted">
            {s.text("يُعرض نص التعليق ووقته ونوع كاتبه فقط (عضو أو صفحة). لا يُعرض اسم العضو أو صورته، ولا تُحفظ التعليقات.", "Only the comment's text, its time and the kind of author (a member or a Page) are shown. Member names and photos are not shown, and comments are not stored.")}
          </p>
        </>
      )}
    </section>
  );
}
