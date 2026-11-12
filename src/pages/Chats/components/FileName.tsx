/**
 * A file's name as people read it (B6.6, UI-C7): the name in its own direction and the extension kept at its end,
 * so «المخطط (تجريبي).pdf» never reads «pdf.(تجريبي) المخطط» in a right-to-left line.
 */
export default function FileName({ name, className = '' }: { name: string; className?: string }) {
  const match = /^(.*\S)(\.[A-Za-z0-9]{1,5})$/.exec(name.trim());
  // The name's own direction from its first letter (a dir="auto" parent cannot see into the isolated parts).
  const firstStrong = /[A-Za-z\u0590-\u08FF]/.exec(match?.[1] ?? name)?.[0] ?? '';
  const dir = /[\u0590-\u08FF]/.test(firstStrong) ? 'rtl' : 'ltr';
  return (
    <bdi dir={dir} className={`chats-filename ${className}`.trim()}>
      {match ? <><bdi dir="auto">{match[1]}</bdi><bdi dir="ltr">{match[2]}</bdi></> : name}
    </bdi>
  );
}

/** A file's kind in words, never its storage type (W5): «PDF», «صورة», «فيديو». */
export function fileKindWords(kind: string | null | undefined, mime: string | null | undefined, isAr: boolean): string {
  if (mime === 'application/pdf') return 'PDF';
  const words: Record<string, [string, string]> = {
    image: ['صورة', 'Image'], video: ['فيديو', 'Video'], audio: ['صوت', 'Audio'], document: ['مستند', 'Document'],
  };
  const fromMime = mime?.startsWith('image/') ? 'image' : mime?.startsWith('video/') ? 'video' : mime?.startsWith('audio/') ? 'audio' : null;
  const entry = words[kind || fromMime || 'document'] ?? words.document!;
  return isAr ? entry[0] : entry[1];
}
