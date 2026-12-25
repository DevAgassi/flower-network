import type { ApiSchemas } from '@flower/api-client';
import { createServerFn } from '@tanstack/react-start';
import { setResponseHeader } from '@tanstack/react-start/server';
import { z } from 'zod';
import { visitorApi } from '#/lib/visitor-api.server';

// Address search of the delivery forms. `POST`, so an address never gets into
// a URL and its logs. Any failure, a reached limit too, is `available: false`:
// the address is then typed and the pin placed by hand.

export type FoundAddress = ApiSchemas['FoundAddress'];

const pointInput = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const suggestAddresses = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      text: z.string().min(3).max(200),
      near: pointInput.optional(),
    }),
  )
  .handler(async ({ data }): Promise<ApiSchemas['AddressSuggestions']> => {
    setResponseHeader('Cache-Control', 'private, no-store');
    const answer = await visitorApi()
      .POST('/geocoding/search', { body: data })
      .catch(() => null);
    return answer?.data ?? { available: false, addresses: [] };
  });

export const findAddressAt = createServerFn({ method: 'POST' })
  .validator(pointInput)
  .handler(async ({ data }): Promise<ApiSchemas['AddressAtPoint']> => {
    setResponseHeader('Cache-Control', 'private, no-store');
    const answer = await visitorApi()
      .POST('/geocoding/reverse', { body: data })
      .catch(() => null);
    return answer?.data ?? { available: false, address: null };
  });
