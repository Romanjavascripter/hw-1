import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';

import { AppModule } from '../src/app.module.js';
import { User } from '../src/features/users/entity/user.entity.js';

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
    // Очищаем таблицы перед каждым тестом
    await dataSource.query(`TRUNCATE TABLE "transfers" CASCADE`);
    await dataSource.query(`TRUNCATE TABLE "users" CASCADE`);

    // Создаем отправителя (баланс 100) и получателя (баланс 0)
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

    // 🚨 Генерируем JWT токен для отправителя (передаем секрет из конфига!)
    const secret = configService.getOrThrow<string>('jwt.accessSecret');
    senderToken = jwtService.sign(
      { sub: senderId, login: sender.login },
      { secret },
    );
  });

  afterAll(async () => {
    await app.close();
  });

  // 1. СЦЕНАРИЙ: Успешный перевод
  it('should successfully transfer money', async () => {
    const response = await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '40.00' })
      .expect(201); // или 200, если у тебя стоит @HttpCode(HttpStatus.OK)

    expect(response.body.success).toBe(true);
    expect(response.body.newBalance).toBe('60.00');

    // Проверяем, что баланс реально изменился в БД
    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });
    const updatedReceiver = await dataSource
      .getRepository(User)
      .findOneBy({ id: receiverId });

    expect(updatedSender?.balance).toBe('60.00');
    expect(updatedReceiver?.balance).toBe('40.00');
  });

  // 2. СЦЕНАРИЙ: Недостаточно средств
  it('should return 400 Bad Request if insufficient funds', async () => {
    await request(app.getHttpServer())
      .post('/profile/transfer')
      .set('Authorization', `Bearer ${senderToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ receiverId, amount: '150.00' }) // У отправителя только 100
      .expect(400); // Ожидаем Bad Request
  });

  // 3. СЦЕНАРИЙ: Гонка (Два одновременных списания)
  it('should prevent race condition on simultaneous transfers', async () => {
    // Пытаемся сделать 2 перевода по 60 рублей одновременно.
    // У отправителя 100 рублей. Хватит только на ОДИН перевод.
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

    // Запускаем их одновременно
    const [res1, res2] = await Promise.allSettled([transfer1, transfer2]);

    // supertest не выбрасывает rejected на 400 ошибки, он их fulfilled'ит
    expect(res1.status).toBe('fulfilled');
    expect(res2.status).toBe('fulfilled');

    if (res1.status === 'fulfilled' && res2.status === 'fulfilled') {
      const status1 = res1.value.status;
      const status2 = res2.value.status;

      expect([status1, status2]).toContain(201);
      expect([status1, status2]).toContain(400);
    }

    const updatedSender = await dataSource
      .getRepository(User)
      .findOneBy({ id: senderId });

    expect(updatedSender?.balance).toBe('40.00');
  });
});
