/**
 * Renaming a tag on every task that has it, or taking it off them all. Tags stay on this computer and are never sent
 * to an AI.
 */
import { db, tx } from './db.js';
import { HttpError, cleanTags, storedTags } from './util.js';

/** `to`: the new name, or null to remove the tag. Returns how many tasks changed. */
export function renameTag(from, to) {
  if (typeof from !== 'string' || !from.trim() || from.length > 60) throw new HttpError(400, 'Choose a tag.');
  const key = from.trim().replace(/\s+/g, ' ').toLowerCase();
  const into = to == null ? null : cleanTags([to])[0];
  if (to != null && !into) throw new HttpError(400, 'Give the tag a name.');
  let changed = 0;
  tx(() => {
    const up = db.prepare('UPDATE tasks SET tags = ? WHERE id = ?');
    for (const t of db.prepare("SELECT id, tags FROM tasks WHERE tags IS NOT NULL AND tags != '[]'").all()) {
      const list = storedTags(t.tags);
      if (!list.some((x) => x.toLowerCase() === key)) continue;
      const next = [];
      for (const x of list) {
        const v = x.toLowerCase() === key ? into : x;
        if (v && !next.some((y) => y.toLowerCase() === v.toLowerCase())) next.push(v);
      }
      up.run(next.length ? JSON.stringify(next) : null, t.id);
      changed++;
    }
  });
  if (!changed) throw new HttpError(404, 'No task has that tag.');
  return { changed, tag: into };
}
