/** How long since the last backup before reminding, and how long a dismissed reminder stays quiet. */
export const REMINDER_SNOOZE_MS = 3 * 86_400_000;

/**
 * Whether to show the backup reminder: only when there is something to lose,
 * the interval has passed since the last backup (or since the first book),
 * and the reminder hasn't been shown in the last few days.
 */
export function backupDue(
  b: { readonly reminderEnabled: boolean; readonly intervalDays: number; readonly lastBackupAt: number | null; readonly lastReminderAt: number | null },
  firstBookAt: number | null,
  now: number,
): boolean {
  if (!b.reminderEnabled || firstBookAt === null) return false;
  const since = b.lastBackupAt ?? firstBookAt;
  if (now - since < b.intervalDays * 86_400_000) return false;
  return b.lastReminderAt === null || now - b.lastReminderAt >= REMINDER_SNOOZE_MS;
}
