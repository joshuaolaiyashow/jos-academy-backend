import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { CourseStatus, UserRole } from '../src/generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';

export type SeededUser = {
  id: string;
  email: string;
  role: UserRole;
  token: string;
};

type ProviderOverride = { token: unknown; value: unknown };

/** Boots the real AppModule with the same global validation as main.ts. */
export const createE2eApp = async (
  overrides: ProviderOverride[] = [],
): Promise<INestApplication<App>> => {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const { token, value } of overrides) {
    builder = builder.overrideProvider(token).useValue(value);
  }
  const moduleRef = await builder.compile();

  const app = moduleRef.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  return app;
};

export const WORKSPACE_SUB = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_KEY_ID = 'test-key';
const WORKSPACE_AUDIENCE = 'academy-api';

/** Every module grant a full Academy admin holds in JOS Workspace. */
export const STAFF_GRANTS = [
  'programs',
  'categories',
  'students',
  'creators',
  'campaigns',
  'assessment',
  'assessment-settings',
  'audit-log',
  'analytics',
].map((module) => `${module}:manage`);

export type WorkspaceRealm = {
  asWorkspace: (
    roles: string[],
    audience?: string,
  ) => Promise<Record<string, string>>;
  close: () => void;
};

/**
 * Serves a throwaway Keycloak signing key on a free port and points the backend at it, so a spec can
 * mint JOS Workspace tokens. Call before the first workspace request: the key set is fetched once.
 */
export const startWorkspaceRealm = async (): Promise<WorkspaceRealm> => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwks = JSON.stringify({
    keys: [
      {
        ...(await exportJWK(publicKey)),
        kid: WORKSPACE_KEY_ID,
        alg: 'RS256',
        use: 'sig',
      },
    ],
  });
  const server = createServer((_req, res) =>
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(jwks),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  process.env.KEYCLOAK_JWKS_URL = `http://127.0.0.1:${port}/certs`;

  const asWorkspace = async (
    roles: string[],
    audience = WORKSPACE_AUDIENCE,
  ): Promise<Record<string, string>> => ({
    Authorization: `Bearer ${await new SignJWT({
      resource_access: { [WORKSPACE_AUDIENCE]: { roles } },
    })
      .setProtectedHeader({ alg: 'RS256', kid: WORKSPACE_KEY_ID })
      .setSubject(WORKSPACE_SUB)
      .setIssuer(process.env.KEYCLOAK_ISSUER!)
      .setAudience(audience)
      .setExpirationTime('15m')
      .sign(privateKey)}`,
  });

  return { asWorkspace, close: () => server.close() };
};

export const authHeader = (user: SeededUser) => ({
  Authorization: `Bearer ${user.token}`,
});

export const seedUser = async (
  app: INestApplication<App>,
  label: string,
  role: UserRole,
): Promise<SeededUser> => {
  const prisma = app.get(PrismaService);
  const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@e2e.test`;
  const user = await prisma.user.create({
    data: {
      email,
      name: `${label} User`,
      password: 'not-a-real-hash',
      role,
      isEmailVerified: true,
    },
  });
  const token = await app
    .get(JwtService)
    .signAsync(
      { sub: user.id, email: user.email, role: user.role },
      { secret: process.env.JWT_SECRET, expiresIn: '15m' },
    );
  return { id: user.id, email, role, token };
};

export const seedCourse = async (
  app: INestApplication<App>,
  ownerId: string,
  lessonCount: number,
  status: CourseStatus = CourseStatus.ACTIVE,
) => {
  const course = await app.get(PrismaService).course.create({
    data: {
      status,
      name: `Robotics Foundations ${Date.now()}`,
      shortDescription: 'Short',
      fullDescription: 'Full',
      duration: 8,
      durationType: 'weeks',
      targetLevel: 'Foundation',
      maxCohortSize: 30,
      tuitionFee: 100_000,
      creatorId: ownerId,
      modules: {
        create: {
          title: 'Module 1',
          description: 'Intro',
          lessonsCount: lessonCount,
          lessons: {
            create: Array.from({ length: lessonCount }, (_, index) => ({
              title: `Lesson ${index + 1}`,
              contentType: 'note' as const,
              content: 'Body',
              order: index,
            })),
          },
        },
      },
    },
    include: { modules: { include: { lessons: true } } },
  });
  return {
    id: course.id,
    moduleId: course.modules[0].id,
    lessonIds: course.modules[0].lessons
      .sort((a, b) => a.order - b.order)
      .map((lesson) => lesson.id),
  };
};
