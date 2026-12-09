import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { ClsService } from 'nestjs-cls';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AvatarCleanupService } from './avatar-cleanup.service.js';
import { AVATAR_CLEANUP_QUEUE } from './avatar-cleanup.constants.js';

export interface CleanupJobData {
  triggeredBy: 'cron' | 'manual';
  requestId: string;
}

export interface CleanupJobResult {
  deletedCount: number;
  failedCount: number;
}

@Processor(AVATAR_CLEANUP_QUEUE)
export class AvatarCleanupProcessor extends WorkerHost {
  constructor(
    private readonly cleanupService: AvatarCleanupService,
    private readonly cls: ClsService,

    @InjectPinoLogger(AvatarCleanupProcessor.name)
    private readonly logger: PinoLogger,
  ) {
    super();
  }

  async process(
    job: Job<CleanupJobData, CleanupJobResult, string>,
  ): Promise<CleanupJobResult> {
    return this.cls.run(async () => {
      this.cls.set('reqId', job.data.requestId);

      this.logger.info(`🚀 Начинаю обработку задачи: ${job.name}`);

      try {
        const result = await this.cleanupService.cleanOldAvatars();
        this.logger.info(
          `✅ Очистка завершена. Удалено: ${result.deletedCount}`,
        );
        return result;
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        this.logger.error(`❌ Ошибка при очистке аватаров: ${msg}`);
        throw error;
      }
    });
  }
}
