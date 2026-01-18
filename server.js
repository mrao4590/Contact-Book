const express = require('express');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// Initialize SQLite DB
const db = new sqlite3.Database(path.join(__dirname, 'contacts.db'));

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id TEXT
  )`);
});

// users table for simple auth
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    password_hash TEXT,
    initials TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
});

// Ensure user_id column exists for older DBs (safe check)
db.serialize(() => {
  db.all("PRAGMA table_info(contacts)", (err, rows) => {
    if (err) return console.error(err);
    const hasUserId = rows && rows.some(r => r.name === 'user_id');
    if (!hasUserId) {
      db.run('ALTER TABLE contacts ADD COLUMN user_id TEXT', (err2) => {
        if (err2) console.error('Failed to add user_id column', err2);
        else console.log('Added user_id column to contacts');
      });
    }
  });
});

// Create contact
app.post('/api/contacts', (req, res) => {
  const { name, email, phone, address } = req.body;
  const userId = req.body.userId || req.headers['x-user-id'];
  console.log('POST /api/contacts incoming body:', { name, email, phone, address, userId });
  console.log('POST /api/contacts headers x-user-id:', req.headers['x-user-id']);
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  // If the userId looks like a local-only id (generated client-side, e.g. 'u_...'), allow insert without server user verification.
  if (String(userId).startsWith('u_')) {
    const stmt = db.prepare('INSERT INTO contacts (name, email, phone, address, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const now = Date.now();
    stmt.run(name, email || '', phone || '', address || '', userId, now, function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'DB error' });
      }
      res.json({ id: this.lastID });
    });
    stmt.finalize();
    return;
  }

  // verify server-side user exists by id or username
  db.get('SELECT id FROM users WHERE id = ? OR username = ?', [userId, userId], (uerr, urow) => {
    if (uerr) { console.error(uerr); return res.status(500).json({ error: 'DB error' }); }
    if (!urow) return res.status(400).json({ error: 'Invalid userId' });

    const stmt = db.prepare('INSERT INTO contacts (name, email, phone, address, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const now = Date.now();
    stmt.run(name, email || '', phone || '', address || '', userId, now, function (err) {
      if (err) {
        console.error(err);
        return res.status(500).json({ error: 'DB error' });
      }
      res.json({ id: this.lastID });
    });
    stmt.finalize();
  });
});

// Get all contacts
app.get('/api/contacts', (req, res) => {
  const userId = req.query.userId || req.headers['x-user-id'];
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  const sql = 'SELECT id, name, email, phone, address, created_at, user_id FROM contacts WHERE user_id = ? ORDER BY id DESC';
  db.all(sql, [userId], (err, rows) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'DB error' });
    }
    res.json(rows || []);
  });
});

// Signup endpoint
app.post('/api/signup', async (req, res) => {
  const { username, password, initials } = req.body;
  if (!username) return res.status(400).json({ error: 'username required' });
  if (!password) return res.status(400).json({ error: 'password required' });
  try {
    const hash = await bcrypt.hash(password, 10);
    const stmt = db.prepare('INSERT INTO users (username, password_hash, initials) VALUES (?, ?, ?)');
    stmt.run(username, hash, initials || '', function(err) {
      if (err) {
        if (err.code === 'SQLITE_CONSTRAINT') return res.status(409).json({ error: 'username exists' });
        console.error(err);
        return res.status(500).json({ error: 'DB error' });
      }
      res.json({ userId: String(this.lastID), username, initials: initials || '' });
    });
    stmt.finalize();
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'server error' });
  }
});

// Login endpoint
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  db.get('SELECT id, password_hash, initials FROM users WHERE username = ?', [username], async (err, row) => {
    if (err) { console.error(err); return res.status(500).json({ error: 'DB error' }); }
    if (!row) return res.status(401).json({ error: 'invalid credentials' });
    const ok = await bcrypt.compare(password, row.password_hash);
    if (!ok) return res.status(401).json({ error: 'invalid credentials' });
    res.json({ userId: String(row.id), username, initials: row.initials || '' });
  });
});

// Delete contact
app.delete('/api/contacts/:id', (req, res) => {
  const id = Number(req.params.id);
  const userId = req.query.userId || req.headers['x-user-id'];
  console.log('DELETE /api/contacts/:id ->', req.params.id, 'userId=', userId);
  if (!id) return res.status(400).json({ error: 'Invalid id' });
  if (!userId) return res.status(403).json({ error: 'userId required' });
  db.run('DELETE FROM contacts WHERE id = ? AND user_id = ?', [id, userId], function (err) {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'DB error' });
    }
    if (this.changes === 0) return res.status(404).json({ error: 'Not found or not owned' });
    res.json({ deleted: id });
  });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
