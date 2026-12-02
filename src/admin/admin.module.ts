import { Module } from '@nestjs/common';
import { AdminService } from './admin.service';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [PrismaModule, NotificationModule],
  providers: [AdminService],
  exports: [AdminService],
})
export class AdminModule {}
