export function getScoreColor(score100: number): string {
  if (score100 >= 85) return 'var(--success)';
  if (score100 >= 68) return 'var(--primary)';
  if (score100 >= 50) return 'var(--warning)';
  return 'var(--coral)';
}
