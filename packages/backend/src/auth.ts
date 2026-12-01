import type { FastifyReply, FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import type { AuthUser, UserRole } from '@binpulse/shared';

export const JWT_SECRET = process.env.JWT_SECRET ?? 'binpulse-ce452-super-secret-jwt-key-2026';

export interface JwtTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  role: UserRole;
  assignedSiteIds: string[];
  assignedTruckId?: string | null;
}

export function signAuthToken(user: AuthUser): string {
  const payload: JwtTokenPayload = {
    sub: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    assignedSiteIds: user.assignedSiteIds,
    assignedTruckId: user.assignedTruckId ?? null,
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '7d' });
}

export function verifyAuthToken(token: string): AuthUser {
  const decoded = jwt.verify(token, JWT_SECRET) as JwtTokenPayload;
  return {
    id: decoded.sub,
    email: decoded.email,
    fullName: decoded.fullName,
    role: decoded.role,
    assignedSiteIds: decoded.assignedSiteIds ?? [],
    assignedTruckId: decoded.assignedTruckId ?? null,
  };
}

export function extractBearerUser(req: FastifyRequest, reply: FastifyReply): AuthUser | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Missing Bearer authentication token' });
    return null;
  }
  try {
    return verifyAuthToken(authHeader.slice(7));
  } catch {
    reply.code(401).send({ error: 'INVALID_TOKEN', message: 'Expired or invalid JWT token' });
    return null;
  }
}

export function requireRoles(
  req: FastifyRequest,
  reply: FastifyReply,
  allowedRoles: UserRole[]
): AuthUser | null {
  const user = extractBearerUser(req, reply);
  if (!user) return null;
  if (!allowedRoles.includes(user.role)) {
    reply.code(403).send({
      error: 'FORBIDDEN_ROLE',
      message: `Role ${user.role} is not permitted for this operation`,
    });
    return null;
  }
  return user;
}

export function assertSiteAccess(user: AuthUser, siteId: string, reply: FastifyReply): boolean {
  if (user.role === 'SUPER_ADMIN') return true;
  if (!user.assignedSiteIds.includes(siteId)) {
    reply.code(403).send({
      error: 'FORBIDDEN_TENANT',
      message: 'Strict Tenant Isolation: You do not have access to this site',
    });
    return false;
  }
  return true;
}
