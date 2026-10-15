// scripts/fix-fk-cascade.mjs
// Replace `onDelete: 'CASCADE'` -> `onDelete: 'NO ACTION'` cho cac FK
// lien quan toi bang `users` (Gay FK cycle trong MSSQL).
// Giu nguyen CASCADE cho cac bang khac (Quiz/QuizQuestion, ChatThread/ChatMessage, ...).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const entitiesDir = path.resolve(__dirname, '..', 'src', 'database', 'entities');

const files = fs.readdirSync(entitiesDir).filter((f) => f.endsWith('.ts'));

let changed = 0;
for (const file of files) {
  const fp = path.join(entitiesDir, file);
  let src = fs.readFileSync(fp, 'utf8');
  const orig = src;

  // Pattern 1: @ManyToOne('User', ..., { onDelete: 'CASCADE' ... })
  // Pattern 2: @OneToOne('User', ..., { onDelete: 'CASCADE' ... })
  //  - RefreshToken: giu CASCADE (user delete -> clean session)
  //  - ClientProfile, CounselorProfile, SupervisorProfile, AdminProfile, CounselorKey,
  //    NotificationPreference: doi NO ACTION de tranh cycle.
  //
  // Approach: thay the CASCADE -> NO ACTION cho toan bo entity, sau do
  // restore CASCADE cho cac FK hop le (RefreshToken, ChatThread->ChatMessage, etc.)
  // de giu ngua mat data khi xoa.

  // CASCADE -> NO ACTION (default)
  src = src.replace(/onDelete:\s*'CASCADE'/g, "onDelete: 'NO ACTION'");

  // Restore CASCADE cho cac FK da biet la an toan (single-path):
  const restoreCascade = [
    // RefreshToken.user
    /(@ManyToOne\('User'[^)]*?)\{\s*onDelete:\s*'NO ACTION'/g,
    // ChatThread.client/counselor (ChatThread la root, khong co FK nao khac cascade vao no)
    /(@ManyToOne\('User'[^)]*?)\{\s*onDelete:\s*'NO ACTION'\s*\}/g,
  ];
  // Note: chi restore RefreshToken vi no la FK duy nhat khong gay cycle.
  // Tat ca con lai giu NO ACTION.
  if (file === 'RefreshToken.ts') {
    src = src.replace(/onDelete:\s*'NO ACTION'/g, "onDelete: 'CASCADE'");
  }
  // ChatThread, ChatMessage, ChatSystemEvent: giu CASCADE (ChatThread ko co FK inbound CASCADE tu bang khac)
  if (file === 'ChatThread.ts' || file === 'ChatMessage.ts' || file === 'ChatSystemEvent.ts') {
    src = src.replace(/onDelete:\s*'NO ACTION'/g, "onDelete: 'CASCADE'");
  }
  // Quiz hierarchy: Quiz -> Question/Assignment, Assignment -> Attempt. Giu CASCADE.
  if (file.startsWith('Quiz') || file.startsWith('Handout')) {
    src = src.replace(/onDelete:\s*'NO ACTION'/g, "onDelete: 'CASCADE'");
  }

  if (src !== orig) {
    fs.writeFileSync(fp, src);
    changed++;
    console.log('patched:', file);
  }
}
console.log(`\nDone. ${changed} file(s) patched.`);
