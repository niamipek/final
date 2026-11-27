#!/usr/bin/env node
// Sinh docs/ERD.md từ các file apps/*/prisma/schema.prisma.
// Chạy: node scripts/gen-erd.js   (chạy lại mỗi khi sửa schema)
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SERVICES = [
  ['auth-service', 'auth', 'Tài khoản, phiên đăng nhập, hành khách lưu sẵn, OTP quên mật khẩu'],
  ['flight-service', 'flight', 'Sân bay, hãng, máy bay, chuyến bay, gói giá, tồn chỗ, sơ đồ ghế, dịch vụ bổ trợ'],
  ['booking-service', 'booking', 'Booking, hành khách, vé theo chặng, ghế, dịch vụ đã mua, đổi chuyến, voucher'],
  ['payment-service', 'payment', 'Giao dịch VNPay và hoàn tiền'],
  ['notification-service', 'notification', 'Nhật ký email đã gửi'],
];
// Bảng hạ tầng giống hệt nhau ở mọi service: tách ra mô tả một lần.
const COMMON = new Set(['Outbox', 'ProcessedEvent']);

// Tham chiếu logic sang database khác (không có FOREIGN KEY thật, chỉ lưu id).
const CROSS_REFS = [
  ['booking', 'bookings.user_id', 'auth', 'users.id', 'Chủ booking (lấy từ JWT)'],
  ['booking', 'booking_segments.flight_id', 'flight', 'flights.id', 'Chuyến bay của chặng; thông tin chuyến được chụp lại (snapshot) lúc đặt'],
  ['booking', 'booking_changes.old_flight_id / new_flight_id', 'flight', 'flights.id', 'Chuyến cũ và chuyến mới khi đổi chuyến'],
  ['booking', 'booking_changes.id', 'flight', 'inventory_holds.hold_ref, flight_seats.hold_ref', 'Mã giữ chỗ chuyến mới khi đổi chuyến'],
  ['booking', 'bookings.id', 'flight', 'inventory_holds.hold_ref, flight_seats.hold_ref', 'Mã giữ chỗ và giữ ghế của booking'],
  ['booking', 'bookings.payment_id, booking_changes.payment_id', 'payment', 'payments.id', 'Giao dịch đã thanh toán thành công'],
  ['booking', 'bookings.voucher_code', 'booking', 'vouchers.code', 'Cùng database nhưng cố ý không đặt FK: voucher có thể bị xóa/hết hạn mà booking vẫn giữ mã'],
  ['payment', 'payments.booking_id, refunds.booking_id', 'booking', 'bookings.id', 'Booking được thanh toán / hoàn tiền'],
  ['payment', 'payments.change_id', 'booking', 'booking_changes.id', 'Lần đổi chuyến được thanh toán (purpose = CHANGE)'],
  ['payment', 'payments.user_id', 'auth', 'users.id', 'Người trả tiền'],
  ['notification', 'notification_logs.booking_id', 'booking', 'bookings.id', 'Booking liên quan đến email'],
  ['notification', 'notification_logs.event_id', '(mọi service)', 'outbox.id', 'Sự kiện RabbitMQ đã sinh ra email'],
];

