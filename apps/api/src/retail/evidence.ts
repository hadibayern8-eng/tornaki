import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { ApiError } from '../errors.js';

/**
 * Upload validation for verification evidence (docs/security/security-privacy.md: "Restrict
 * document type/size and quarantine unreviewed uploads"; docs/decisions/0011). The declared type
 * must match the file's own signature; nothing the client says about a file is trusted.
 */
export const EVIDENCE_MAX_BYTES = 5 * 1024 * 1024;

type EvidenceType = 'application/pdf' | 'image/jpeg' | 'image/png';

const SIGNATURES: Record<EvidenceType, number[]> = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46, 0x2d],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
};

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function sniff(bytes: Buffer): EvidenceType | null {
  for (const [type, signature] of Object.entries(SIGNATURES) as [EvidenceType, number[]][]) {
    if (bytes.length >= signature.length && signature.every((byte, index) => bytes[index] === byte))
      return type;
  }
  return null;
}

const invalid = (code: string, message: string) =>
  new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);

export function decodeEvidence(
  dataBase64: string,
  declared: EvidenceType,
): { bytes: Buffer; sha256: string } {
  if (dataBase64.length % 4 !== 0 || !BASE64.test(dataBase64))
    throw invalid('evidence_invalid', 'The file is not valid base64');
  const bytes = Buffer.from(dataBase64, 'base64');
  if (bytes.length === 0) throw invalid('evidence_invalid', 'The file is empty');
  if (bytes.length > EVIDENCE_MAX_BYTES) {
    throw new ApiError(HttpStatus.PAYLOAD_TOO_LARGE, 'evidence_too_large', 'Files are limited to 5 MB');
  }
  const actual = sniff(bytes);
  if (actual === null) throw invalid('evidence_type_unsupported', 'Upload a PDF, JPEG or PNG file');
  if (actual !== declared)
    throw invalid('evidence_type_mismatch', 'The file does not match its declared type');
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** Opaque, server-generated key: no filename, name or document number ever appears in it. */
export function evidenceKey(retailerId: string, caseId: string): string {
  return `evidence/${retailerId}/${caseId}/${randomUUID()}`;
}
