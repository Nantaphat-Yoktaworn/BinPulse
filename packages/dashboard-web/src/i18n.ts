export type Lang = 'en' | 'th';

export function tr(lang: Lang, en: string, th: string): string {
  return lang === 'th' ? th : en;
}

export function formatEtaRelative(isoStr: string | null | undefined, lang: Lang): string {
  if (!isoStr) return lang === 'th' ? 'อีก >7 วัน' : '> 7 days';
  const diffMs = new Date(isoStr).getTime() - Date.now();
  if (diffMs <= 60000) return lang === 'th' ? 'เต็มแล้วตอนนี้' : 'Full now';
  const hrs = diffMs / 3600000;
  if (hrs < 1) {
    const mins = Math.max(1, Math.round(diffMs / 60000));
    return lang === 'th' ? `อีก ~${mins} นาที` : `in ~${mins}m`;
  }
  if (hrs < 36) {
    return lang === 'th' ? `อีก ~${hrs.toFixed(1)} ชม.` : `in ~${hrs.toFixed(1)}h`;
  }
  const days = (hrs / 24).toFixed(1);
  return lang === 'th' ? `อีก ~${days} วัน` : `in ~${days}d`;
}
