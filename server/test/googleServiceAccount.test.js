const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const {
  normalizePrivateKey,
  parseServiceAccountCredentials,
  resolveServiceAccountCredentials,
  validatePrivateKey
} = require('../src/utils/googleServiceAccount');

const privateKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
}).privateKey;

test('normalizes quoted private keys with escaped Windows newlines', () => {
  const escapedWindowsNewlines = privateKey.replace(/\n/g, '\\r\\n');
  assert.equal(normalizePrivateKey(`"${escapedWindowsNewlines}"`), privateKey.trim());
});

test('normalizes a Base64-encoded PEM private key', () => {
  const encoded = Buffer.from(privateKey).toString('base64');
  assert.equal(validatePrivateKey(encoded), privateKey.trim());
});

test('parses raw and Base64-encoded service-account JSON', () => {
  const json = JSON.stringify({
    type: 'service_account',
    client_email: 'backup@example.iam.gserviceaccount.com',
    private_key: privateKey
  });

  for (const value of [json, Buffer.from(json).toString('base64')]) {
    const credentials = parseServiceAccountCredentials(value);
    assert.equal(credentials.client_email, 'backup@example.iam.gserviceaccount.com');
    assert.equal(credentials.private_key, privateKey.trim());
  }
});

test('rejects invalid private keys with a safe configuration message', () => {
  assert.throws(
    () => validatePrivateKey('not-a-private-key'),
    /complete private_key from the downloaded service-account JSON/
  );
});

test('validates separate credentials when falling back from invalid service-account JSON', () => {
  assert.throws(
    () => resolveServiceAccountCredentials({
      encodedCredentials: 'not valid service-account JSON',
      serviceAccountEmail: 'backup@example.iam.gserviceaccount.com',
      serviceAccountPrivateKey: 'not-a-private-key'
    }),
    /complete private_key from the downloaded service-account JSON/
  );
});

test('uses valid separate credentials when falling back from invalid service-account JSON', () => {
  const credentials = resolveServiceAccountCredentials({
    encodedCredentials: 'not valid service-account JSON',
    serviceAccountEmail: 'backup@example.iam.gserviceaccount.com',
    serviceAccountPrivateKey: privateKey
  });

  assert.equal(credentials.client_email, 'backup@example.iam.gserviceaccount.com');
  assert.equal(credentials.private_key, privateKey.trim());
});
