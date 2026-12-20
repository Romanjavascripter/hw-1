import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { S3Service } from '../../providers/s3/s3.service.js';
import { randomUUID } from 'crypto';
import { AvatarsRepository } from './avatars.repository.js';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import {
  AVATAR_CLEANUP_QUEUE,
  DELETE_ORPHANED_AVATAR_FILE_JOB,
} from '../avatar-cleanup/avatar-cleanup.constants.js';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export interface DeleteOrphanedAvatarFileJobData {
  objectKey: string;
}
@Injectable()
export class AvatarsService {
  constructor(
    private readonly avatarsRepo: AvatarsRepository,
    private readonly s3Service: S3Service,
    @InjectQueue(AVATAR_CLEANUP_QUEUE)
    private readonly cleanupQueue: Queue<DeleteOrphanedAvatarFileJobData>,
    @InjectPinoLogger(AvatarsService.name) private readonly logger: PinoLogger,
  ) {}

  async upload(userId: string, file: Express.Multer.File) {
    const ext = file.mimetype === 'image/png' ? 'png' : 'jpg';
    const key = `avatars/${userId}/${randomUUID()}.${ext}`;
    this.logger.info(
      { userId, size: file.size, mimetype: file.mimetype },
      ' Начинаю загрузку аватара',
    );
    await this.s3Service.uploadFile({
      folder: `avatars/${userId}`,
      name: key.split('/').pop()!,
      file: file,
    });

    try {
      const avatar = await this.avatarsRepo.createAvatarInTransaction(
        userId,
        { userId, objectKey: key, mimeType: file.mimetype, size: file.size },
        5,
      );
      if (!avatar) {
        throw new ConflictException('Maximum 5 active avatars allowed');
      }

      return avatar;
    } catch (error) {
      await this.removeFileOrScheduleRetry(key);
      throw error;
    }
  }

  private async removeFileOrScheduleRetry(objectKey: string): Promise<void> {
    try {
      await this.s3Service.removeFile({ path: objectKey });
    } catch (s3Error: unknown) {
      const msg =
        s3Error instanceof Error ? s3Error.message : 'Unknown S3 error';

      this.logger.error(
        { objectKey, error: msg },
        'S3 compensation failed, scheduling retry',
      );

      try {
        await this.cleanupQueue.add(
          DELETE_ORPHANED_AVATAR_FILE_JOB,
          { objectKey },
          {
            attempts: 5,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: true,
            removeOnFail: false,
          },
        );
      } catch (queueError: unknown) {
        const queueMsg =
          queueError instanceof Error
            ? queueError.message
            : 'Unknown queue error';
        this.logger.error(
          { objectKey, s3Error: msg, queueError: queueMsg },
          'CRITICAL: Failed to remove S3 file and failed to schedule retry. File is orphaned!',
        );
      }
    }
  }

  async remove(userId: string, id: string) {
    const avatar = await this.avatarsRepo.findByIdAndUserId(id, userId);
    if (!avatar) {
      throw new NotFoundException('Avatar not found');
    }

    const isDeleted = await this.avatarsRepo.softDelete(id);

    if (!isDeleted) {
      throw new NotFoundException('Avatar could not be deleted');
    }

    return { success: true, id };
  }
}
