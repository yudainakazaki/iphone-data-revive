import { pbkdf2Sync } from "node:crypto";
import { aesKeyUnwrap } from "./aesUnwrap.js";
import { createLogger, type Logger } from "../logger.js";

/**
 * Parser + unlocker for the iOS backup keybag found in
 * `Manifest.plist -> BackupKeyBag`.
 *
 * The keybag is a flat TLV stream: repeated [4-byte ASCII tag][4-byte BE length][value].
 * Integer-valued tags (length 4) are decoded as 32-bit big-endian numbers.
 *
 * Top-level attributes (VERS, TYPE, HMCK, SALT, ITER, and the iOS 10.2
 * double-protection fields DPWT/DPIC/DPSL) describe how the passphrase is turned
 * into the key-encryption key. After the header, each protection class is a block
 * beginning with a UUID tag followed by CLAS/WRAP/WPKY/KTYP.
 */

const WRAP_PASSPHRASE = 2;

const CLASSKEY_TAGS = new Set(["CLAS", "WRAP", "WPKY", "KTYP", "PBKY"]);

interface ClassKey {
  clas: number;
  wrap: number;
  /** Wrapped class key (present for passphrase-protected classes). */
  wpky?: Buffer;
  /** Unwrapped class key, populated by {@link Keybag.unlockWithPassphrase}. */
  key?: Buffer;
}

export class WrongPasswordError extends Error {
  constructor() {
    super("Backup password is incorrect: no protection-class key could be unwrapped.");
    this.name = "WrongPasswordError";
  }
}

export class Keybag {
  private readonly attrs = new Map<string, number | Buffer>();
  private readonly classKeys = new Map<number, ClassKey>();
  private uuid?: Buffer;
  private wrap?: number;
  private unlocked = false;

  private constructor(private readonly log: Logger) {}

  static parse(blob: Buffer, log: Logger = createLogger("crypto:keybag")): Keybag {
    const kb = new Keybag(log);
    let current: ClassKey | undefined;
    let offset = 0;

    while (offset + 8 <= blob.length) {
      const tag = blob.toString("ascii", offset, offset + 4);
      const length = blob.readUInt32BE(offset + 4);
      const valueStart = offset + 8;
      const value = blob.subarray(valueStart, valueStart + length);
      offset = valueStart + length;

      const asInt = length === 4 ? value.readUInt32BE(0) : undefined;

      if (tag === "UUID" && kb.uuid === undefined) {
        kb.uuid = Buffer.from(value);
      } else if (tag === "WRAP" && kb.wrap === undefined) {
        kb.wrap = asInt;
      } else if (tag === "UUID") {
        // Start of a new protection-class block.
        if (current) kb.commitClassKey(current);
        current = { clas: -1, wrap: 0 };
      } else if (CLASSKEY_TAGS.has(tag)) {
        if (!current) current = { clas: -1, wrap: 0 };
        if (tag === "CLAS") current.clas = asInt ?? -1;
        else if (tag === "WRAP") current.wrap = asInt ?? 0;
        else if (tag === "KTYP") {
          /* key type — unused for unwrap */
        } else if (tag === "WPKY") current.wpky = Buffer.from(value);
      } else {
        kb.attrs.set(tag, asInt ?? Buffer.from(value));
      }
    }
    if (current) kb.commitClassKey(current);

    log.debug("Parsed keybag", {
      type: kb.attrs.get("TYPE"),
      version: kb.attrs.get("VERS"),
      classKeys: kb.classKeys.size,
      doubleProtection: kb.attrs.has("DPSL"),
    });
    return kb;
  }

  private commitClassKey(ck: ClassKey): void {
    if (ck.clas >= 0) this.classKeys.set(ck.clas, ck);
  }

  private attrBuffer(tag: string): Buffer {
    const v = this.attrs.get(tag);
    if (!Buffer.isBuffer(v)) throw new Error(`Keybag missing buffer attribute ${tag}`);
    return v;
  }

  private attrInt(tag: string): number {
    const v = this.attrs.get(tag);
    if (typeof v !== "number") throw new Error(`Keybag missing integer attribute ${tag}`);
    return v;
  }

  /**
   * Derive the passphrase key and unwrap every passphrase-protected class key.
   * Implements the iOS 10.2+ double PBKDF2 (SHA-256 over DPSL, then SHA-1 over SALT).
   */
  unlockWithPassphrase(passphrase: string): void {
    const pw = Buffer.from(passphrase, "utf-8");

    let stage1 = pw;
    if (this.attrs.has("DPSL") && this.attrs.has("DPIC")) {
      const dpsl = this.attrBuffer("DPSL");
      const dpic = this.attrInt("DPIC");
      stage1 = pbkdf2Sync(pw, dpsl, dpic, 32, "sha256");
      this.log.debug("Applied double-protection PBKDF2-SHA256", { iterations: dpic });
    }

    const salt = this.attrBuffer("SALT");
    const iter = this.attrInt("ITER");
    const passphraseKey = pbkdf2Sync(stage1, salt, iter, 32, "sha1");
    this.log.debug("Derived passphrase key via PBKDF2-SHA1", { iterations: iter });

    let unwrapped = 0;
    for (const ck of this.classKeys.values()) {
      if (!ck.wpky) continue;
      if ((ck.wrap & WRAP_PASSPHRASE) === 0) continue;
      try {
        ck.key = aesKeyUnwrap(passphraseKey, ck.wpky);
        unwrapped++;
      } catch {
        // A single failure here means the derived key is wrong -> wrong password.
        throw new WrongPasswordError();
      }
    }

    if (unwrapped === 0) throw new WrongPasswordError();
    this.unlocked = true;
    this.log.info("Keybag unlocked", { protectionClassesUnwrapped: unwrapped });
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  /**
   * Unwrap a persistent (per-file or manifest) key for the given protection class.
   * @param protectionClass numeric protection class
   * @param persistentKey   40-byte wrapped key
   */
  unwrapKeyForClass(protectionClass: number, persistentKey: Buffer): Buffer {
    if (!this.unlocked) throw new Error("Keybag is locked; call unlockWithPassphrase first.");
    const ck = this.classKeys.get(protectionClass);
    if (!ck?.key) {
      throw new Error(`No unlocked class key for protection class ${protectionClass}`);
    }
    if (persistentKey.length !== 0x28) {
      throw new Error(`Unexpected wrapped key length ${persistentKey.length} (expected 40)`);
    }
    return aesKeyUnwrap(ck.key, persistentKey);
  }
}
