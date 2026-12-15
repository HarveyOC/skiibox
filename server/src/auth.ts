import type { AuthUser } from '@skiibox/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { type Jellyfin, JellyfinError } from './jellyfin.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser;
    jellyfinToken: string;
  }
}

const CACHE_MS = 5 * 60 * 1000;

/** Validates Jellyfin access tokens sent as "Authorization: Bearer <token>". */
export class Auth {
  private cache = new Map<string, { user: AuthUser; exp: number }>();

  constructor(private jf: Jellyfin) {}

  async userFor(token: string): Promise<AuthUser | null> {
    const hit = this.cache.get(token);
    if (hit && hit.exp > Date.now()) return hit.user;
    try {
      const user = await this.jf.me(token);
      this.cache.set(token, { user, exp: Date.now() + CACHE_MS });
      return user;
    } catch (err) {
      if (err instanceof JellyfinError && err.status === 401) {
        this.cache.delete(token);
        return null;
      }
      throw err;
    }
  }

  requireUser = async (req: FastifyRequest, reply: FastifyReply) => {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
    const user = m ? await this.userFor(m[1]) : null;
    if (!user) return reply.code(401).send({ error: 'Sign in with your Jellyfin account' });
    req.user = user;
    req.jellyfinToken = m![1];
  };

  requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
    await this.requireUser(req, reply);
    if (reply.sent) return;
    if (!req.user.isAdmin) return reply.code(403).send({ error: 'Only Jellyfin admins can do this' });
  };
}
