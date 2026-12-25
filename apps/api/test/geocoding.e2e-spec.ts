// Uses the real PostgreSQL and Redis: run `pnpm infra:up` and `pnpm db:migrate`.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import {
  type FoundAddress,
  GEOCODER,
  type Geocoder,
} from '../src/geocoding/geocoder.js';

const HOUSE: FoundAddress = {
  address: 'Київ, вулиця Хрещатик, 22',
  precision: 'house',
  latitude: 50.4498,
  longitude: 30.523,
};
const POINT = { latitude: 50.4498, longitude: 30.523 };

describe('Address search (e2e)', () => {
  let app: INestApplication<App>;
  /** Never the real service. */
  const geocoder: Geocoder = {
    search: async (text) => {
      if (text === 'down') throw new Error('Photon is unreachable: test');
      return text === 'Хрещатик 22' ? [HOUSE] : [];
    },
    reverse: async ({ latitude }) => (latitude > 0 ? HOUSE : null),
  };

  const post = (path: 'search' | 'reverse', body: object) =>
    request(app.getHttpServer()).post(`/geocoding/${path}`).send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(GEOCODER)
      .useValue(geocoder)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('suggests addresses for a text', async () => {
    const res = await post('search', {
      text: ' Хрещатик 22 ',
      near: POINT,
    }).expect(200);
    expect(res.body).toEqual({ available: true, addresses: [HOUSE] });
  });

  it('answers an outage of the service like a search that is off', async () => {
    const res = await post('search', { text: 'down' }).expect(200);
    expect(res.body).toEqual({ available: false, addresses: [] });
  });

  it('finds the address of a point', async () => {
    const res = await post('reverse', POINT).expect(200);
    expect(res.body).toEqual({ available: true, address: HOUSE });
    const sea = await post('reverse', { latitude: -40, longitude: 0 });
    expect(sea.body).toEqual({ available: true, address: null });
  });

  it('refuses a short text and a point off the globe', async () => {
    await post('search', { text: ' a ' }).expect(400);
    await post('search', { text: 'a'.repeat(201) }).expect(400);
    await post('reverse', { latitude: 91, longitude: 0 }).expect(400);
  });
});
