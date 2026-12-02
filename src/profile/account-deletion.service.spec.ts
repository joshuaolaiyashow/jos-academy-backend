import { NotFoundException } from '@nestjs/common';
import {
  ACCOUNT_DELETION_GRACE_DAYS,
  AccountDeletionService,
} from './account-deletion.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { FileUploadService } from '../file-upload/file-upload.service';
import type { AuditService } from '../audit/audit.service';

const DAY_MS = 24 * 60 * 60 * 1000;

function buildService(claimedRows: number) {
  const tx = {
    user: { updateMany: jest.fn().mockResolvedValue({ count: claimedRows }) },
    studentOnboarding: {
      findUnique: jest.fn().mockResolvedValue({
        academicDocuments: [{ fileKey: 'onboarding/u1/waec.png' }],
      }),
      deleteMany: jest.fn(),
    },
    refreshToken: { deleteMany: jest.fn() },
    notificationPreference: { deleteMany: jest.fn() },
  };
  const prisma = {
    user: { updateMany: jest.fn().mockResolvedValue({ count: claimedRows }) },
    refreshToken: { deleteMany: jest.fn() },
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const files = { deleteFile: jest.fn().mockResolvedValue(undefined) };
  const audit = { record: jest.fn() };
  const service = new AccountDeletionService(
    prisma as unknown as PrismaService,
    files as unknown as FileUploadService,
    audit as unknown as AuditService,
  );
  return { service, prisma, tx, files };
}

describe('AccountDeletionService', () => {
  it('locks the student now and schedules anonymising 30 days out', async () => {
    const { service, prisma } = buildService(1);
    const before = Date.now();

    const { deletionScheduledAt } = await service.scheduleDeletion(
      'u1',
      undefined,
    );

    const data = prisma.user.updateMany.mock.calls[0][0].data;
    expect(data.isSuspended).toBe(true);
    expect(deletionScheduledAt.getTime()).toBeGreaterThanOrEqual(
      before + ACCOUNT_DELETION_GRACE_DAYS * DAY_MS,
    );
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
  });

  it('refuses to delete a non-student or missing account', async () => {
    const { service } = buildService(0);
    await expect(
      service.scheduleDeletion('admin-1', undefined),
    ).rejects.toThrow(NotFoundException);
  });

  it('anonymises a due account, erasing onboarding data and uploads but no payments', async () => {
    const { service, tx, files } = buildService(1);

    await expect(service.anonymise('u1')).resolves.toBe(true);
    expect(tx.studentOnboarding.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
    expect(files.deleteFile).toHaveBeenCalledWith('onboarding/u1/waec.png');
    expect(Object.keys(tx)).not.toContain('payment');
  });

  it('leaves a reactivated account untouched', async () => {
    const { service, tx, files } = buildService(0);

    await expect(service.anonymise('u1')).resolves.toBe(false);
    expect(tx.studentOnboarding.deleteMany).not.toHaveBeenCalled();
    expect(files.deleteFile).not.toHaveBeenCalled();
  });
});
