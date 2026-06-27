import { createDecipheriv } from "node:crypto";

/**
 * RFC 3394 AES Key Unwrap.
 *
 * Apple wraps every protection-class key (and the ManifestKey / per-file keys)
 * using the AES Key Wrap algorithm. Node's `crypto` does expose an `aes256-wrap`
 * cipher, but its availability and IV handling differ across OpenSSL builds, so
 * we implement the algorithm explicitly on top of a single-block AES-ECB
 * decryption. This keeps behaviour identical everywhere and easy to audit.
 *
 * @param kek      Key-encryption key (the unwrapped protection-class key).
 * @param wrapped  The wrapped key (n+1 blocks of 8 bytes; 40 bytes for a 32-byte key).
 * @returns        The unwrapped key bytes, or throws if the integrity check fails.
 */
export function aesKeyUnwrap(kek: Buffer, wrapped: Buffer): Buffer {
  if (wrapped.length % 8 !== 0 || wrapped.length < 16) {
    throw new Error(`aesKeyUnwrap: invalid wrapped length ${wrapped.length}`);
  }

  const n = wrapped.length / 8 - 1;

  // A = C[0]
  let a = Buffer.from(wrapped.subarray(0, 8));
  // R[1..n] = C[1..n]
  const r: Buffer[] = [];
  for (let i = 1; i <= n; i++) {
    r.push(Buffer.from(wrapped.subarray(i * 8, i * 8 + 8)));
  }

  const algo = kek.length === 32 ? "aes-256-ecb" : kek.length === 16 ? "aes-128-ecb" : null;
  if (!algo) throw new Error(`aesKeyUnwrap: unsupported KEK length ${kek.length}`);

  const aesDecryptBlock = (block: Buffer): Buffer => {
    const decipher = createDecipheriv(algo, kek, null);
    decipher.setAutoPadding(false);
    return Buffer.concat([decipher.update(block), decipher.final()]);
  };

  for (let j = 5; j >= 0; j--) {
    for (let i = n; i >= 1; i--) {
      // t = (n * j) + i, XORed into the low bytes of A (big-endian 64-bit counter).
      const t = BigInt(n * j + i);
      const aWithT = Buffer.from(a);
      const tBuf = Buffer.alloc(8);
      tBuf.writeBigUInt64BE(t);
      for (let k = 0; k < 8; k++) {
        aWithT[k] = (aWithT[k] as number) ^ (tBuf[k] as number);
      }

      const block = Buffer.concat([aWithT, r[i - 1] as Buffer]);
      const b = aesDecryptBlock(block);
      a = Buffer.from(b.subarray(0, 8));
      r[i - 1] = Buffer.from(b.subarray(8, 16));
    }
  }

  // Integrity check: A must equal the default IV 0xA6A6A6A6A6A6A6A6.
  const expectedIv = Buffer.from("a6a6a6a6a6a6a6a6", "hex");
  if (!a.equals(expectedIv)) {
    throw new Error(
      "aesKeyUnwrap: integrity check failed (wrong key-encryption key / wrong password)",
    );
  }

  return Buffer.concat(r);
}
