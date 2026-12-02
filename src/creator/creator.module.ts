import { Module } from '@nestjs/common';
import { CreatorService } from './creator.service';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [PrismaModule, NotificationModule],
  providers: [CreatorService],
  exports: [CreatorService],
})
export class CreatorModule {}
