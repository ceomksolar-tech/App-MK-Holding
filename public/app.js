// MK Chat - client
const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

let token = store.get('mk_token');
let me = JSON.parse(store.get('mk_user') || 'null');
let socket = null;
let users = [];
let room = 'general';
let unread = {};
let pending = []; // tệp đang chờ gửi: { key, file, progress, meta, xhr, error, preview }
const typingTimers = {};

const COLORS = ['#e57373', '#f06292', '#ba68c8', '#7986cb', '#4fc3f7', '#4db6ac', '#81c784', '#ffb74d', '#a1887f', '#90a4ae'];
const colorOf = (s) => COLORS[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];
const initials = (name) => name.split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join('').toUpperCase();
const nameOf = (u) => (users.find((x) => x.username === u) || { name: u }).name;
const dmRoom = (a, b) => 'dm:' + [a, b].sort().join('|');
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

function avatarHTML(u, cls = '', withDot = false) {
  const n = nameOf(u);
  const on = users.find((x) => x.username === u)?.online;
  return `<div class="avatar ${cls}" style="background:${colorOf(u)}">${esc(initials(n))}${withDot ? `<span class="dot ${on ? 'on' : ''}"></span>` : ''}</div>`;
}

async function api(path, body, method) {
  const res = await fetch(path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Lỗi');
  return data;
}

// ---------- Đăng nhập ----------
$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  $('loginErr').textContent = '';
  try {
    const data = await api('/api/login', { username: $('lu').value, password: $('lp').value });
    token = data.token; me = data.user;
    store.set('mk_token', token); store.set('mk_user', JSON.stringify(me));
    start();
  } catch (err) { $('loginErr').textContent = err.message; }
};

function showLogin() {
  store.del('mk_token'); store.del('mk_user');
  if (socket) socket.disconnect();
  $('app').classList.add('hidden');
  $('login').classList.remove('hidden');
}

function start() {
  $('login').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('meName').textContent = me.name;
  $('meUser').textContent = '@' + me.username;
  $('meAvatar').outerHTML = `<div id="meAvatar" class="avatar" style="background:${colorOf(me.username)}">${esc(initials(me.name))}</div>`;
  $('adminBtn').classList.toggle('hidden', !me.admin);

  socket = io({ auth: { token } });
  socket.on('connect_error', (err) => { if (err.message === 'unauthorized') showLogin(); });
  socket.on('connect', () => openRoom(room, false));
  socket.on('users', (list) => {
    users = list;
    if (!users.some((u) => u.username === me.username)) return showLogin();
    renderSidebar(); renderHeader();
  });
  socket.on('message', onMessage);
  socket.on('deleted', (m) => { if (m.room === room) document.querySelector(`[data-id="${m.id}"]`)?.remove(); });
  socket.on('typing', ({ room: r, from }) => {
    if (r !== room) return;
    $('typing').textContent = `${nameOf(from)} đang nhập...`;
    clearTimeout(typingTimers.t);
    typingTimers.t = setTimeout(() => ($('typing').textContent = ''), 2500);
  });
}

// ---------- Sidebar ----------
function renderSidebar() {
  const badge = (r) => (unread[r] ? `<span class="badge">${unread[r]}</span>` : '');
  $('channels').innerHTML = `<div class="item ${room === 'general' ? 'active' : ''}" data-room="general">
    <span class="hash">#</span><span class="name">Kênh chung</span>${badge('general')}</div>`;
  const others = users.filter((u) => u.username !== me.username)
    .sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name, 'vi'));
  $('people').innerHTML = others.map((u) => {
    const r = dmRoom(me.username, u.username);
    return `<div class="item ${room === r ? 'active' : ''}" data-room="${esc(r)}">
      ${avatarHTML(u.username, 'sm', true)}<span class="name">${esc(u.name)}</span>${badge(r)}</div>`;
  }).join('') || '<div class="item muted">Chưa có nhân viên khác</div>';
  document.querySelectorAll('.sidebar .item[data-room]').forEach((el) => (el.onclick = () => openRoom(el.dataset.room)));
}

function renderHeader() {
  if (room === 'general') {
    $('roomTitle').textContent = '# Kênh chung';
    $('roomSub').textContent = `${users.filter((u) => u.online).length}/${users.length} người đang online`;
  } else {
    const other = room.slice(3).split('|').find((u) => u !== me.username) || me.username;
    const u = users.find((x) => x.username === other);
    $('roomTitle').textContent = u ? u.name : other;
    $('roomSub').innerHTML = u?.online ? '<span class="on-dot">●</span> Đang online' : 'Offline';
  }
}

