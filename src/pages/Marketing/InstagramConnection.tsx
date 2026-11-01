import { useStudio, Status } from './StudioWorkspace';
export function InstagramConnection() {
  const s=useStudio();
  return <section className="app-card" aria-label="Instagram connection">
    <div className="app-card-top"><strong>Instagram{s.instagram.handle&&` · @${s.instagram.handle}`}</strong><Status tone={s.instagram.ready?'success':'attention'}>{s.instagram.ready?s.text('جاهز للنشر التلقائي','Automatic publishing ready'):s.text('النشر غير مفعّل','Publishing not activated')}</Status></div>
    <p className="app-sidebar-note">{s.instagram.ready?s.text('جدول المحتوى المعتمد، وسينشر تلقائياً في الموعد حتى لو أغلقت التطبيق.','Schedule approved creative to publish automatically at the selected time, even while the app is closed.'):s.text('الحساب المختار هو الخيول العربية. يتطلب النشر تفعيل خدمة التنفيذ في إصدار التطبيق.','Alkhoyool is the selected account. Publishing requires the execution service to be activated on this deployment.')}</p>
    <button className="app-btn" disabled={s.busy} onClick={()=>void s.reload()}>{s.text('تحديث حالة الربط','Refresh connection')}</button>
  </section>;
}
