import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { S3Service } from '../../providers/s3/s3.service.js';
import { randomUUID } from 'crypto';
import { AvatarsRepository } from './avatars.repository.js';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

@Injectable()
export class AvatarsService {
  constructor(
    private readonly avatarsRepo: AvatarsRepository,
    private readonly s3Service: S3Service,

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
      await this.s3Service
        .removeFile({ path: key })
        .catch((s3Error: unknown) => {
          const msg =
            s3Error instanceof Error ? s3Error.message : 'Unknown S3 error';
          this.logger.error(
            { objectKey: key, error: msg },
            '🚨 CRITICAL: Failed to compensate S3 upload. File is orphaned!',
          );
        });
      throw error;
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
