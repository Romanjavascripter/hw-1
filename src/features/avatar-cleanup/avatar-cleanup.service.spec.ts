import { Test, TestingModule } from '@nestjs/testing';
import { S3Service } from '../../providers/s3/s3.service.js';
import { AvatarCleanupService } from './avatar-cleanup.service.js';
import { ConfigService } from '@nestjs/config';
import { getLoggerToken } from 'nestjs-pino';
import { AvatarCleanupRepository } from './avatar-cleanup.repository.js';
import { getQueueToken } from '@nestjs/bullmq';
import { AVATAR_CLEANUP_QUEUE } from './avatar-cleanup.constants.js';

type MockPinoLogger = {
  info: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
};
type MockCleanupRepo = {
  findOldDeletedAvatars: ReturnType<typeof vi.fn>;
  hardDelete: ReturnType<typeof vi.fn>;
};
type MockS3 = {
  removeFile: ReturnType<typeof vi.fn>;
};

describe('AvatarCleanupService', () => {
  let service: AvatarCleanupService;
  let mockCleanupRepo: MockCleanupRepo;
  let mockS3: MockS3;
  let mockPinoLogger: MockPinoLogger;
  let mockQueue: { add: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    mockCleanupRepo = {
      findOldDeletedAvatars: vi.fn(),
      hardDelete: vi.fn(),
    };
    mockS3 = {
      removeFile: vi.fn(),
    };
    mockPinoLogger = {
      info: vi.fn(),
      error: vi.fn(),
    };
    mockQueue = {
      add: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AvatarCleanupService,
        { provide: S3Service, useValue: mockS3 },
        {
          provide: ConfigService,
          useValue: { getOrThrow: vi.fn().mockReturnValue(7) },
        },
        {
          provide: getLoggerToken(AvatarCleanupService.name),
          useValue: mockPinoLogger,
        },
        { provide: AvatarCleanupRepository, useValue: mockCleanupRepo },
        { provide: getQueueToken(AVATAR_CLEANUP_QUEUE), useValue: mockQueue },
      ],
    }).compile();

    service = module.get<AvatarCleanupService>(AvatarCleanupService);
  });

  it('должен удалять старые аватары пачками и считать успешные удаления', async () => {
    mockCleanupRepo.findOldDeletedAvatars
      .mockResolvedValueOnce([
        { id: 'avatar-1', objectKey: 'avatars/123.jpg' },
        { id: 'avatar-2', objectKey: 'avatars/421.jpg' },
      ])
      .mockResolvedValueOnce([]);
    mockS3.removeFile.mockResolvedValue(undefined);
    mockCleanupRepo.hardDelete.mockResolvedValue(undefined);

    const result = await service.cleanOldAvatars();

    expect(mockS3.removeFile).toHaveBeenCalledTimes(2);
    expect(mockCleanupRepo.hardDelete).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ deletedCount: 2, failedCount: 0 });
  });

  it('должен считать ошибки и не зацикливаться, если S3 падает', async () => {
    mockCleanupRepo.findOldDeletedAvatars
      .mockResolvedValueOnce([{ id: 'avatar-1', objectKey: 'avatars/123.jpg' }])
      .mockResolvedValueOnce([]);
    mockS3.removeFile.mockRejectedValue(new Error('S3 down'));

    const result = await service.cleanOldAvatars();

    expect(mockCleanupRepo.hardDelete).not.toHaveBeenCalled();
    expect(result).toEqual({ deletedCount: 0, failedCount: 1 });
  });
});
