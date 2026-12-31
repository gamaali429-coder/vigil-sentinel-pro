/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * AES-256-GCM encrypted identity vault (Section 3).
 *
 * Plaintext never reaches the database. Each record is sealed with its own
 * random 96-bit IV and authenticated with a GCM tag, so any later edit of a
 * stored field fails decryption instead of silently returning altered data.
 *
 * Key management: VAULT_KEY (64 hex chars = 32 bytes) from the environment. If
 * absent, a key is generated once into <output>/.vault_key with 0600 permissions
 * so a fresh install works, and the operator is told to move it into a secret
 * manager.
 */

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

let cachedKey: Buffer | null = null;
let keySource: "env" | "derived" = "env";

function loadKey(): Buffer {
  if (cachedKey) return cachedKey;

  const fromEnv = (process.env.VAULT_KEY || "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(fromEnv)) {
    cachedKey = Buffer.from(fromEnv, "hex");
    keySource = "env";
    return cachedKey;
  }

  // Never create a `.vault_key` file on disk. Use an ephemeral derivation only so
  // non-vault routes continue booting, and surface a loud advisory to run init-secrets.
  const fallback = (process.env.WORLD_SENTINEL_SECRET || "").trim() || randomBytes(32).toString("hex");
  cachedKey = scryptSync(fallback, "vigil-vault-ephemeral-salt", 32);
  keySource = "derived";
  return cachedKey;
}

export function vaultStatus(): { source: string; secure: boolean; advisory: string } {
  loadKey();
  if (keySource === "env") {
    return { source: "VAULT_KEY environment variable", secure: true, advisory: "" };
  }
  return {
    source: "ephemeral derived key (VAULT_KEY missing)",
    secure: false,
    advisory:
      "VAULT_KEY is not set in .env. Run `node scripts/init-secrets.mjs` to generate a persistent 64-hex VAULT_KEY before storing encrypted identities or API keys.",
  };
}

export interface Sealed {
  cipher: string;
  iv: string;
  tag: string;
  sha256: string;
}

export function seal(plaintext: string): Sealed {
  const key = loadKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    cipher: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    sha256: createHash("sha256").update(plaintext, "utf8").digest("hex"),
  };
}

export function open(sealed: { cipher: string; iv: string; tag: string }): string | null {
  try {
    const key = loadKey();
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(sealed.iv, "base64"));
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(sealed.cipher, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  } catch {
    // A wrong key, a modified ciphertext or a broken tag all land here. That is
    // the point of GCM: tampering fails closed rather than returning garbage.
    return null;
  }
}

export function verifyIntegrity(sealed: { cipher: string; iv: string; tag: string }, sha256: string): boolean {
  const plaintext = open(sealed);
  if (plaintext === null) return false;
  const actual = Buffer.from(createHash("sha256").update(plaintext, "utf8").digest("hex"));
  const expected = Buffer.from(sha256);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/* ------------------------------------------------------------------ */
/* Profile schema                                                      */
/* ------------------------------------------------------------------ */

export interface VaultProfile {
  fullName?: string;
  externalId?: string;
  nationality?: string;
  role?: string;
  email?: string;
  phone?: string;
  seatId?: string;
  cnic?: string;
  passport?: string;
  dateOfBirth?: string;
  address?: string;
  organisation?: string;
  department?: string;
  attributes?: Record<string, string>;
}

export function sealProfile(profile: VaultProfile): Sealed {
  return seal(JSON.stringify(profile));
}

export function openProfile(sealed: { cipher: string; iv: string; tag: string }): VaultProfile | null {
  const plaintext = open(sealed);
  if (plaintext === null) return null;
  try {
    return JSON.parse(plaintext) as VaultProfile;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Smart importer field mapping                                        */
/* ------------------------------------------------------------------ */

const FIELD_ALIASES: Record<keyof VaultProfile, string[]> = {
  fullName: ["name", "full name", "fullname", "student name", "employee name", "person", "applicant"],
  externalId: ["id", "student id", "employee id", "roll no", "roll number", "code", "ref", "reference"],
  nationality: ["nationality", "country", "citizenship"],
  role: ["role", "designation", "class", "position", "title", "type"],
  email: ["email", "e-mail", "mail", "email address"],
  phone: ["phone", "mobile", "contact", "cell", "telephone"],
  seatId: ["seat", "seat id", "desk", "chair", "station"],
  cnic: ["cnic", "national id", "nic", "id card", "identity card", "nicop"],
  passport: ["passport", "passport no", "passport number"],
  dateOfBirth: ["dob", "date of birth", "birth", "birthday"],
  address: ["address", "city", "location"],
  organisation: ["organisation", "organization", "company", "school", "university", "institution"],
  department: ["department", "faculty", "team", "section", "branch"],
  attributes: [],
};

/**
 * Maps a CSV/JSON record onto the vault schema using the alias table, so any
 * school, hospital or factory roster imports without a custom parser.
 */
export function mapRecord(record: Record<string, unknown>): VaultProfile {
  const normalised: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    normalised[key.trim().toLowerCase().replace(/[_]+/g, " ")] = value;
  }

  const profile: VaultProfile = {};
  const consumed = new Set<string>();

  for (const [field, aliases] of Object.entries(FIELD_ALIASES) as [keyof VaultProfile, string[]][]) {
    for (const alias of aliases) {
      if (alias in normalised && normalised[alias] !== undefined && normalised[alias] !== "") {
        (profile as Record<string, unknown>)[field] = String(normalised[alias]).trim();
        consumed.add(alias);
        break;
      }
    }
  }

  const extra: Record<string, string> = {};
  for (const [key, value] of Object.entries(normalised)) {
    if (!consumed.has(key) && value !== undefined && value !== "") {
      extra[key] = String(value).slice(0, 200);
    }
  }
  if (Object.keys(extra).length) profile.attributes = extra;

  return profile;
}

/** Minimal, dependency-free CSV parser that handles quoted fields. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let current: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      current.push(field);
      field = "";
    } else if (char === "\n") {
      current.push(field);
      rows.push(current);
      current = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (field.length || current.length) {
    current.push(field);
    rows.push(current);
  }

  const clean = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (clean.length < 2) return [];
  const headers = clean[0]!.map((header) => header.trim());
  return clean.slice(1).map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = (row[index] ?? "").trim();
    });
    return record;
  });
}
