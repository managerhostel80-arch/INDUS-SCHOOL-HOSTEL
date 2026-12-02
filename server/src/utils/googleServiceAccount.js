const crypto = require('crypto');

const invalidCredentialsMessage = 'GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 must contain valid service-account JSON or its Base64-encoded form.';
const invalidPrivateKeyMessage = 'The Google service-account private key is invalid. Use the complete private_key from the downloaded service-account JSON, including its BEGIN/END lines, or set GOOGLE_SERVICE_ACCOUNT_JSON_BASE64 to the full service-account JSON.';

const decodeBase64 = value => {
  const base64Value = value.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64Value) || base64Value.replace(/=+$/, '').length % 4 === 1) {
    return null;
  }

  const decodedValue = Buffer.from(base64Value, 'base64');
  const canonicalBase64 = decodedValue.toString('base64').replace(/=+$/, '');
  if (canonicalBase64 !== base64Value.replace(/=+$/, '')) {
    return null;
  }

  return decodedValue;
};

const normalizePrivateKey = value => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(invalidPrivateKeyMessage);
  }

  let privateKey = value.replace(/^\uFEFF/, '').trim();
  if (
    (privateKey.startsWith('"') && privateKey.endsWith('"')) ||
    (privateKey.startsWith("'") && privateKey.endsWith("'"))
  ) {
    privateKey = privateKey.slice(1, -1).trim();
  }

  privateKey = privateKey
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\r\n?/g, '\n');

  if (!privateKey.includes('-----BEGIN')) {
    const decodedValue = decodeBase64(privateKey);
    const decodedKey = decodedValue?.toString('utf8').trim();
    if (decodedKey?.startsWith('-----BEGIN') && decodedKey.includes('PRIVATE KEY-----')) {
      privateKey = decodedKey;
    }
  }

  return privateKey.trim();
};

const validatePrivateKey = value => {
  const privateKey = normalizePrivateKey(value);
  try {
    crypto.createPrivateKey(privateKey);
  } catch {
    throw new Error(invalidPrivateKeyMessage);
  }
  return privateKey;
};

const parseServiceAccountCredentials = value => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(invalidCredentialsMessage);
  }

  const credentialsValue = value.replace(/^\uFEFF/, '').trim();
  let credentials;

  if (credentialsValue.startsWith('{')) {
    try {
      credentials = JSON.parse(credentialsValue);
    } catch {
      throw new Error(invalidCredentialsMessage);
    }
  } else {
    const decodedValue = decodeBase64(credentialsValue);
    if (!decodedValue) throw new Error(invalidCredentialsMessage);
    try {
      credentials = JSON.parse(decodedValue.toString('utf8'));
    } catch {
      throw new Error(invalidCredentialsMessage);
    }
  }

  if (
    !credentials ||
    typeof credentials !== 'object' ||
    typeof credentials.client_email !== 'string' ||
    typeof credentials.private_key !== 'string'
  ) {
    throw new Error('The Google Drive service-account JSON must include client_email and private_key.');
  }

  return {
    ...credentials,
    private_key: validatePrivateKey(credentials.private_key)
  };
};

module.exports = {
  normalizePrivateKey,
  parseServiceAccountCredentials,
  validatePrivateKey
};
