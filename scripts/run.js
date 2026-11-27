/**
 * Chạy một service Node trên máy dev: `node ../../scripts/run.js dist/main.js`.
 * Windows: nếu đường dẫn có ổ đĩa chữ thường (e:\) còn symlink workspace trả về E:\, Node nạp
 * trùng module (2 bản @nestjs/core, class-transformer...) gây lỗi DI và bỏ qua @Type khi validate.
 * Script này chuẩn hóa chữ ổ đĩa thành chữ hoa trước khi nạp app.
 */
const path = require('path');
const fix = (p) => (process.platform === 'win32' ? p.replace(/^[a-z]:/, (d) => d.toUpperCase()) : p);
const entry = process.argv[2];
if (!entry) {
  console.error('usage: node scripts/run.js <entry.js>');
  process.exit(1);
}
process.chdir(fix(process.cwd()));
require(fix(path.resolve(entry)));
