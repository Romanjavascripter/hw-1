import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AvatarCleanupService } from './avatar-cleanup.service.js';
import {
  AVATAR_CLEANUP_QUEUE,
  AVATAR_CLEANUP_JOB,
  DELETE_ORPHANED_AVATAR_FILE_JOB,
} from './avatar-cleanup.constants.js';
import { S3Service } from '../../providers/s3/s3.service.js';
import type { DeleteOrphanedAvatarFileJobData } from '../avatars/avatars.service.js';

export interface CleanupJobData {
  triggeredBy: 'cron' | 'manual';
  requestId: string;
}

export interface CleanupJobResult {
  deletedCount: number;
  failedCount: number;
}

export interface DeleteOrphanedAvatarFileJobResult {
  objectKey: string;
  deleted: boolean;
}

type AvatarJobData = CleanupJobData | DeleteOrphanedAvatarFileJobData;
type AvatarJobResult = CleanupJobResult | DeleteOrphanedAvatarFileJobResult;

@Processor(AVATAR_CLEANUP_QUEUE)
export class AvatarCleanupProcessor extends WorkerHost {
  constructor(
    private readonly cleanupService: AvatarCleanupService,
    private readonly s3Service: S3Service,
    private readonly cls: ClsService,
    @InjectPinoLogger(AvatarCleanupProcessor.name)
    private readonly logger: PinoLogger,
  ) {
    super();
  }

  async process(
    job: Job<AvatarJobData, AvatarJobResult, string>,
  ): Promise<AvatarJobResult> {
    if (job.name === DELETE_ORPHANED_AVATAR_FILE_JOB) {
      return this.handleOrphanedFileDeletion(
        job as Job<
          DeleteOrphanedAvatarFileJobData,
          DeleteOrphanedAvatarFileJobResult,
          string
        >,
      );
    }

    if (job.name === AVATAR_CLEANUP_JOB) {
      return this.handleCleanup(
        job as Job<CleanupJobData, CleanupJobResult, string>,
      );
    }

    throw new Error(`Unknown job name: ${job.name}`);
  }

  private async handleCleanup(
    job: Job<CleanupJobData, CleanupJobResult, string>,
  ): Promise<CleanupJobResult> {
    return this.cls.run(async () => {
      this.cls.set('reqId', job.data.requestId ?? job.id ?? 'unknown');

      this.logger.info(
        { jobId: job.id, triggeredBy: job.data.triggeredBy },
        `Начинаю обработку задачи: ${job.name}`,
      );

      try {
        const result = await this.cleanupService.cleanOldAvatars();
        this.logger.info(
          {
            jobId: job.id,
            deletedCount: result.deletedCount,
            failedCount: result.failedCount,
          },
          'Очистка завершена',
        );
        return result;
      } catch (error: unknown) {
        this.logger.error(
          { err: error, jobId: job.id },
          'Ошибка при очистке аватаров',
        );
        throw error;
      }
    });
  }

  private async handleOrphanedFileDeletion(
    job: Job<
      DeleteOrphanedAvatarFileJobData,
      DeleteOrphanedAvatarFileJobResult,
      string
    >,
  ): Promise<DeleteOrphanedAvatarFileJobResult> {
    return this.cls.run(async () => {
      this.cls.set('reqId', `orphan-file:${job.id ?? job.data.objectKey}`);

      this.logger.info(
        { objectKey: job.data.objectKey, jobId: job.id },
        'Удаляю осиротевший файл аватара из S3',
      );

      await this.s3Service.removeFile({ path: job.data.objectKey });

      this.logger.info(
        { objectKey: job.data.objectKey, jobId: job.id },
        'Осиротевший файл аватара удалён из S3',
      );

      return { objectKey: job.data.objectKey, deleted: true };
    });
  }
}
