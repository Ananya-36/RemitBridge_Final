import { createHash } from 'node:crypto';
import nacl from 'tweetnacl';
import type { CompliancePassport, OrgIdentity, OrgMSP } from './types.js';

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    '{' +
    keys
      .filter((k) => obj[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',') +
    '}'
  );
}

export function generateEd25519Keypair(seedLabel?: string): {
  publicKeyBase64: string;
  privateKeyBase64: string;
} {
  const pair = seedLabel
    ? nacl.sign.keyPair.fromSeed(
        createHash('sha256').update(`remitbridge:${seedLabel}`).digest(),
      )
    : nacl.sign.keyPair();
  return {
    publicKeyBase64: Buffer.from(pair.publicKey).toString('base64'),
    privateKeyBase64: Buffer.from(pair.secretKey).toString('base64'),
  };
}

export function createDefaultOrgIdentities(): Record<OrgMSP, OrgIdentity> {
  const senderKeys = generateEd25519Keypair('SenderBankMSP-v1');
  const indiaKeys = generateEd25519Keypair('IndiaBankMSP-v1');
  const fxKeys = generateEd25519Keypair('FxProviderMSP-v1');
  const regKeys = generateEd25519Keypair('RegulatorObserverMSP-v1');

  return {
    SenderBankMSP: {
      mspId: 'SenderBankMSP',
      displayName: 'Emirates Remit Bank (UAE)',
      role: 'Overseas Originating Bank',
      publicKeyBase64: senderKeys.publicKeyBase64,
      privateKeyBase64: senderKeys.privateKeyBase64,
    },
    IndiaBankMSP: {
      mspId: 'IndiaBankMSP',
      displayName: 'BharatPay Settlement Bank (India)',
      role: 'Beneficiary Bank / NPCI PSP',
      publicKeyBase64: indiaKeys.publicKeyBase64,
      privateKeyBase64: indiaKeys.privateKeyBase64,
    },
    FxProviderMSP: {
      mspId: 'FxProviderMSP',
      displayName: 'GulfRupee Liquidity Desk',
      role: 'FX Liquidity Provider',
      publicKeyBase64: fxKeys.publicKeyBase64,
      privateKeyBase64: fxKeys.privateKeyBase64,
    },
    RegulatorObserverMSP: {
      mspId: 'RegulatorObserverMSP',
      displayName: 'Corridor Supervisory Node',
      role: 'Read-Only Regulator Observer',
      publicKeyBase64: regKeys.publicKeyBase64,
      privateKeyBase64: regKeys.privateKeyBase64,
    },
  };
}

export function passportSigningPayload(
  passport: Omit<CompliancePassport, 'signature' | 'reuseCount'>,
): string {
  return [
    passport.passportId,
    passport.senderSubjectHash,
    passport.issuerOrg,
    passport.result,
    passport.riskTier,
    String(passport.issuedAt),
    String(passport.expiresAt),
    passport.payloadHash,
  ].join('|');
}

export function signPassport(
  passport: Omit<CompliancePassport, 'signature' | 'reuseCount'>,
  privateKeyBase64: string,
): string {
  const msg = Buffer.from(passportSigningPayload(passport), 'utf8');
  const secretKey = new Uint8Array(Buffer.from(privateKeyBase64, 'base64'));
  const sig = nacl.sign.detached(new Uint8Array(msg), secretKey);
  return Buffer.from(sig).toString('base64');
}

export function verifyPassportSignature(
  passport: Omit<CompliancePassport, 'reuseCount'>,
  publicKeyBase64: string,
): boolean {
  try {
    const msg = Buffer.from(passportSigningPayload(passport), 'utf8');
    const sigBytes = Buffer.from(passport.signature, 'base64');
    const pubBytes = Buffer.from(publicKeyBase64, 'base64');
    if (sigBytes.length !== nacl.sign.signatureLength || pubBytes.length !== nacl.sign.publicKeyLength) {
      return false;
    }
    return nacl.sign.detached.verify(
      new Uint8Array(msg),
      new Uint8Array(sigBytes),
      new Uint8Array(pubBytes),
    );
  } catch {
    return false;
  }
}