function parse(src) {
  const enums = {};
  const models = [];
  const blockRe = /(?:((?:\/\/\/.*\n)+))?(model|enum)\s+(\w+)\s*\{([\s\S]*?)\n\}/g;
  let m;
  while ((m = blockRe.exec(src))) {
    const [, doc, kind, name, body] = m;
    const lines = body.split('\n').map((l) => l.trim());
    if (kind === 'enum') {
      enums[name] = lines.filter((l) => /^\w+$/.test(l));
      continue;
    }
    const model = { name, table: name, doc: (doc || '').replace(/\/\/\/\s?/g, '').trim(), fields: [], relations: [], uniques: [] };
    let pendingDoc = '';
    for (const l of lines) {
      if (l.startsWith('///')) { pendingDoc += l.slice(3).trim() + ' '; continue; }
      if (!l || l.startsWith('//')) continue;
      const map = l.match(/^@@map\("(\w+)"\)/);
      if (map) { model.table = map[1]; continue; }
      const uq = l.match(/^@@unique\(\[([^\]]+)\]/);
      if (uq) { model.uniques.push(uq[1].split(',').map((s) => s.trim())); continue; }
      if (l.startsWith('@@')) continue;
      const f = l.match(/^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/);
      if (!f) continue;
      const [, fname, type, list, opt, attrs] = f;
      const rel = attrs.match(/@relation\(fields:\s*\[(\w+)\],\s*references:\s*\[(\w+)\]/);
      if (rel) { model.relations.push({ field: fname, target: type, fk: rel[1], ref: rel[2], optional: !!opt }); pendingDoc = ''; continue; }
      if (list || /^[A-Z]/.test(type) && !['String', 'Int', 'Boolean', 'DateTime', 'Json', 'Float', 'Decimal', 'BigInt'].includes(type) && !enums[type] && !src.includes(`enum ${type} `)) { pendingDoc = ''; continue; }
      const col = (attrs.match(/@map\("(\w+)"\)/) || [])[1] || fname;
      const dbType = (attrs.match(/@db\.(\w+)(?:\((\d+)\))?/) || []);
      model.fields.push({
        name: fname, col, type, optional: !!opt,
        dbType: dbType[1] ? dbType[1] + (dbType[2] ? `(${dbType[2]})` : '') : null,
        id: attrs.includes('@id'), unique: attrs.includes('@unique'),
        doc: pendingDoc.trim(),
      });
      pendingDoc = '';
    }
    models.push(model);
  }
  return { enums, models };
}

function sqlType(f, enums) {
  if (f.dbType === 'Date') return 'date';
  if (f.dbType && f.dbType.startsWith('VarChar')) return f.dbType.replace('VarChar', 'varchar');
  if (enums[f.type]) return f.type;
  return { String: (f.name === 'id' || /Id$/.test(f.name)) && f.name !== 'messageId' ? 'uuid' : 'text', Int: 'int', Boolean: 'bool', DateTime: 'timestamp', Json: 'jsonb', Float: 'float' }[f.type] || f.type;
}

function erDiagram(models, enums) {
  const byName = Object.fromEntries(models.map((m) => [m.name, m]));
  const out = ['erDiagram'];
  for (const m of models) {
    const fks = new Set(m.relations.map((r) => r.fk));
    const compositeUq = new Set(m.uniques.flat());
    out.push(`  ${m.table} {`);
    for (const f of m.fields) {
      const keys = [];
      if (f.id) keys.push('PK');
      if (fks.has(f.name)) keys.push('FK');
      if (f.unique || (!f.id && compositeUq.has(f.name) && !fks.has(f.name))) keys.push('UK');
      const note = f.optional ? ' "null"' : '';
      out.push(`    ${sqlType(f, enums)} ${f.col}${keys.length ? ' ' + keys.join(', ') : ''}${note}`);
    }
    out.push('  }');
  }
  for (const m of models) {
    for (const r of m.relations) {
      const parent = byName[r.target];
      if (!parent) continue;
      const fkField = m.fields.find((f) => f.name === r.fk);
      const oneToOne = fkField && fkField.unique;
      const left = r.optional ? '|o' : '||';
      const right = oneToOne ? 'o|' : 'o{';
      out.push(`  ${parent.table} ${left}--${right} ${m.table} : "${fkField ? fkField.col : r.fk}"`);
    }
  }
  return out.join('\n');
}

function uniquesText(m) {
  const col = (n) => (m.fields.find((f) => f.name === n) || { col: n }).col;
  return m.uniques.map((u) => `(${u.map(col).join(', ')})`).join(', ');
}

const parts = [];
parts.push(`# ERD – Cơ sở dữ liệu

> File này được sinh tự động bởi \`node scripts/gen-erd.js\` từ các file \`apps/*/prisma/schema.prisma\`. Sửa schema xong thì chạy lại lệnh, đừng sửa tay.

## Nguyên tắc chung

- **Mỗi service một database PostgreSQL riêng** (database-per-service). Không service nào đọc/ghi database của service khác.
- Vì vậy **không có khóa ngoại (FK) giữa các database**. Một service chỉ lưu \`id\` của bản ghi bên kia, khi cần thông tin thì gọi API nội bộ hoặc dùng bản chụp (snapshot) đã lưu lúc tạo. Xem bảng *Tham chiếu giữa các service* ở cuối.
- Khóa chính là \`uuid\`, trừ bảng danh mục dùng mã tự nhiên (\`airports.code\`, \`fare_families.code\`, \`ancillary_catalog.code\`, \`vouchers.code\`).
- Tiền lưu bằng số nguyên VND (\`int\`), không dùng số thực.
- Ký hiệu: **PK** khóa chính, **FK** khóa ngoại (trong cùng database), **UK** có ràng buộc unique (đơn hoặc ghép), \`"null"\` cột cho phép rỗng. Kiểu enum ghi bằng tên enum, giá trị xem dưới mỗi sơ đồ.
`);

const commonSeen = {};
for (const [dir, db, desc] of SERVICES) {
  const src = fs.readFileSync(path.join(ROOT, 'apps', dir, 'prisma', 'schema.prisma'), 'utf8');
  const { enums, models } = parse(src);
  const own = models.filter((m) => !COMMON.has(m.name));
  models.filter((m) => COMMON.has(m.name)).forEach((m) => { (commonSeen[m.table] ||= { model: m, dbs: [] }).dbs.push(db); });
  parts.push(`## ${dir} (database \`${db}\`)\n\n${desc}.\n\n\`\`\`mermaid\n${erDiagram(own, enums)}\n\`\`\`\n`);
  const rows = own.map((m) => `| \`${m.table}\` | ${m.doc || ''} | ${uniquesText(m)} |`);
  parts.push(`| Bảng | Ghi chú | Unique ghép |\n|---|---|---|\n${rows.join('\n')}\n`);
  const usedEnums = Object.entries(enums);
  if (usedEnums.length) parts.push(`**Enum:**\n\n${usedEnums.map(([n, v]) => `- \`${n}\`: ${v.join(', ')}`).join('\n')}\n`);
  const documented = own.flatMap((m) => m.fields.filter((f) => f.doc).map((f) => `- \`${m.table}.${f.col}\`: ${f.doc}`));
  if (documented.length) parts.push(`**Cột cần chú ý:**\n\n${documented.join('\n')}\n`);
}

