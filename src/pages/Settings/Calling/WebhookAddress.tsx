import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import Button from '@/components/ui/Button';

export default function WebhookAddress({ value, isAr, id = 'calling-webhook' }: { value: string; isAr: boolean; id?: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); setError(''); }
    catch { setError(isAr ? 'تعذر النسخ التلقائي. حدّد العنوان وانسخه من الحقل.' : 'Automatic copy failed. Select and copy the address from the field.'); }
  };
  return <div>
    <label htmlFor={id} className="block text-base font-bold text-charcoal mb-2">{isAr ? 'عنوان Webhook لهذا الربط' : 'Webhook address for this connection'}</label>
    <div className="flex flex-col sm:flex-row gap-2">
      <input id={id} readOnly dir="ltr" value={value} onFocus={event => event.target.select()} className="form-input min-h-11 text-sm flex-1" />
      <Button variant="secondary" className="min-h-11" disabled={!value} onClick={() => void copy()}>{copied ? <Check size={20} aria-hidden="true" /> : <Copy size={20} aria-hidden="true" />}{copied ? (isAr ? 'تم النسخ' : 'Copied') : (isAr ? 'نسخ العنوان' : 'Copy address')}</Button>
    </div>
    {error && <p role="alert" className="text-sm mt-2" style={{ color: '#8E2F22' }}>{error}</p>}
  </div>;
}
