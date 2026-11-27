// Sinh cặp khóa RS256 cho JWT: auth-service ký bằng private key, Gateway verify bằng public key.
const { generateKeyPairSync } = require('crypto');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'keys');
fs.mkdirSync(dir, { recursive: true });
const priv = path.join(dir, 'jwt-private.pem');
if (fs.existsSync(priv) && !process.argv.includes('--force')) {
  console.log('keys/ đã có sẵn, bỏ qua (dùng --force để sinh lại)');
  process.exit(0);
}
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
fs.writeFileSync(priv, privateKey);
fs.writeFileSync(path.join(dir, 'jwt-public.pem'), publicKey);
console.log('Đã sinh keys/jwt-private.pem và keys/jwt-public.pem');
