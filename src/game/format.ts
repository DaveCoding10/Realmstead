/** 83000 ms → "1:23" */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Bauzeit in Sekunden → "20 Sek." / "5 Min." / "1,5 Std." */
export function formatDuration(sec: number): string {
  if (sec < 60) return `${sec} Sek.`;
  if (sec < 3600) return `${Math.round(sec / 60)} Min.`;
  return `${String(Math.round((sec / 3600) * 10) / 10).replace('.', ',')} Std.`;
}