// ---------- Tin nhắn ----------
function openRoom(r, toMobile = true) {
  if (r !== room) clearPending();
  room = r;
  unread[r] = 0;
  renderSidebar(); renderHeader();
  $('typing').textContent = '';
  $('messages').innerHTML = '';
  if (toMobile) $('app').classList.add('in-room');
  socket.emit('history', r, (list) => {
    if (room !== r) return;
    $('messages').innerHTML = list.length ? '' : '<div class="empty">Chưa có tin nhắn nào. Hãy gửi lời chào! 👋</div>';
    list.forEach((m) => appendMessage(m));
    wasAtBottom = true; scrollBottom();
  });
  updateTitle();
  if (window.innerWidth > 760) $('text').focus();
}
$('backBtn').onclick = () => $('app').classList.remove('in-room');

function fmtTime(t) { return new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }); }
function fmtDay(t) {
  const d = new Date(t), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Hôm nay';
  if (d.toDateString() === y.toDateString()) return 'Hôm qua';
  return d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
}

function appendMessage(m) {
  const box = $('messages');
  box.querySelector('.empty')?.remove();
  const prev = box.querySelector('.msg:last-of-type');
  const prevTime = prev ? +prev.dataset.time : 0;
  if (!prev || new Date(prevTime).toDateString() !== new Date(m.time).toDateString()) {
    box.insertAdjacentHTML('beforeend', `<div class="day">${fmtDay(m.time)}</div>`);
  }
  const sameAuthor = prev && prev.dataset.from === m.from && m.time - prevTime < 5 * 60e3
    && new Date(prevTime).toDateString() === new Date(m.time).toDateString();
  if (sameAuthor) prev.classList.remove('last');
  const mine = m.from === me.username;
  const fileHTML = (m.files || []).length ? `<div class="media">${m.files.map(fileItemHTML).join('')}</div>` : '';
  box.insertAdjacentHTML('beforeend', `
    <div class="msg ${mine ? 'mine' : ''} ${sameAuthor ? '' : 'first'} last" data-id="${m.id}" data-from="${esc(m.from)}" data-time="${m.time}">
      ${avatarHTML(m.from, 'sm')}
      <div class="bubble">
        ${mine ? `<button class="del" title="Thu hồi" data-del="${m.id}">✕</button>` : ''}
        ${!mine && !sameAuthor && room === 'general' ? `<div class="who">${esc(nameOf(m.from))}</div>` : ''}
        ${fileHTML}<span class="txt">${linkify(m.text)}</span><span class="time">${fmtTime(m.time)}</span>
      </div>
    </div>`);
}

const fileURL = (f, dl) => `/files/${encodeURIComponent(f.id)}?t=${encodeURIComponent(token)}${dl ? '&download=1' : ''}`;
function fmtSize(n) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB';
}
function fileItemHTML(f) {
  const url = fileURL(f);
  if (/^image\/(png|jpe?g|gif|webp|bmp|avif)$/.test(f.type)) return `<img src="${url}" alt="${esc(f.name)}" class="zoom" loading="lazy">`;
  if (f.type.startsWith('video/')) return `<video src="${url}#t=0.1" controls preload="metadata" playsinline></video>`;
  if (f.type.startsWith('audio/')) return `<audio src="${url}" controls preload="metadata"></audio>`;
  return `<a class="doc" href="${fileURL(f, true)}">📄 <span>${esc(f.name)}</span><small>${fmtSize(f.size)}</small></a>`;
}

function scrollBottom() { const b = $('messages'); b.scrollTop = b.scrollHeight; }

$('messages').onclick = (e) => {
  if (e.target.dataset.del && confirm('Thu hồi tin nhắn này?')) socket.emit('delete', e.target.dataset.del);
  if (e.target.classList.contains('zoom')) {
    const dl = e.target.src.replace(/(\?t=[^&]*)/, '$1&download=1');
    modal(`<img src="${e.target.src}"><div class="row"><a class="btn secondary" href="${dl}">Tải về</a><button class="btn" onclick="closeModal()">Đóng</button></div>`);
  }
};

function onMessage(m) {
  if (m.room === room) {
    const b = $('messages');
    const nearBottom = b.scrollHeight - b.scrollTop - b.clientHeight < 150;
    appendMessage(m);
    if (nearBottom || m.from === me.username) scrollBottom();
    if (m.from !== me.username) $('typing').textContent = '';
  } else if (m.from !== me.username) {
    unread[m.room] = (unread[m.room] || 0) + 1;
    renderSidebar();
  }
  if (m.from !== me.username && (document.hidden || m.room !== room)) notify(m);
  updateTitle();
}

