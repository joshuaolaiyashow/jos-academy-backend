import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';

import { DiscountAppliesTo, UserRole } from '../src/generated/prisma/client';
import { PaymentService } from '../src/payment/payment.service';
import {
  authHeader as auth,
  createE2eApp,
  seedUser,
  STAFF_GRANTS,
  startWorkspaceRealm,
  type SeededUser,
  type WorkspaceRealm,
} from './e2e-helpers';

// What each reference was initialized for, so the fake verify reports the real charge.
const chargedSubunits = new Map<string, number>();

const fakePaystack: Pick<
  PaymentService,
  'initializePayment' | 'verifyPayment'
> = {
  initializePayment: async ({ reference, amount }) => {
    chargedSubunits.set(reference ?? 'unknown', Math.round(amount * 100));
    return {
      authorization_url: `https://paystack.test/${reference}`,
      access_code: 'access-code',
      reference: reference ?? 'unknown',
    } as Awaited<ReturnType<PaymentService['initializePayment']>>;
  },
  verifyPayment: async (reference) =>
    ({
      status: 'success',
      reference,
      amount: chargedSubunits.get(reference) ?? 0,
      currency: 'USD',
      paid_at: new Date().toISOString(),
    }) as Awaited<ReturnType<PaymentService['verifyPayment']>>,
};

describe('Invite-only discount campaigns (e2e)', () => {
  let app: INestApplication<App>;
  let realm: WorkspaceRealm;
  let staff: Record<string, string>;
  let invited: SeededUser;
  let outsider: SeededUser;
  let code: string;
  let campaignId: string;

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    realm = await startWorkspaceRealm();
    staff = await realm.asWorkspace(STAFF_GRANTS);
    app = await createE2eApp([{ token: PaymentService, value: fakePaystack }]);
    invited = await seedUser(app, 'invite-in', UserRole.USER);
    outsider = await seedUser(app, 'invite-out', UserRole.USER);
    code = `VIP${Date.now()}`;
  });

  afterAll(async () => {
    realm.close();
    await app.close();
  });

  it('creates an invite-only campaign scoped to the given users', async () => {
    const response = await http()
      .post('/workspace/admin/campaigns')
      .set(staff)
      .send({
        name: 'VIP top-up',
        code,
        percentOff: 30,
        appliesTo: DiscountAppliesTo.CREDIT_TOP_UP,
        startsAt: new Date(Date.now() - 1000).toISOString(),
        endsAt: new Date(Date.now() + 60_000).toISOString(),
        eligibleUserIds: [invited.id],
      })
      .expect(201);
    expect(response.body.data.isInviteOnly).toBe(true);
    campaignId = response.body.data.id;
  });

  it('refuses an unknown user id at creation', async () => {
    await http()
      .post('/workspace/admin/campaigns')
      .set(staff)
      .send({
        name: 'Broken invite list',
        code: `BAD${Date.now()}`,
        percentOff: 10,
        appliesTo: DiscountAppliesTo.ALL,
        startsAt: new Date(Date.now() - 1000).toISOString(),
        endsAt: new Date(Date.now() + 60_000).toISOString(),
        eligibleUserIds: ['00000000-0000-0000-0000-000000000000'],
      })
      .expect(400);
  });

  it('lets the invited user redeem the code', async () => {
    const response = await http()
      .post('/credits/buy')
      .set(auth(invited))
      .send({ credits: 1000, discountCode: code })
      .expect(201);
    expect(response.body.discountAmountInUsd).toBeGreaterThan(0);
  });

  it('refuses the code for someone not on the list, with the same message as an unknown code', async () => {
    const response = await http()
      .post('/credits/buy')
      .set(auth(outsider))
      .send({ credits: 1000, discountCode: code })
      .expect(400);
    expect(JSON.stringify(response.body)).toContain(
      'This discount code is not valid.',
    );
  });

  it("hides the campaign from an outsider's active-campaigns list but shows it to the invitee", async () => {
    const outsiderView = await http()
      .get('/discounts/active')
      .set(auth(outsider))
      .expect(200);
    expect(
      outsiderView.body.some((c: { code: string }) => c.code === code),
    ).toBe(false);

    const invitedView = await http()
      .get('/discounts/active')
      .set(auth(invited))
      .expect(200);
    expect(
      invitedView.body.some((c: { code: string }) => c.code === code),
    ).toBe(true);
  });

  it('lists the invitees in the workspace', async () => {
    const response = await http()
      .get(`/workspace/admin/campaigns/${campaignId}/invitees`)
      .set(staff)
      .expect(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].id).toBe(invited.id);
  });
});
