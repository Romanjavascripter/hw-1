import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FindUsersDto, PaginatedDto } from './dto/find-users.dto.js';
import { IUsersRepository } from './users.repository.interface.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { User } from './entity/user.entity.js';
import { TransferDto } from './dto/transfer.dto.js';
import { Decimal } from 'decimal.js';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { ActiveUserResponse } from './dto/active-user-response.interface.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { PasswordHasherService } from '../../auth/password-hasher.service.js';
import { CacheService } from '../../common/services/cache.service.js';

@Injectable()
export class UsersService {
  constructor(
    private usersRepo: IUsersRepository,
    private passwordHasher: PasswordHasherService,
    @InjectPinoLogger(UsersService.name) private logger: PinoLogger,
    private readonly cacheService: CacheService,
  ) {}

  async findUsers(query: FindUsersDto): Promise<PaginatedDto> {
    const version = await this.cacheService.getListVersion();

    const cacheKey = this.cacheService.getUsersListCacheKey(query, version);

    const cached = await this.cacheService.get<PaginatedDto>(cacheKey);
    if (cached) {
      this.logger.debug(`Cache HIT: ${cacheKey}`);
      return cached;
    }
    this.logger.debug(`Cache MISS: ${cacheKey}`);

    const result = await this.cacheService.withSingleFlight(
      cacheKey,
      async () => {
        const { search, page, limit } = query;
        const { items, total } = await this.usersRepo.findAll({
          page,
          limit,
          search,
        });
        return {
          items,
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        } as PaginatedDto;
      },
    );
    await this.cacheService.set(cacheKey, result);
    return result;
  }
  async getProfile(id: string) {
    const versionBefore = await this.cacheService.getProfileVersion(id);
    const cacheKey = `user:profile:${id}:v${versionBefore}`;
    const cached = await this.cacheService.get(cacheKey);
    if (cached) {
      this.logger.debug(`Cache HIT: ${cacheKey}`);
      return cached;
    }
    this.logger.debug(`Cache MISS: ${cacheKey}`);

    const user = await this.cacheService.withSingleFlight(
      cacheKey,
      async () => {
        return this.usersRepo.findById(id);
      },
    );

    if (!user) throw new NotFoundException('User not found');
    const {
      password: _password,
      refreshTokenHash: _refreshTokenHash,
      ...safeUser
    } = user;

    const versionAfter = await this.cacheService.getProfileVersion(id);

    if (versionBefore === versionAfter) {
      await this.cacheService.set(cacheKey, safeUser);
    } else {
      this.logger.debug(
        `Profile version changed during fetch, skipping cache write`,
      );
    }
    return safeUser;
  }

  async update(
    id: string,
    dto: UpdateUserDto,
  ): Promise<Omit<User, 'password'>> {
    const user = await this.usersRepo.update(id, dto);
    if (!user) {
      throw new NotFoundException('User is not found');
    }
    await this.cacheService.bumpProfileVersion(id);
    await this.cacheService.bumpListVersion();
    return user;
  }

  async delete(id: string): Promise<void> {
    await this.usersRepo.delete(id);

    await this.cacheService.bumpProfileVersion(id);
    await this.cacheService.bumpListVersion();
  }
  async findActiveUsers(
    minAge: number,
    maxAge: number,
  ): Promise<ActiveUserResponse[]> {
    const result = await this.usersRepo.findActiveUsers(minAge, maxAge);
    return result;
  }

  async transfer(senderId: string, dto: TransferDto, idempotencyKey: string) {
    const { receiverId, amount } = dto;

    this.logger.info(
      { senderId, receiverId, amount, idempotencyKey },
      'Starting money transfer',
    );

    if (!receiverId) throw new BadRequestException('Receiver ID is required');
    if (receiverId === senderId)
      throw new BadRequestException('Cannot transfer to yourself');

    const existing = await this.usersRepo.findTransferByKey(
      idempotencyKey,
      senderId,
    );
    if (existing) {
      if (
        !new Decimal(existing.amount).equals(amount) ||
        existing.receiverId !== receiverId
      ) {
        throw new ConflictException(
          'Idempotency-Key reused with different payload',
        );
      }
      return {
        success: true,
        newBalance: existing.senderBalanceAfter,
        idempotentReplay: true,
      };
    }

    const result = await this.usersRepo.transferMoney({
      senderId,
      receiverId,
      amount,
      idempotencyKey,
    });

    await this.cacheService.bumpProfileVersion(senderId);
    await this.cacheService.bumpProfileVersion(receiverId);

    this.logger.info(
      { senderId, receiverId, amount, newBalance: result.newBalance },
      'Transfer has successed',
    );

    return result;
  }
  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.usersRepo.findIdWithPassword(userId);
    if (!user) throw new NotFoundException('User not found');

    const isMatch = await this.passwordHasher.compare(
      dto.oldPassword,
      user.password,
    );
    if (!isMatch)
      throw new BadRequestException('Current password is not correct');
    const newHash = await this.passwordHasher.hash(dto.newPassword);

    await this.usersRepo.update(userId, {
      password: newHash,
      refreshTokenHash: null,
    });
    return {
      success: true,
      message: 'Password updated successfully. Please log in again',
    };
  }
}
