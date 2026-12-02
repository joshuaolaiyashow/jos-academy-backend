import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { FileUploadService } from '../file-upload/file-upload.service';
import { AuditService } from '../audit/audit.service';
import { AUDIT_ACTIONS, AUDIT_TARGETS } from '../audit/audit-actions';
import { UserRole } from '../generated/prisma/client';
import { getErrorMessage } from '../utils';

/** A deleted account stays restorable (Workspace "Reactivate") for this long before it is anonymised. */
export const ACCOUNT_DELETION_GRACE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const DELETED_USER_NAME = 'Deleted user';
const DELETED_EMAIL_DOMAIN = 'deleted.josacademy.invalid';
const PASSWORD_HASH_ROUNDS = 12;

type Actor = { id: string; role: UserRole } | undefined;

/**
 * Students only. Deleting signs the account out and locks it at once, then anonymises it
 * after the grace period. Payments, credit history, enrollments and certificates are never
 * removed: they stay attached to the anonymous row so the money trail survives.
 */
@Injectable()
export class AccountDeletionService {
  private readonly logger = new Logger(AccountDeletionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileUpload: FileUploadService,
    private readonly audit: AuditService,
  ) {}

  async scheduleDeletion(userId: string, actor: Actor) {
    const deletionScheduledAt = new Date(
      Date.now() + ACCOUNT_DELETION_GRACE_DAYS * DAY_MS,
    );
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, role: UserRole.USER },
      data: { isSuspended: true, deletionScheduledAt },
    });
    if (count === 0) throw new NotFoundException('Student not found');
    await this.prisma.refreshToken.deleteMany({ where: { userId } });

    await this.audit.record({
      action: AUDIT_ACTIONS.USER_DELETION_SCHEDULED,
      actor,
      targetType: AUDIT_TARGETS.USER,
      targetId: userId,
      metadata: { deletionScheduledAt: deletionScheduledAt.toISOString() },
    });
    this.logger.log(
      `🗓️ Account ${userId} scheduled for deletion on ${deletionScheduledAt.toISOString()}`,
    );
    return { id: userId, deletionScheduledAt };
  }

  @Cron(CronExpression.EVERY_HOUR)
  async purgeDueAccounts(): Promise<void> {
    const due = await this.prisma.user.findMany({
      where: { deletionScheduledAt: { lte: new Date() }, isSuspended: true },
      select: { id: true },
    });
    for (const { id } of due) {
      try {
        await this.anonymise(id);
      } catch (error: unknown) {
        this.logger.error(
          `Could not anonymise account ${id}: ${getErrorMessage(error)}`,
        );
      }
    }
  }

  async anonymise(userId: string): Promise<boolean> {
    const unusablePassword = await bcrypt.hash(
      randomBytes(32).toString('hex'),
      PASSWORD_HASH_ROUNDS,
    );
    const documentKeys = await this.prisma.$transaction(async (tx) => {
      // The claim re-checks the schedule, so a reactivation in the meantime (or a second
      // API instance running the same cron) can't anonymise an account twice or by mistake.
      const { count } = await tx.user.updateMany({
        where: {
          id: userId,
          isSuspended: true,
          deletionScheduledAt: { lte: new Date() },
        },
        data: {
          name: DELETED_USER_NAME,
          email: `deleted-${userId}@${DELETED_EMAIL_DOMAIN}`,
          password: unusablePassword,
          avatarUrl: null,
          phone: null,
          country: null,
          bio: null,
          referralCode: null,
          deletionScheduledAt: null,
        },
      });
      if (count === 0) return null;
      const onboarding = await tx.studentOnboarding.findUnique({
        where: { userId },
        select: { academicDocuments: true },
      });
      await tx.studentOnboarding.deleteMany({ where: { userId } });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.notificationPreference.deleteMany({ where: { userId } });
      return documentFileKeys(onboarding?.academicDocuments);
    });
    if (!documentKeys) return false;

    // After the commit: a failed S3 delete is logged, but never rolls back the anonymised row.
    for (const key of documentKeys) {
      await this.fileUpload.deleteFile(key).catch((error: unknown) => {
        this.logger.error(
          `Left uploaded file ${key} of deleted account ${userId}: ${getErrorMessage(error)}`,
        );
      });
    }
    await this.audit.record({
      action: AUDIT_ACTIONS.USER_ACCOUNT_DELETED,
      targetType: AUDIT_TARGETS.USER,
      targetId: userId,
    });
    this.logger.log(`🗑️ Account anonymised: ${userId}`);
    return true;
  }
}

/** Uploaded academic results are stored as [{ fileKey, ... }]. */
const documentFileKeys = (documents: unknown): string[] =>
  Array.isArray(documents)
    ? documents.flatMap((document: unknown) => {
        const key = (document as { fileKey?: unknown } | null)?.fileKey;
        return typeof key === 'string' && key ? [key] : [];
      })
    : [];
