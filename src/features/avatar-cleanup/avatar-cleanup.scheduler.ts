import { Injectable, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { CronJob } from 'cron';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AvatarCleanupService } from './avatar-cleanup.service.js';

@Injectable()
export class AvatarCleanupScheduler implements OnModuleInit {
  constructor(
    @InjectPinoLogger(AvatarCleanupScheduler.name)
    private readonly logger: PinoLogger,
    private readonly configService: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly cleanupService: AvatarCleanupService,
  ) {}

  onModuleInit() {
    const cronExpression =
      this.configService.getOrThrow<string>('avatar.cleanupCron');

    const job = new CronJob(cronExpression, async () => {
      try {
        await this.cleanupService.enqueueCleanup('cron');
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        this.logger.error(`Ошибка при добавлении задачи в очередь: ${msg}`);
      }
    });

    this.schedulerRegistry.addCronJob('avatar-cleanup-job', job);
    job.start();

    this.logger.info(
      `📅 Задача очистки аватаров запущена по расписанию: ${cronExpression}`,
    );
  }
}
