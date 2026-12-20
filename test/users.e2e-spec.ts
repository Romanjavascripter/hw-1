import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module.js';
import { User } from '../src/features/users/entity/user.entity.js';
import { Transfer } from '../src/features/users/entity/transfer.entity.js';

describe('UsersController (e2e) - Transfer', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let configService: ConfigService;

  let senderToken: string;
  let receiverId: string;
  let senderId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();

    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );

    await app.init();

    dataSource = moduleFixture.get<DataSource>(DataSource);
    jwtService = moduleFixture.get<JwtService>(JwtService);
    configService = moduleFixture.get<ConfigService>(ConfigService);
  });

  beforeEach(async () => {
    await dataSource.query(`TRUNCATE TABLE "transfers" CASCADE`);
    await dataSource.query(`TRUNCATE TABLE "users" CASCADE`);

    const sender = await dataSource.getRepository(User).save({
      login: 'sender',
      email: 'sender@mail.com',
      password: 'hash',
      age: 20,
      balance: '100.00',
    });
    senderId = sender.id;

    const receiver = await dataSource.getRepository(User).save({
      login: 'receiver',
      email: 'receiver@mail.com',
      password: 'hash',
      age: 20,
      balance: '0.00',
    });
    receiverId = receiver.id;

    const secret = configService.getOrThrow<string>('jwt.accessSecret');
    senderToken = jwtService.sign(
      { sub: senderId, login: sender.login },
      { secret },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. Успешный перевод
  it('should successfully transfer money', async () => {
    const response = await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '40.00' })
      .expect(201);

    expect(response.body.success).toBe(true);
    expect(response.body.newBalance).toBe('60.00');

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('60.00');
    expect(updatedReceiver?.balance).toBe('40.00');

    const transfersCount = await dataSource.getRepository(Transfer).count();
    expect(transfersCount).toBe(1);
  });

  // 2. Недостаточно средств
  it('should return 400 Bad Request if insufficient funds', async () => {
    await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '150.00' })
      .expect(400);

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('100.00');
    expect(updatedReceiver?.balance).toBe('0.00');

    const transfersCount = await dataSource.getRepository(Transfer).count();
    expect(transfersCount).toBe(0);
  });

  // 3. Гонка с разными ключами: двойного списания быть не должно
  it('should prevent race condition on simultaneous transfers with different keys', async () => {
    const transfer1 = request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '60.00' });

    const transfer2 = request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '60.00' });

    const [res1, res2] = await Promise.allSettled([transfer1, transfer2]);

    expect(res1.status).toBe('fulfilled');
    expect(res2.status).toBe('fulfilled');

    if (res1.status === 'fulfilled' && res2.status === 'fulfilled') {
      const statuses = [res1.value.status, res2.value.status].sort();
      expect(statuses).toEqual([201, 400]);
    }

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('40.00');
    expect(updatedReceiver?.balance).toBe('60.00');

    const transfersCount = await dataSource.getRepository(Transfer).count();
    expect(transfersCount).toBe(1);
  });

  // 4. Гонка с ОДНИМ и тем же Idempotency-Key: оба запроса успешны,
  //    деньги списаны один раз (сценарий из ревью: 80 из 100)
  it('should replay idempotent transfer on concurrent requests with the same key (80 of 100)', async () => {
    const key = randomUUID();

    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post('/profile/transfer')
        .set('Authorization', `Bearer ${senderToken}`)
        .set('Idempotency-Key', key)
        .send({ receiverId, amount: '80.00' }),
      request(app.getHttpServer())
        .post('/profile/transfer')
        .set('Authorization', `Bearer ${senderToken}`)
        .set('Idempotency-Key', key)
        .send({ receiverId, amount: '80.00' }),
    ]);

    // Оба должны быть успешными: один реальный перевод, второй — replay
    expect(res1.status).toBe(201);
    expect(res2.status).toBe(201);

    expect(res1.body.newBalance).toBe('20.00');
    expect(res2.body.newBalance).toBe('20.00');

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('20.00');
    expect(updatedReceiver?.balance).toBe('80.00');

    const transfers = await dataSource.getRepository(Transfer).find();
    expect(transfers).toHaveLength(1);
    expect(transfers[0].idempotencyKey).toBe(key);
  });

  // 5. Последовательный повтор с тем же ключом и payload
  it('should replay idempotent transfer on sequential repeat with the same key', async () => {
    const key = randomUUID();

    const first = await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', key)
      .send({ receiverId, amount: '40.00' })
      .expect(201);

    const second = await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', key)
      .send({ receiverId, amount: '40.00' })
      .expect(201);

    expect(first.body.newBalance).toBe('60.00');
    expect(second.body.newBalance).toBe('60.00');

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('60.00');
    expect(updatedReceiver?.balance).toBe('40.00');

    const transfersCount = await dataSource.getRepository(Transfer).count();
    expect(transfersCount).toBe(1);
  });

  // 6. Тот же ключ, но другой payload → 409
  it('should return 409 when Idempotency-Key is reused with a different payload', async () => {
    const key = randomUUID();

    await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', key)
      .send({ receiverId, amount: '10.00' })
      .expect(201);

    await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', key)
      .send({ receiverId, amount: '20.00' })
      .expect(409);

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('90.00');
    expect(updatedReceiver?.balance).toBe('10.00');

    const transfersCount = await dataSource.getRepository(Transfer).count();
    expect(transfersCount).toBe(1);
  });
});
