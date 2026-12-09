import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AuthService } from './auth.service.js';
import { TokenService } from './token.service.js';
import { PasswordHasherService } from './password-hasher.service.js';
import { IUsersRepository } from '../features/users/users.repository.interface.js';
import { UniqueViolationError } from '../features/users/errors/unique-violation.error.js';
import { User } from '../features/users/entity/user.entity.js';
import { CreateUserDto } from '../features/users/dto/create-user.dto.js';
import { CacheService } from '../common/services/cache.service.js'; // 🚨 Импорт CacheService

describe('AuthService', () => {
  let service: AuthService;

  const mockUsersRepo = {
    create: vi.fn(),
    updateRefreshTokenHash: vi.fn(),
    rotateRefreshTokenHash: vi.fn(),
  };

  const mockTokenService = {
    generatePair: vi.fn(),
    hash: vi.fn(),
    verifyAccess: vi.fn(),
    verifyRefresh: vi.fn(),
  };

  const mockHasher = {
    hash: vi.fn(),
  };

  // 🚨 Мок для CacheService
  const mockCacheService = {
    bumpListVersion: vi.fn(),
  };

  const baseUser = {
    id: 'user-1',
    login: 'alice',
    email: 'a@a.com',
    password: 'hashed-password',
    refreshTokenHash: null,
    age: 20,
    description: null,
  } as User;

  const registerDto: CreateUserDto = {
    login: 'alice',
    email: 'a@a.com',
    password: 'plain',
    age: 20,
  };

  const basePair = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    mockTokenService.generatePair.mockReturnValue(basePair);
    mockTokenService.hash.mockImplementation((t: string) => `hash(${t})`);
    mockHasher.hash.mockResolvedValue('hashed-password');

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: IUsersRepository, useValue: mockUsersRepo },
        { provide: TokenService, useValue: mockTokenService },
        { provide: PasswordHasherService, useValue: mockHasher },
        { provide: CacheService, useValue: mockCacheService }, // 🚨 Заменили CACHE_MANAGER
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('В ответе register нет поля password', async () => {
    mockUsersRepo.create.mockResolvedValue({ ...baseUser });
    mockUsersRepo.updateRefreshTokenHash.mockResolvedValue(undefined);

    const result = await service.register(registerDto);

    expect(result.user).not.toHaveProperty('password');
  });

  it('превращает UniqueViolationError в ConflictException', async () => {
    mockUsersRepo.create.mockRejectedValue(new UniqueViolationError('login'));

    await expect(service.register(registerDto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('сохраняет пароль в виде bcrypt-хеша, а не открытым текстом', async () => {
    mockUsersRepo.create.mockResolvedValue({ ...baseUser });
    mockUsersRepo.updateRefreshTokenHash.mockResolvedValue(undefined);

    await service.register({ ...registerDto, password: 'plain-secret' });

    expect(mockHasher.hash).toHaveBeenCalledWith('plain-secret');
    expect(mockUsersRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ password: 'hashed-password' }),
    );
  });

  it('register сохраняет хэш рефреша, а не сам токен', async () => {
    mockUsersRepo.create.mockResolvedValue({ ...baseUser });
    mockUsersRepo.updateRefreshTokenHash.mockResolvedValue(undefined);

    await service.register(registerDto);

    expect(mockTokenService.hash).toHaveBeenCalledWith('refresh-token');
    expect(mockUsersRepo.updateRefreshTokenHash).toHaveBeenCalledWith(
      'user-1',
      'hash(refresh-token)',
    );
  });

  it('refresh ротирует хэш: старый хэш → хэш нового токена', async () => {
    mockUsersRepo.rotateRefreshTokenHash.mockResolvedValue(true);

    const user = { ...baseUser, refreshTokenHash: 'old-hash' };
    await service.refresh(user);

    expect(mockUsersRepo.rotateRefreshTokenHash).toHaveBeenCalledWith(
      'user-1',
      'old-hash',
      'hash(refresh-token)',
    );
  });

  it('refresh кидает UnauthorizedException, если rotateRefreshTokenHash вернул false', async () => {
    mockUsersRepo.rotateRefreshTokenHash.mockResolvedValue(false);

    const user = { ...baseUser, refreshTokenHash: 'old-hash' };
    await expect(service.refresh(user)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('в ответе нет поля refreshTokenHash', async () => {
    mockUsersRepo.create.mockResolvedValue({ ...baseUser });
    mockUsersRepo.updateRefreshTokenHash.mockResolvedValue(undefined);

    const result = await service.register(registerDto);

    expect(result.user).not.toHaveProperty('refreshTokenHash');
  });

  it('logout терминирует старый хеш', async () => {
    mockUsersRepo.updateRefreshTokenHash.mockResolvedValue(undefined);

    await service.logout('user-1');

    expect(mockUsersRepo.updateRefreshTokenHash).toHaveBeenCalledWith(
      'user-1',
      null,
    );
  });
});
