import { join } from "node:path";

/**
 * Helpers for reconstructing the original on-device filesystem from backup
 * coordinates. No assumptions are hardcoded per-app; everything derives from the
 * domain string and the relative path stored in Manifest.db.
 */

/** App-scoped domain prefixes that carry a bundle identifier after the first "-". */
const APP_DOMAIN_PREFIXES = ["AppDomainGroup-", "AppDomainPlugin-", "AppDomain-"] as const;

export interface ParsedDomain {
  /** Raw domain string, e.g. "AppDomain-com.airbnb.app". */
  raw: string;
  /** Domain family, e.g. "AppDomain", "HomeDomain", "CameraRollDomain". */
  family: string;
  /** Bundle identifier when the domain is app-scoped, else undefined. */
  bundleId?: string;
}

export function parseDomain(domain: string): ParsedDomain {
  for (const prefix of APP_DOMAIN_PREFIXES) {
    if (domain.startsWith(prefix)) {
      return {
        raw: domain,
        family: prefix.slice(0, -1),
        bundleId: domain.slice(prefix.length),
      };
    }
  }
  return { raw: domain, family: domain };
}

/**
 * Absolute path of an encrypted blob inside the backup, given its fileID.
 * Blobs are sharded by the first two hex characters of the fileID.
 */
export function blobPath(backupRoot: string, fileID: string): string {
  return join(backupRoot, fileID.slice(0, 2), fileID);
}

/**
 * A human-meaningful reconstructed path, e.g.
 * "AppDomain-com.airbnb.app/Documents/store.sqlite".
 */
export function reconstructedPath(domain: string, relativePath: string): string {
  return relativePath ? `${domain}/${relativePath}` : domain;
}
