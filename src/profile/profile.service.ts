import 'multer';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { UserRole } from '../generated/prisma/client';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import {
  ACCOUNT_DELETION_GRACE_DAYS,
  AccountDeletionService,
} from './account-deletion.service';

@Injectable()
export class ProfileService {
  private readonly logger = new Logger(ProfileService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileUploadService: FileUploadService,
    private readonly accountDeletion: AccountDeletionService,
  ) {}

  /** Every email is on until the user switches it off, so a missing row reads as all-true. */
  async getNotificationPreferences(userId: string) {
    const preference = await this.prisma.notificationPreference.findUnique({
      where: { userId },
      select: { emailAssignmentGraded: true, emailLiveSessions: true },
    });
    return (
      preference ?? { emailAssignmentGraded: true, emailLiveSessions: true }
    );
  }

  async updateNotificationPreferences(
    userId: string,
    dto: UpdateNotificationPreferencesDto,
  ) {
    return this.prisma.notificationPreference.upsert({
      where: { userId },
      create: { userId, ...dto },
      update: dto,
      select: { emailAssignmentGraded: true, emailLiveSessions: true },
    });
  }

  /**
   * Students only. Locks the account now and anonymises it after the grace period
   * (see AccountDeletionService); an admin can restore it until then.
   */
  async deleteAccount(userId: string, dto: DeleteAccountDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, role: true },
    });
    if (!user) throw new NotFoundException('User not found');
    if (user.role !== UserRole.USER) {
      throw new ForbiddenException(
        'Creator and admin accounts can only be closed by an administrator.',
      );
    }
    if (dto.confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
      throw new BadRequestException(
        'The email you typed does not match this account.',
      );
    }

    await this.accountDeletion.scheduleDeletion(userId, {
      id: userId,
      role: user.role,
    });

    return {
      message: `Your account will be permanently deleted in ${ACCOUNT_DELETION_GRACE_DAYS} days. Contact support before then to restore it.`,
    };
  }

  /**
   * Get the current user's full profile, excluding the password hash,
   * plus derived counts for enrolled courses and unread notifications
   */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const [enrolledCoursesCount, unreadNotificationsCount] = await Promise.all([
      this.prisma.enrollment.count({ where: { userId } }),
      this.prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    const { password, ...safeUser } = user;

    return {
      ...safeUser,
      enrolledCoursesCount,
      unreadNotificationsCount,
    };
  }

  /**
   * Update editable fields on the current user's profile
   */
  async updateProfile(userId: string, dto: UpdateProfileDto) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: dto,
    });

    this.logger.log(`👤 Profile updated for user ${userId}`);

    const { password, ...safeUser } = updatedUser;

    return {
      message: 'Profile updated successfully',
      user: safeUser,
    };
  }

  /**
   * Upload and set the current user's avatar image
   */
  async updateAvatar(userId: string, file: Express.Multer.File) {
    const existingUser = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!existingUser) {
      throw new NotFoundException('User not found');
    }

    const uploadResult = await this.fileUploadService.uploadFile(
      file,
      'avatars',
    );

    await this.prisma.user.update({
      where: { id: userId },
      data: { avatarUrl: uploadResult.url },
    });

    this.logger.log(`🖼️ Avatar updated for user ${userId}`);

    return {
      message: 'Avatar updated successfully',
      avatarUrl: uploadResult.url,
    };
  }
}
