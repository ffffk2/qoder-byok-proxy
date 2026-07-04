const forge = require('node-forge');
const fs = require('fs');
const path = require('path');

const CERTS_DIR = path.join(__dirname, 'certs');
if (!fs.existsSync(CERTS_DIR)) fs.mkdirSync(CERTS_DIR, { recursive: true });

const CA_KEY_PATH = path.join(CERTS_DIR, 'ca-key.pem');
const CA_CERT_PATH = path.join(CERTS_DIR, 'ca-cert.pem');

if (fs.existsSync(CA_KEY_PATH) && fs.existsSync(CA_CERT_PATH)) {
  console.log('CA cert already exists:');
  console.log('  Cert:', CA_CERT_PATH);
  console.log('  Key:', CA_KEY_PATH);
  console.log('');
  console.log('Install to system: double-click ca-cert.pem -> Install to "Trusted Root Certification Authorities"');
  process.exit(0);
}

console.log('Generating CA certificate...');

const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();

cert.publicKey = keys.publicKey;
cert.serialNumber = '01';
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date();
cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 10);

const attrs = [
  { name: 'commonName', value: 'Qoder Proxy CA' },
  { name: 'organizationName', value: 'Qoder Proxy' },
  { name: 'countryName', value: 'CN' },
];
cert.setSubject(attrs);
cert.setIssuer(attrs);

cert.setExtensions([
  { name: 'basicConstraints', cA: true, critical: true },
  { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
  { name: 'subjectKeyIdentifier' },
]);

cert.sign(keys.privateKey, forge.md.sha256.create());

fs.writeFileSync(CA_KEY_PATH, forge.pki.privateKeyToPem(keys.privateKey), 'utf8');
fs.writeFileSync(CA_CERT_PATH, forge.pki.certificateToPem(cert), 'utf8');

console.log('CA certificate generated:');
console.log('  Cert:', CA_CERT_PATH);
console.log('  Key:', CA_KEY_PATH);
console.log('');
console.log('!!! Install CA cert to system trust store !!!');
console.log('  1. Double-click certs/ca-cert.pem');
console.log('  2. Install Certificate -> Local Machine');
console.log('  3. Place in "Trusted Root Certification Authorities"');