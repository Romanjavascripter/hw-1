import {
  Inject,
  Injectable,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

@Injectable()
export class RedisShutdownService implements OnApplicationShutdown {
  constructor(
    @Inject('BULL_REDIS_CLIENT') private readonly bullRedis: Redis,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  async onApplicationShutdown() {
    await Promise.allSettled([
      this.closeRedis(this.bullRedis),
      this.closeRedis(this.redis),
    ]);
  }

  private async closeRedis(client: Redis) {
    if (client.status === 'end') return;

    let timer: NodeJS.Timeout | undefined;

    try {
      await Promise.race([
        client.quit(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Redis quit timeout')),
            5000,
          );
          timer.unref();
        }),
      ]);
    } catch {
      client.disconnect();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

@Module({
  providers: [
    {
      provide: 'BULL_REDIS_CLIENT',
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.getOrThrow<string>('redis.url');
        return new Redis(redisUrl, { maxRetriesPerRequest: null });
      },
    },
    {
      provide: 'REDIS_CLIENT',
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const redisUrl = config.getOrThrow<string>('redis.url');
        return new Redis(redisUrl);
      },
    },
    RedisShutdownService,
  ],
  exports: ['BULL_REDIS_CLIENT', 'REDIS_CLIENT'],
})
export class RedisModule {}