function describeFiles(files = []) {
  if (!files.length) return '';
  if (files.every((f) => f.type.startsWith('image/'))) return `🖼️ Đã gửi ${files.length} ảnh`;
  if (files.every((f) => f.type.startsWith('video/'))) return `🎬 Đã gửi ${files.length} video`;
  return `📎 Đã gửi ${files.length} tệp`;
}

function updateTitle() {
  const n = Object.values(unread).reduce((a, b) => a + b, 0);
  document.title = n ? `(${n}) MK Chat` : 'MK Chat';
  // Trên điện thoại: hiện số tin chưa đọc ở nút quay lại
  $('backBtn').innerHTML = n ? `‹<span class="badge back-badge">${n}</span>` : '‹';
}

function notify(m) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const title = m.room === 'general' ? `${nameOf(m.from)} · Kênh chung` : nameOf(m.from);
  const n = new Notification(title, { body: m.text || describeFiles(m.files) });
  n.onclick = () => { window.focus(); openRoom(m.room); n.close(); };
}

// ---------- Soạn tin ----------
const ta = $('text');
ta.addEventListener('input', () => {
  ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px';
  if (!typingTimers.sent) { socket.emit('typing', room); typingTimers.sent = setTimeout(() => (typingTimers.sent = null), 1500); }
});
ta.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
});
const MAX_MB = 200;
$('composer').onsubmit = (e) => {
  e.preventDefault();
  const text = ta.value.trim();
  if (pending.some((p) => !p.meta && !p.error)) return toast('Đang tải tệp lên, vui lòng đợi...');
  const ready = pending.filter((p) => p.meta);
  if (!text && !ready.length) return;
  socket.emit('send', { room, text, files: ready.map((p) => p.meta.id) });
  ta.value = ''; ta.style.height = 'auto';
  clearPending(false);
};

function addFiles(list) {
  for (const file of list) {
    if (file.size > MAX_MB * 1024 * 1024) { alert(`"${file.name}" vượt quá ${MAX_MB}MB`); continue; }
    const p = { key: Math.random().toString(36).slice(2), file, progress: 0 };
    if (/^(image|video)\//.test(file.type)) p.preview = URL.createObjectURL(file);
    pending.push(p);
    upload(p);
  }
  renderTray();
}

function upload(p) {
  const xhr = new XMLHttpRequest();
  p.xhr = xhr;
  xhr.open('POST', '/api/upload');
  xhr.setRequestHeader('Authorization', 'Bearer ' + token);
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.setRequestHeader('X-File-Name', encodeURIComponent(p.file.name));
  xhr.setRequestHeader('X-File-Type', p.file.type || 'application/octet-stream');
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) { p.progress = e.loaded / e.total; updateTrayItem(p); } };
  xhr.onload = () => {
    let data = {};
    try { data = JSON.parse(xhr.responseText); } catch {}
    if (xhr.status === 200) { p.meta = data; p.progress = 1; } else p.error = data.error || 'Lỗi tải lên';
    updateTrayItem(p);
  };
  xhr.onerror = () => { p.error = 'Mất kết nối'; updateTrayItem(p); };
  xhr.send(p.file);
}

function renderTray() {
  $('tray').classList.toggle('hidden', !pending.length);
  $('tray').innerHTML = pending.map((p) => `
    <div class="tray-item" data-key="${p.key}">
      ${p.file.type.startsWith('image/') ? `<img src="${p.preview}">`
        : p.file.type.startsWith('video/') ? `<video src="${p.preview}#t=0.1" muted preload="metadata"></video><span class="play">▶</span>`
        : `<div class="tray-doc">📄<small>${esc(p.file.name)}</small></div>`}
      <div class="bar"><i></i></div>
      <div class="state"></div>
      <button type="button" class="rm" title="Bỏ">✕</button>
    </div>`).join('');
  pending.forEach(updateTrayItem);
  $('tray').querySelectorAll('.rm').forEach((b) => (b.onclick = () => removePending(b.closest('.tray-item').dataset.key)));
}
function updateTrayItem(p) {
  const el = $('tray').querySelector(`[data-key="${p.key}"]`);
  if (!el) return;
  el.querySelector('.bar i').style.width = Math.round(p.progress * 100) + '%';
  el.querySelector('.bar').classList.toggle('done', !!p.meta);
  el.querySelector('.state').textContent = p.error ? '⚠ ' + p.error : p.meta ? '' : Math.round(p.progress * 100) + '%';
  el.classList.toggle('error', !!p.error);
}
function removePending(key) {
  const p = pending.find((x) => x.key === key);
  if (p) { if (!p.meta && p.xhr) p.xhr.abort(); if (p.preview) URL.revokeObjectURL(p.preview); }
  pending = pending.filter((x) => x.key !== key);
  renderTray();
}
function clearPending(abort = true) {
  pending.forEach((p) => { if (abort && !p.meta && p.xhr) p.xhr.abort(); if (p.preview) URL.revokeObjectURL(p.preview); });
  pending = []; renderTray();
}
function toast(msg) { $('typing').textContent = msg; setTimeout(() => ($('typing').textContent = ''), 2500); }

