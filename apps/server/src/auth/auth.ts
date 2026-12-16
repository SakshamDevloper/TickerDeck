import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config.js";
import type { Store, UserRecord } from "../store/types.js";
import { UnauthorizedError } from "../utils/errors.js";

export const AUTH_COOKIE = "tickerdeck_token";
const TOKEN_TTL = "7d";

export interface AuthTokenPayload {
  sub: string;
  email: string;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signAuthToken(user: UserRecord, config: AppConfig): string {
  return jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, {
    expiresIn: TOKEN_TTL,
    issuer: "tickerdeck"
  });
}

export function verifyAuthToken(token: string, config: AppConfig): AuthTokenPayload {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { issuer: "tickerdeck" });
    if (
      typeof payload !== "object" ||
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string"
    ) {
      throw new Error("Invalid token payload");
    }
    return { sub: payload.sub, email: payload.email };
  } catch {
    throw new UnauthorizedError("Your session is invalid or has expired");
  }
}

export function setAuthCookie(res: Response, token: string, config: AppConfig): void {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/"
  });
}

export function clearAuthCookie(res: Response, config: AppConfig): void {
  res.clearCookie(AUTH_COOKIE, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: "lax",
    path: "/"
  });
}

export function extractTokenFromRequest(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) return authHeader.slice(7);
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  return cookies?.[AUTH_COOKIE];
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) result[key] = decodeURIComponent(value);
  }
  return result;
}

export function createAuthMiddleware(store: Store, config: AppConfig) {
  return async function requireAuth(
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const token = extractTokenFromRequest(req);
      if (!token) throw new UnauthorizedError();
      const payload = verifyAuthToken(token, config);
      const user = await store.findUserById(payload.sub);
      if (!user) throw new UnauthorizedError("Account not found");
      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}
