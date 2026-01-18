#!/usr/bin/env node
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const dbPath = path.join(__dirname, 'contacts.db');
const db = new sqlite3.Database(dbPath);

const argv = process.argv.slice(2);
function usage(){
  console.log('Usage: node migrate_assign_user.js [--dry-run] (--assign <userId> | --orphan [label])');
  console.log('Examples:\n  node migrate_assign_user.js --dry-run\n  node migrate_assign_user.js --assign u_12345\n  node migrate_assign_user.js --orphan legacy_2026');
  process.exit(1);
}

let dry = false;
let assign = null;
let orphanLabel = null;
for (let i=0;i<argv.length;i++){
  const a = argv[i];
  if (a === '--dry-run') dry = true;
  else if (a === '--assign') { assign = argv[++i]; if (!assign) usage(); }
  else if (a === '--orphan') { orphanLabel = argv[i+1] && !argv[i+1].startsWith('--') ? argv[++i] : `orphan_${Date.now()}`; }
  else usage();
}

if (!assign && !orphanLabel) usage();

const selector = "user_id IS NULL OR user_id = ''";

db.serialize(() => {
  db.all(`SELECT id, name, email, phone, address, created_at, user_id FROM contacts WHERE ${selector}`, (err, rows) => {
    if (err) {
      console.error('DB error', err);
      process.exit(2);
    }
    console.log(`Found ${rows.length} contact(s) without user_id.`);
    if (rows.length) {
      rows.slice(0, 20).forEach(r => {
        console.log(`#${r.id}  ${r.name || ''}  ${r.email || ''}  ${r.phone || ''}  ${r.created_at || ''}`);
      });
      if (rows.length > 20) console.log(`...and ${rows.length-20} more`);
    }

    if (dry) {
      console.log('Dry run - no changes made.');
      db.close();
      return;
    }

    const toSet = assign || orphanLabel;
    if (!toSet) { console.log('Nothing to set'); db.close(); return; }

    const stmt = db.prepare(`UPDATE contacts SET user_id = ? WHERE ${selector}`);
    stmt.run(toSet, function(err) {
      if (err) { console.error('Failed to update', err); process.exit(3); }
      console.log(`Updated ${this.changes} row(s) to user_id='${toSet}'`);
      stmt.finalize(() => db.close());
    });
  });
});

// EOF
