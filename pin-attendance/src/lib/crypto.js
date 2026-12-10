import crypto from "crypto";

function getKeyBuffer() {
  const secret =
    process.env.ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!secret) {
    throw new Error("Missing ENCRYPTION_KEY environment variable.");
  }

  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSecret(plainText) {
  const key = getKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(String(plainText), "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString(
    "hex"
  )}`;
}

export function decryptSecret(payload) {
  const parts = String(payload || "").split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted credential format.");
  }

  const [ivHex, tagHex, dataHex] = parts;
  const key = getKeyBuffer();
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]);

  return decrypted.toString("utf8");
}

export function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

export function generateOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(classId, email, otp) {
  const key = getKeyBuffer();
  return crypto
    .createHmac("sha256", key)
    .update(`${classId}:${normalizeEmail(email)}:${String(otp).trim()}`)
    .digest("hex");
}

export function verifyOtpHash(classId, email, otp, expectedHash) {
  const actual = Buffer.from(hashOtp(classId, email, otp), "hex");
  const expected = Buffer.from(String(expectedHash || ""), "hex");
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}