for (const id of ['mediaInput', 'fileInput']) {
  $(id).onchange = () => { addFiles([...$(id).files]); $(id).value = ''; };
}
// Dán ảnh (Ctrl+V) vào ô nhập
ta.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
// Kéo thả tệp vào khung chat
let dragDepth = 0;
$('chat').addEventListener('dragenter', (e) => { if (e.dataTransfer.types.includes('Files')) { dragDepth++; $('dropHint').classList.remove('hidden'); } });
$('chat').addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropHint').classList.add('hidden'); } });
$('chat').addEventListener('dragover', (e) => e.preventDefault());
$('chat').addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; $('dropHint').classList.add('hidden');
  addFiles([...e.dataTransfer.files]);
});

// ---------- Menu & hộp thoại ----------
$('menuBtn').onclick = (e) => { e.stopPropagation(); $('menu').classList.toggle('hidden'); };
document.addEventListener('click', () => $('menu').classList.add('hidden'));
function modal(html) { $('modalBody').innerHTML = html; $('modal').classList.remove('hidden'); }
function closeModal() { $('modal').classList.add('hidden'); }
window.closeModal = closeModal;
$('modal').onclick = (e) => { if (e.target === $('modal')) closeModal(); };

$('logoutBtn').onclick = async () => { try { await api('/api/logout', {}); } catch {} showLogin(); };

$('notifBtn').onclick = async () => {
  if (!('Notification' in window)) return alert('Trình duyệt không hỗ trợ thông báo');
  const p = await Notification.requestPermission();
  alert(p === 'granted' ? 'Đã bật thông báo tin nhắn mới' : 'Thông báo chưa được cho phép');
};

$('pwBtn').onclick = () => {
  modal(`<h1>Đổi mật khẩu</h1>
    <input type="password" id="op" placeholder="Mật khẩu hiện tại">
    <input type="password" id="np" placeholder="Mật khẩu mới (≥ 6 ký tự)">
    <div class="row"><button class="btn secondary" onclick="closeModal()">Huỷ</button><button class="btn" id="pwSave">Lưu</button></div>
    <div class="err" id="pwErr"></div>`);
  $('pwSave').onclick = async () => {
    try { await api('/api/change-password', { oldPassword: $('op').value, newPassword: $('np').value }); closeModal(); alert('Đã đổi mật khẩu'); }
    catch (err) { $('pwErr').textContent = err.message; }
  };
};

$('adminBtn').onclick = () => {
  const list = users.map((u) => `<div class="user-row"><span><b>${esc(u.name)}</b> <span class="muted">@${esc(u.username)}${u.admin ? ' · admin' : ''}</span></span>
    ${u.username !== me.username ? `<button data-rm="${esc(u.username)}">Xoá</button>` : ''}</div>`).join('');
  modal(`<h1>Nhân viên (${users.length})</h1><div>${list}</div>
    <b>Thêm nhân viên</b>
    <input id="nu" placeholder="Tên đăng nhập (vd: lan.nguyen)">
    <input id="nn" placeholder="Họ và tên">
    <input id="npw" placeholder="Mật khẩu ban đầu (≥ 6 ký tự)">
    <label class="small"><input type="checkbox" id="nadm"> Quyền quản trị</label>
    <div class="row"><button class="btn secondary" onclick="closeModal()">Đóng</button><button class="btn" id="addU">Thêm</button></div>
    <div class="err" id="addErr"></div>`);
  $('addU').onclick = async () => {
    try {
      await api('/api/users', { username: $('nu').value, name: $('nn').value, password: $('npw').value, admin: $('nadm').checked });
      setTimeout(() => $('adminBtn').onclick(), 200);
    } catch (err) { $('addErr').textContent = err.message; }
  };
  $('modalBody').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = async () => {
    if (!confirm(`Xoá tài khoản ${b.dataset.rm}?`)) return;
    try { await api('/api/users/' + encodeURIComponent(b.dataset.rm), null, 'DELETE'); setTimeout(() => $('adminBtn').onclick(), 200); }
    catch (err) { alert(err.message); }
  }));
};

// ---------- Khởi động ----------
if (token && me) start(); else showLogin();

// Đăng ký service worker (cần HTTPS hoặc localhost)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
