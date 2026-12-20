import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service.js';
import { RedisModule } from '../../providers/redis/redis.module.js';

@Global()
@Module({
  imports: [RedisModule],
  providers: [CacheService],
  exports: [CacheService],
})
export class CustomsCacheModule {}
