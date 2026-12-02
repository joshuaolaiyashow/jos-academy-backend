import { BadRequestException } from '@nestjs/common';
import { CreditService } from './credit.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { PaymentService } from '../payment/payment.service';
import type { DiscountService } from '../discount/discount.service';
import type { BadgesService } from '../badges/badges.service';
import type { ReferralService } from '../referral/referral.service';

const PENDING_TOP_UP = {
  id: 'pay-1',
  userId: 'user-1',
  amount: 100,
  credits: 100,
  status: 'PENDING',
  user: { email: 'learner@example.com' },
};

function buildService(paystackCharge: { amount: number; currency: string }) {
  const prisma = {
    payment: {
      findUnique: jest.fn().mockResolvedValue(PENDING_TOP_UP),
      update: jest.fn().mockResolvedValue(undefined),
    },
    $transaction: jest.fn(),
  };
  const payments = {
    verifyPayment: jest
      .fn()
      .mockResolvedValue({ status: 'success', ...paystackCharge }),
  };
  const service = new CreditService(
    prisma as unknown as PrismaService,
    payments as unknown as PaymentService,
    {} as DiscountService,
    {} as BadgesService,
    {} as ReferralService,
  );
  return { service, prisma };
}

describe('CreditService.verifyCreditPayment', () => {
  it.each([
    ['a smaller amount', { amount: 1000, currency: 'USD' }],
    ['the right number in naira', { amount: 10000, currency: 'NGN' }],
  ])(
    'refuses to credit when Paystack charged %s',
    async (_label, paystackCharge) => {
      const { service, prisma } = buildService(paystackCharge);

      await expect(service.verifyCreditPayment('JOS-CRD-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.payment.update).toHaveBeenCalledWith({
        where: { id: PENDING_TOP_UP.id },
        data: { status: 'FAILED' },
      });
    },
  );

  it('credits when Paystack charged exactly our USD amount', async () => {
    const { service, prisma } = buildService({
      amount: 10000,
      currency: 'USD',
    });
    prisma.$transaction.mockResolvedValue(null);

    await service.verifyCreditPayment('JOS-CRD-1');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
