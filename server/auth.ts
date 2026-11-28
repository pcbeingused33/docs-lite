import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { parse, serialize } from "cookie";

/**
 * Stateless session: an HMAC-signed "userId.expiry" in an HttpOnly cookie.
 * Enough for seeded demo accounts; no session table to manage or expire.
 */
const COOKIE = "session";
const MAX_AGE_S = 60 * 60 * 24 * 7;

let secret = process.env.SESSION_SECRET;
if (!secret) {
  // Fine for local dev. In production set SESSION_SECRET (render.yaml generates one),
  // otherwise every restart signs everybody out.
  secret = randomBytes(32).toString("hex");
  if (process.env.NODE_ENV === "production") {
    console.warn("SESSION_SECRET is not set: sessions will not survive a restart.");
  }
}

const sign = (payload: string) => createHmac("sha256", secret!).update(payload).digest("base64url");

export function setSession(res: Response, userId: number) {
  const payload = `${userId}.${Math.floor(Date.now() / 1000) + MAX_AGE_S}`;
  res.setHeader(
    "Set-Cookie",
    serialize(COOKIE, `${payload}.${sign(payload)}`, {
      httpOnly: true,
      sameSite: "lax", // also the CSRF defence: cross-site POSTs do not carry the cookie
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: MAX_AGE_S,
    }),
  );
}

export function clearSession(res: Response) {
  res.setHeader("Set-Cookie", serialize(COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 }));
}

export function readSession(req: Request): number | null {
  const token = parse(req.headers.cookie ?? "")[COOKIE];
  if (!token) return null;
  const [id, exp, mac] = token.split(".");
  if (!id || !exp || !mac) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return Number(id);
}

export interface AuthedRequest extends Request {
  userId: number;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const userId = readSession(req);
  if (!userId) {
    res.status(401).json({ error: "Sign in to continue." });
    return;
  }
  (req as AuthedRequest).userId = userId;
  next();
}
