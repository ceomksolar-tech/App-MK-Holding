// MK Chat - ứng dụng chat nội bộ
const express = require('express');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const MESSAGES_FILE = path.join(DATA_DIR, 'messages.json');
const MAX_HISTORY = 500; // số tin nhắn tải lại cho mỗi cuộc trò chuyện

// ---------- Lưu trữ ----------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
let writeTimer = null;
function saveMessages() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    fs.writeFileSync(MESSAGES_FILE + '.tmp', JSON.stringify(messages));
    fs.renameSync(MESSAGES_FILE + '.tmp', MESSAGES_FILE);
  }, 300);
}

const { hashPassword, verifyPassword } = require('./scripts/password');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
if (!fs.existsSync(USERS_FILE)) {
  // Lần chạy đầu: tạo tài khoản admin mặc định
  const users = [{ username: 'admin', name: 'Quản trị viên', password: hashPassword('admin123'), admin: true }];
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
  console.log('Đã tạo tài khoản mặc định: admin / admin123 — hãy đổi mật khẩu ngay!');
}
const loadUsers = () => readJSON(USERS_FILE, []);
const saveUsers = (u) => fs.writeFileSync(USERS_FILE, JSON.stringify(u, null, 2));
let messages = readJSON(MESSAGES_FILE, []);

// ---------- Phiên đăng nhập ----------
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const sessions = new Map(Object.entries(readJSON(SESSIONS_FILE, {}))); // token -> username
const _set = sessions.set.bind(sessions), _del = sessions.delete.bind(sessions);
const persistSessions = () => fs.writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions)));
sessions.set = (k, v) => { _set(k, v); persistSessions(); return sessions; };
sessions.delete = (k) => { const r = _del(k); persistSessions(); return r; };
function publicUser(u) { return { username: u.username, name: u.name, admin: !!u.admin }; }

// ---------- HTTP ----------
const app = express();
app.use(express.json({ limit: '6mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = loadUsers().find((u) => u.username === String(username || '').trim().toLowerCase());
  if (!user || !verifyPassword(String(password || ''), user.password)) {
    return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, user.username);
  res.json({ token, user: publicUser(user) });
});

function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const username = sessions.get(token);
  const user = username && loadUsers().find((u) => u.username === username);
  if (!user) return res.status(401).json({ error: 'Chưa đăng nhập' });
  req.user = user; req.token = token; next();
}

app.post('/api/logout', auth, (req, res) => { sessions.delete(req.token); res.json({ ok: true }); });

app.post('/api/change-password', auth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!verifyPassword(String(oldPassword || ''), req.user.password)) return res.status(400).json({ error: 'Mật khẩu cũ không đúng' });
  if (!newPassword || newPassword.length < 6) return res.status(400).json({ error: 'Mật khẩu mới tối thiểu 6 ký tự' });
  const users = loadUsers();
  users.find((u) => u.username === req.user.username).password = hashPassword(newPassword);
  saveUsers(users);
  res.json({ ok: true });
});

// Admin: quản lý nhân viên
app.get('/api/users', auth, (req, res) => res.json(loadUsers().map(publicUser)));

app.post('/api/users', auth, (req, res) => {
  if (!req.user.admin) return res.status(403).json({ error: 'Chỉ admin mới được thêm nhân viên' });
  const username = String(req.body.username || '').trim().toLowerCase();
  const name = String(req.body.name || '').trim();
  const password = String(req.body.password || '');
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) return res.status(400).json({ error: 'Tên đăng nhập 3-30 ký tự, chỉ gồm chữ thường, số, . _ -' });
  if (!name || password.length < 6) return res.status(400).json({ error: 'Cần họ tên và mật khẩu tối thiểu 6 ký tự' });
  const users = loadUsers();
  if (users.some((u) => u.username === username)) return res.status(400).json({ error: 'Tên đăng nhập đã tồn tại' });
  users.push({ username, name, password: hashPassword(password), admin: !!req.body.admin });
  saveUsers(users);
  io.emit('users', usersWithStatus());
  res.json({ ok: true });
});

app.delete('/api/users/:username', auth, (req, res) => {
  if (!req.user.admin) return res.status(403).json({ error: 'Chỉ admin mới được xoá' });
  if (req.params.username === req.user.username) return res.status(400).json({ error: 'Không thể tự xoá chính mình' });
  saveUsers(loadUsers().filter((u) => u.username !== req.params.username));
  for (const [t, u] of sessions) if (u === req.params.username) sessions.delete(t);
  io.emit('users', usersWithStatus());
  res.json({ ok: true });
});

// ---------- Realtime ----------
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 6e6 });
const online = new Map(); // username -> số kết nối

function usersWithStatus() {
  return loadUsers().map((u) => ({ ...publicUser(u), online: online.has(u.username) }));
}
// Kênh: "general" (chung) hoặc "dm:a|b" (tin nhắn riêng, tên sắp xếp)
function dmRoom(a, b) { return 'dm:' + [a, b].sort().join('|'); }
function canAccess(room, username) {
  if (room === 'general') return true;
  if (room.startsWith('dm:')) return room.slice(3).split('|').includes(username);
  return false;
}

io.use((socket, next) => {
  const username = sessions.get(socket.handshake.auth.token);
  if (!username || !loadUsers().some((u) => u.username === username)) return next(new Error('unauthorized'));
  socket.username = username;
  next();
});

io.on('connection', (socket) => {
  const me = socket.username;
  socket.join('user:' + me);
  online.set(me, (online.get(me) || 0) + 1);
  io.emit('users', usersWithStatus());

  socket.on('history', (room, cb) => {
    if (typeof cb !== 'function' || !canAccess(room, me)) return;
    cb(messages.filter((m) => m.room === room).slice(-MAX_HISTORY));
  });

  socket.on('send', (data, cb) => {
    const room = data && data.room;
    if (!canAccess(room, me)) return;
    const text = String(data.text || '').slice(0, 5000).trim();
    let file = null;
    if (data.file && typeof data.file.data === 'string' && data.file.data.length < 6e6
      && /^data:[\w.+-]+\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(data.file.data)) {
      file = { name: String(data.file.name || 'file').slice(0, 200), type: String(data.file.type || ''), data: data.file.data };
    }
    if (!text && !file) return;
    const msg = { id: crypto.randomUUID(), room, from: me, text, file, time: Date.now() };
    messages.push(msg);
    saveMessages();
    if (room === 'general') io.emit('message', msg);
    else room.slice(3).split('|').forEach((u) => io.to('user:' + u).emit('message', msg));
    if (typeof cb === 'function') cb(msg);
  });

  socket.on('delete', (id) => {
    const i = messages.findIndex((m) => m.id === id && m.from === me);
    if (i < 0) return;
    const [msg] = messages.splice(i, 1);
    saveMessages();
    if (msg.room === 'general') io.emit('deleted', msg);
    else msg.room.slice(3).split('|').forEach((u) => io.to('user:' + u).emit('deleted', msg));
  });

  socket.on('typing', (room) => {
    if (!canAccess(room, me)) return;
    if (room === 'general') socket.broadcast.emit('typing', { room, from: me });
    else room.slice(3).split('|').filter((u) => u !== me).forEach((u) => io.to('user:' + u).emit('typing', { room, from: me }));
  });

  socket.on('disconnect', () => {
    const n = (online.get(me) || 1) - 1;
    if (n <= 0) online.delete(me); else online.set(me, n);
    io.emit('users', usersWithStatus());
  });
});

server.listen(PORT, () => console.log(`MK Chat đang chạy tại http://localhost:${PORT}`));
