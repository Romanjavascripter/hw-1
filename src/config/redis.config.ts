import { registerAs } from '@nestjs/config';

export default registerAs('redis', () => {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  const parsed = new URL(url);
  return {
    url,
    host: parsed.hostname,
    port: parseInt(parsed.port || '6379', 10),
    cacheTtl: parseInt(process.env.CACHE_TTL_MS || '30000', 10),
  };
});
