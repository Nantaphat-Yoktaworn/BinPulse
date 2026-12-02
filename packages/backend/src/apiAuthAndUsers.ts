import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import type { AuthUser, UserRole } from '@binpulse/shared';
import { pool } from './db.js';
import { assertSiteAccess, extractBearerUser, requireRoles, signAuthToken } from './auth.js';
import { mapSiteRow } from './mappers.js';

export async function loadAuthUserById(userId: string): Promise<AuthUser | null> {
  const userRes = await pool.query(
    `SELECT id, email, full_name, role, assigned_truck_id, is_active FROM users WHERE id = $1`,
    [userId]
  );
  if (userRes.rowCount === 0 || !userRes.rows[0].is_active) return null;
  const u = userRes.rows[0];
  const sitesRes = await pool.query<{ site_id: string }>(
    `SELECT site_id FROM user_sites WHERE user_id = $1`,
    [userId]
  );
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    role: u.role as UserRole,
    assignedSiteIds: sitesRes.rows.map((r) => r.site_id),
    assignedTruckId: u.assigned_truck_id ?? null,
  };
}

export async function registerAuthAndUserRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as {
      email?: string;
      password?: string;
      appType?: 'dashboard' | 'collector';
    };
    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? '';

    if (!email || !password) {
      return reply.code(400).send({ error: 'MISSING_CREDENTIALS', message: 'Email and password are required' });
    }

    const res = await pool.query(
      `SELECT id, email, password_hash, full_name, role, assigned_truck_id, is_active
       FROM users WHERE LOWER(email) = $1`,
      [email]
    );
    if (res.rowCount === 0 || !res.rows[0].is_active) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }
    const u = res.rows[0];
    const valid = await bcrypt.compare(password, u.password_hash);
    if (!valid) {
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password' });
    }

    if (body.appType === 'dashboard' && u.role === 'COLLECTOR') {
      return reply.code(403).send({
        error: 'USE_COLLECTOR_PWA',
        message: 'Collector accounts must sign in via the Collector Mobile PWA (:4522)',
      });
    }
    if (body.appType === 'collector' && u.role !== 'COLLECTOR') {
      return reply.code(403).send({
        error: 'COLLECTOR_ONLY',
        message: 'Only Field Collector accounts sign in to the Mobile Driver App. Please use the Web Dashboard (:4520).',
      });
    }

    const siteAssignRes = await pool.query<{ site_id: string }>(
      `SELECT site_id FROM user_sites WHERE user_id = $1`,
      [u.id]
    );
    const assignedSiteIds = siteAssignRes.rows.map((r) => r.site_id);

    const authUser: AuthUser = {
      id: u.id,
      email: u.email,
      fullName: u.full_name,
      role: u.role as UserRole,
      assignedSiteIds,
      assignedTruckId: u.assigned_truck_id ?? null,
    };

    const sitesQuery =
      authUser.role === 'SUPER_ADMIN'
        ? await pool.query(`SELECT * FROM sites ORDER BY created_at ASC`)
        : assignedSiteIds.length > 0
        ? await pool.query(`SELECT * FROM sites WHERE id = ANY($1::uuid[]) ORDER BY created_at ASC`, [assignedSiteIds])
        : { rows: [] };

    const token = signAuthToken(authUser);
    return {
      token,
      user: authUser,
      sites: sitesQuery.rows.map(mapSiteRow),
    };
  });

  app.get('/api/auth/me', async (req, reply) => {
    const tokenUser = extractBearerUser(req, reply);
    if (!tokenUser) return;
    const freshUser = await loadAuthUserById(tokenUser.id);
    if (!freshUser) {
      return reply.code(401).send({ error: 'USER_NOT_FOUND', message: 'Account no longer active' });
    }
    const sitesQuery =
      freshUser.role === 'SUPER_ADMIN'
        ? await pool.query(`SELECT * FROM sites ORDER BY created_at ASC`)
        : freshUser.assignedSiteIds.length > 0
        ? await pool.query(`SELECT * FROM sites WHERE id = ANY($1::uuid[]) ORDER BY created_at ASC`, [
            freshUser.assignedSiteIds,
          ])
        : { rows: [] };

    return {
      user: freshUser,
      sites: sitesQuery.rows.map(mapSiteRow),
    };
  });

  // List users assigned to a site (SUPER_ADMIN, SITE_ADMIN, or SITE_OPERATOR reading collectors)
  app.get('/api/sites/:siteId/users', async (req, reply) => {
    const user = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN', 'SITE_OPERATOR']);
    if (!user) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(user, siteId, reply)) return;

    const res = await pool.query(
      `SELECT u.id, u.email, u.full_name, u.role, u.assigned_truck_id, u.is_active, u.created_at,
              t.name AS truck_name
       FROM users u
       JOIN user_sites us ON us.user_id = u.id
       LEFT JOIN trucks t ON t.id = u.assigned_truck_id
       WHERE us.site_id = $1
       ORDER BY u.role ASC, u.full_name ASC`,
      [siteId]
    );

    return {
      users: res.rows.map((r) => ({
        id: r.id,
        email: r.email,
        fullName: r.full_name,
        role: r.role as UserRole,
        assignedTruckId: r.assigned_truck_id ?? null,
        truckName: r.truck_name ?? null,
        isActive: Boolean(r.is_active),
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  });

  // Create user in a site:
  // - SUPER_ADMIN can create SITE_ADMIN, SITE_OPERATOR, COLLECTOR
  // - SITE_ADMIN can create ONLY SITE_OPERATOR and COLLECTOR within their assigned site
  app.post('/api/sites/:siteId/users', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId } = req.params as { siteId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;

    const body = (req.body ?? {}) as {
      email?: string;
      password?: string;
      fullName?: string;
      role?: UserRole;
      assignedTruckId?: string | null;
    };

    const email = (body.email ?? '').trim().toLowerCase();
    const password = body.password ?? 'password123';
    const fullName = (body.fullName ?? '').trim();
    const targetRole = body.role ?? 'SITE_OPERATOR';

    if (!email || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return reply.code(400).send({ error: 'VALIDATION_ERROR', message: 'Valid email and Full Name are required' });
    }

    if (actor.role === 'SITE_ADMIN' && !['SITE_OPERATOR', 'COLLECTOR'].includes(targetRole)) {
      return reply.code(403).send({
        error: 'FORBIDDEN_ROLE_CREATION',
        message: 'Site Admins can only create SITE_OPERATOR and COLLECTOR accounts',
      });
    }
    if (!['SITE_ADMIN', 'SITE_OPERATOR', 'COLLECTOR'].includes(targetRole)) {
      return reply.code(400).send({ error: 'INVALID_ROLE', message: 'Invalid tenant user role' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query(`SELECT id, role FROM users WHERE LOWER(email) = $1`, [email]);
      let createdUserId: string;

      if ((existing.rowCount ?? 0) > 0) {
        if (actor.role !== 'SUPER_ADMIN') {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'EMAIL_EXISTS', message: 'A user with this email already exists' });
        }
        createdUserId = existing.rows[0].id;
      } else {
        const ins = await client.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, full_name, role, assigned_truck_id)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [email, passwordHash, fullName, targetRole, body.assignedTruckId || null]
        );
        createdUserId = ins.rows[0].id;
      }

      await client.query(
        `INSERT INTO user_sites (user_id, site_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [createdUserId, siteId]
      );
      await client.query('COMMIT');
      return reply.code(201).send({ id: createdUserId, email, fullName, role: targetRole });
    } catch (err: any) {
      await client.query('ROLLBACK');
      return reply.code(400).send({ error: 'USER_CREATE_FAILED', message: err.message });
    } finally {
      client.release();
    }
  });

  app.delete('/api/sites/:siteId/users/:userId', async (req, reply) => {
    const actor = requireRoles(req, reply, ['SUPER_ADMIN', 'SITE_ADMIN']);
    if (!actor) return;
    const { siteId, userId } = req.params as { siteId: string; userId: string };
    if (!assertSiteAccess(actor, siteId, reply)) return;
    if (userId === actor.id) {
      return reply.code(400).send({ error: 'CANNOT_DELETE_SELF', message: 'You cannot remove your own active account' });
    }

    const targetRes = await pool.query(`SELECT role FROM users WHERE id = $1`, [userId]);
    if (targetRes.rowCount === 0) {
      return reply.code(404).send({ error: 'NOT_FOUND', message: 'User not found' });
    }
    const targetRole = targetRes.rows[0].role as UserRole;
    if (actor.role === 'SITE_ADMIN' && !['SITE_OPERATOR', 'COLLECTOR'].includes(targetRole)) {
      return reply.code(403).send({
        error: 'FORBIDDEN',
        message: 'Site Admins cannot remove Super Admin or Site Admin accounts',
      });
    }

    await pool.query(`DELETE FROM user_sites WHERE user_id = $1 AND site_id = $2`, [userId, siteId]);
    const rem = await pool.query(`SELECT COUNT(*)::int AS cnt FROM user_sites WHERE user_id = $1`, [userId]);
    if ((rem.rows[0]?.cnt ?? 0) === 0 && targetRole !== 'SUPER_ADMIN') {
      await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    }
    return { ok: true };
  });
}
