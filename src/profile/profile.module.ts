import { Module } from '@nestjs/common';
import { ProfileService } from './profile.service';
import { AccountDeletionService } from './account-deletion.service';
import { ProfileController } from './profile.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { FileUploadModule } from '../file-upload/file-upload.module';

@Module({
  imports: [PrismaModule, FileUploadModule],
  controllers: [ProfileController],
  providers: [ProfileService, AccountDeletionService],
  exports: [ProfileService, AccountDeletionService],
})
export class ProfileModule {}
