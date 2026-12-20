import { z } from 'zod';

const timeStringSchema = z.string().regex(/^\d+[smhdwy]?$/i, {
  message: 'Must be a valid time string like "15m", "2h", or "30d"',
});

export const envSchema = z.object({
  // App
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.coerce.number().default(3000),

  // Database
  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number(),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().min(1),

  // JWT
  JWT_ACCESS_SECRET: z.string().min(10),
  JWT_ACCESS_EXPIRES_IN: timeStringSchema,
  JWT_REFRESH_SECRET: z.string().min(10),
  JWT_REFRESH_EXPIRES_IN: timeStringSchema,

  // S3 / MinIO
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string(),
  S3_ACCESS_KEY: z.string(),
  S3_SECRET_KEY: z.string(),
  S3_BUCKET: z.string(),
  AVATAR_MAX_BYTES: z.coerce.number().default(10485760),

  // Redis & Cache
  REDIS_URL: z.string().url(),
  CACHE_TTL_MS: z.coerce.number(),

  // Cleanup
  AVATAR_CLEANUP_CRON: z.string(),
  AVATAR_CLEANUP_RETENTION_DAYS: z.coerce.number(),
});

export type EnvConfig = z.infer<typeof envSchema>;
