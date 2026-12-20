import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { FindUsersDto } from '../../features/users/dto/find-users.dto.js';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { Redis } from 'ioredis';

@Injectable()
export class CacheService {
  private readonly inFlightRequests = new Map<string, Promise<unknown>>();
  private readonly cacheTtl: number;

  constructor(
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly configService: ConfigService,
    @InjectPinoLogger(CacheService.name) private readonly logger: PinoLogger,
  ) {
    this.cacheTtl = Number(
      this.configService.getOrThrow<number>('redis.cacheTtl'),
    );
  }
  getUsersListCacheKey(query: FindUsersDto, version: number): string {
    const { search = '', page = 1, limit = 10 } = query;
    return `users:list:v${version}:search=${search}:page=${page}:limit=${limit}`;
  }

  async getListVersion(): Promise<number> {
    const v = await this.redis.get('users:list:version');
    return v ? Number(v) : 1;
  }

  async bumpListVersion(): Promise<number> {
    return this.redis.incr('users:list:version');
  }

  async get<T>(key: string): Promise<T | undefined> {
    return this.cacheManager.get<T>(key);
  }

  async set<T>(key: string, value: T, ttl?: number): Promise<void> {
    await this.cacheManager.set(key, value, ttl ?? this.cacheTtl);
  }

  async del(key: string): Promise<void> {
    await this.cacheManager.del(key);
  }
  async getProfileVersion(id: string): Promise<number> {
    const v = await this.redis.get(`user:profile:version:${id}`);
    return v ? Number(v) : 1;
  }

  async bumpProfileVersion(id: string): Promise<number> {
    return this.redis.incr(`user:profile:version:${id}`);
  }

  async withSingleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlightRequests.get(key);

    if (existing) {
      this.logger.info(`Single-flight: joining existing request for ${key}`);
      return existing as Promise<T>;
    }

    const promise = fn().finally(() => {
      this.inFlightRequests.delete(key);
    });

    this.inFlightRequests.set(key, promise);
    return promise;
  }
}
