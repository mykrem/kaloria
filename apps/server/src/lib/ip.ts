import type { FastifyRequest } from 'fastify';

/** Valódi kliens IP: Cloudflare fejléc, különben a proxy-lánc (trustProxy) szerinti IP. */
export function clientIp(req: FastifyRequest): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.length > 0 && cf.length < 64) return cf;
  return req.ip;
}
