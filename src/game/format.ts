/** 83000 ms → "1:23" */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Dauer in Sekunden → "20 Sek." / "1 Min. 30 Sek." / "5 Min." / "1,5 Std." */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s} Sek.`;
  if (s < 3600) {
    const m = Math.floor(s / 60);
    const rest = s % 60;
    return rest && m < 10 ? `${m} Min. ${rest} Sek.` : `${Math.round(s / 60)} Min.`;
  }
  return `${String(Math.round((s / 3600) * 10) / 10).replace('.', ',')} Std.`;
}
