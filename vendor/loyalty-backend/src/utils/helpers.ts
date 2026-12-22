import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import bs58 from "bs58";

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function sha256Bytes(input: string | Buffer): number[] {
  return Array.from(createHash("sha256").update(input).digest());
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}

export function randomNonce(): string {
  return randomBytes(16).toString("hex");
}

export function generateInviteCode(): string {
  return bs58.encode(randomBytes(6)).slice(0, 8).toUpperCase();
}

export function safeJsonParse<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function uniqueId(prefix = ""): string {
  return `${prefix}${randomUUID().replaceAll("-", "").slice(0, 16)}`;
}

export function hashPhone(phone: string, secret: string): string {
  return createHmac("sha256", secret || "dev-phone-secret").update(phone).digest("hex");
}

export function maskPhone(phone: string): string {
  if (!phone || phone.length < 7) return phone;
  return phone.slice(0, 3) + "****" + phone.slice(-4);
}
