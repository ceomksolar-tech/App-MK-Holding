// Thêm nhân viên từ dòng lệnh: npm run add-user -- <username> "<Họ tên>" <mật khẩu> [admin]
const fs = require('fs');
const path = require('path');
const { hashPassword } = require('./password');
const file = path.join(__dirname, '..', 'data', 'users.json');
const [username, name, password, admin] = process.argv.slice(2);
if (!username || !name || !password) {
  console.log('Cách dùng: npm run add-user -- <username> "<Họ tên>" <mật khẩu> [admin]');
  process.exit(1);
}
fs.mkdirSync(path.dirname(file), { recursive: true });
const users = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
const u = username.toLowerCase();
const existing = users.find((x) => x.username === u);
const record = { username: u, name, password: hashPassword(password), admin: admin === 'admin' };
if (existing) Object.assign(existing, record); else users.push(record);
fs.writeFileSync(file, JSON.stringify(users, null, 2));
console.log(`${existing ? 'Đã cập nhật' : 'Đã thêm'} tài khoản: ${u}`);
