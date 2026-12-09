import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { IUsersRepository } from '../features/users/users.repository.interface.js';
import { User } from '../features/users/entity/user.entity.js';
import { CreateUserDto } from '../features/users/dto/create-user.dto.js';
import { PasswordHasherService } from './password-hasher.service.js';
import { TokenService } from './token.service.js';
import { UniqueViolationError } from '../features/users/errors/unique-violation.error.js';
import { CacheService } from '../common/services/cache.service.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersRepo: IUsersRepository,
    private readonly tokens: TokenService,
    private readonly passwordHasher: PasswordHasherService,
    private readonly cacheService: CacheService,
  ) {}

  private async issueTokens(user: User, expectedHash?: string) {
    const pair = this.tokens.generatePair(user);
    const newHash = this.tokens.hash(pair.refresh_token);

    if (expectedHash !== undefined) {
      const rotated = await this.usersRepo.rotateRefreshTokenHash(
        user.id,
        expectedHash,
        newHash,
      );
      if (!rotated)
        throw new UnauthorizedException('Refresh token already used');
    } else {
      await this.usersRepo.updateRefreshTokenHash(user.id, newHash);
    }

    const { password: _password, refreshTokenHash: _hash, ...safeUser } = user;
    return {
      ...pair,
      user: safeUser,
    };
  }

  async register(createUserDto: CreateUserDto) {
    const hashedpassword = await this.passwordHasher.hash(
      createUserDto.password,
    );

    const userData: Partial<User> = {
      login: createUserDto.login,
      email: createUserDto.email,
      password: hashedpassword,
      age: createUserDto.age,
      description: createUserDto.description,
    };

    try {
      const newUser = await this.usersRepo.create(userData);
      await this.cacheService.bumpListVersion();
      return await this.issueTokens(newUser);
    } catch (error: unknown) {
      if (error instanceof UniqueViolationError) {
        throw new ConflictException('User already exists');
      }
      throw error;
    }
  }

  async login(user: User) {
    return this.issueTokens(user);
  }

  async refresh(user: User) {
    if (!user.refreshTokenHash)
      throw new UnauthorizedException(
        'Session expired. Please log in again data',
      );
    return this.issueTokens(user, user.refreshTokenHash);
  }

  async logout(userId: string): Promise<void> {
    await this.usersRepo.updateRefreshTokenHash(userId, null);
  }
}