parts.push(`## Bảng hạ tầng dùng chung

Có mặt trong database của các service ghi chú bên dưới, cấu trúc giống hệt nhau. Không vẽ vào sơ đồ từng service cho gọn.

| Bảng | Có ở | Dùng để |
|---|---|---|
| \`outbox\` | ${commonSeen.outbox.dbs.join(', ')} | **Outbox pattern**: sự kiện cần gửi được ghi vào đây trong cùng transaction với dữ liệu nghiệp vụ; OutboxRelay đọc các dòng \`published_at\` rỗng, đẩy lên RabbitMQ rồi ghi \`published_at\`. |
| \`processed_events\` | ${commonSeen.processed_events.dbs.join(', ')} | **Consumer idempotent**: lưu \`event_id\` đã xử lý; gặp lại sự kiện cũ thì bỏ qua. Notification dùng \`notification_logs.dedupe_key\` thay cho bảng này. |

\`\`\`mermaid
${erDiagram([commonSeen.outbox.model, commonSeen.processed_events.model], {})}
\`\`\`

## Tham chiếu giữa các service

Các cột dưới đây trỏ sang bảng ở service khác (hoặc cố ý không đặt FK). Database **không** kiểm tra ràng buộc này; tính đúng đắn do luồng nghiệp vụ (saga) bảo đảm.

| Từ (database) | Cột | Trỏ tới (database) | Cột đích | Ý nghĩa |
|---|---|---|---|---|
${CROSS_REFS.map(([a, b, c, d, e]) => `| ${a} | \`${b}\` | ${c} | \`${d}\` | ${e} |`).join('\n')}

\`\`\`mermaid
flowchart LR
  auth[(auth)]
  flight[(flight)]
  booking[(booking)]
  payment[(payment)]
  notification[(notification)]
  booking -- "user_id" --> auth
  booking -- "flight_id, hold_ref" --> flight
  booking -- "payment_id" --> payment
  payment -- "booking_id, change_id" --> booking
  payment -- "user_id" --> auth
  notification -- "booking_id" --> booking
\`\`\`
`);

const outFile = path.join(ROOT, 'docs', 'ERD.md');
fs.writeFileSync(outFile, parts.join('\n'));
console.log('wrote', path.relative(ROOT, outFile));
