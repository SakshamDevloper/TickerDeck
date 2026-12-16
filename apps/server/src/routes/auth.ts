import { Router, type RequestHandler } from "express";
import type { AppContext } from "../context.js";
import {
  clearAuthCookie,
  createAuthMiddleware,
  hashPassword,
  setAuthCookie,
  signAuthToken,
  verifyPassword
} from "../auth/auth.js";
import { asyncHandler } from "../utils/async-handler.js";
import { ConflictError, UnauthorizedError } from "../utils/errors.js";
import { toApiUser } from "./instrument-resolver.js";
import { loginSchema, registerSchema } from "./schemas.js";

const DEMO_EMAIL = "demo@tickerdeck.local";
const DEMO_PASSWORD = "demo1234";

export function createAuthRouter(ctx: AppContext, authLimiter: RequestHandler): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(ctx.store, ctx.config);

  router.post(
    "/register",
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = registerSchema.parse(req.body);
      const existing = await ctx.store.findUserByEmail(body.email);
      if (existing) throw new ConflictError("An account with this email already exists");
      const passwordHash = await hashPassword(body.password);
      const user = await ctx.store.createUser(body.email, passwordHash);
      await ctx.store.getOrCreateDashboard(user.id, ctx.seedSymbols);
      const token = signAuthToken(user, ctx.config);
      setAuthCookie(res, token, ctx.config);
      res.status(201).json({ user: toApiUser(user) });
    })
  );

  router.post(
    "/login",
    authLimiter,
    asyncHandler(async (req, res) => {
      const body = loginSchema.parse(req.body);
      const user = await ctx.store.findUserByEmail(body.email);
      if (!user) throw new UnauthorizedError("Invalid email or password");
      const valid = await verifyPassword(body.password, user.passwordHash);
      if (!valid) throw new UnauthorizedError("Invalid email or password");
      await ctx.store.getOrCreateDashboard(user.id, ctx.seedSymbols);
      const token = signAuthToken(user, ctx.config);
      setAuthCookie(res, token, ctx.config);
      res.json({ user: toApiUser(user) });
    })
  );

  router.post(
    "/demo",
    authLimiter,
    asyncHandler(async (_req, res) => {
      let user = await ctx.store.findUserByEmail(DEMO_EMAIL);
      if (!user) {
        const passwordHash = await hashPassword(DEMO_PASSWORD);
        user = await ctx.store.createUser(DEMO_EMAIL, passwordHash);
      }
      await ctx.store.getOrCreateDashboard(user.id, ctx.seedSymbols);
      const token = signAuthToken(user, ctx.config);
      setAuthCookie(res, token, ctx.config);
      res.json({ user: toApiUser(user) });
    })
  );

  router.post("/logout", (req, res) => {
    clearAuthCookie(res, ctx.config);
    res.status(204).end();
  });

  router.get("/me", requireAuth, (req, res) => {
    if (!req.user) throw new UnauthorizedError();
    res.json({
      user: toApiUser(req.user),
      demo: ctx.config.provider === "demo"
    });
  });

  return router;
}
