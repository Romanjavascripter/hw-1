import { registerAs } from '@nestjs/config';

export default registerAs('avatar', () => ({
  maxBytes: parseInt(process.env.AVATAR_MAX_BYTES || '10485760', 10),
  cleanupCron: process.env.AVATAR_CLEANUP_CRON || '0 3 * * *',
  cleanupRetentionDays: parseInt(
    process.env.AVATAR_CLEANUP_RETENTION_DAYS || '7',
    10,
  ),
}));
