import { Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { AvatarCleanupService } from './avatar-cleanup.service.js';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin/cleanup')
export class AvatarCleanupController {
  constructor(private readonly cleanupService: AvatarCleanupService) {}

  @Post('avatars')
  @UseGuards(JwtAuthGuard)
  @ApiOperation({ summary: 'Вручную запустить очистку старых аватаров' })
  async triggerCleanup() {
    const job = await this.cleanupService.enqueueCleanup('manual');
    return {
      message: 'Cleanup task added to queue',
      jobId: job.id,
    };
  }
}
