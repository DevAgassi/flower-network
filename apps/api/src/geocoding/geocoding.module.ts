import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { GEOCODER, type Geocoder } from './geocoder.js';
import { GeocodingController } from './geocoding.controller.js';
import { Geocoding, GeocodingMetrics } from './geocoding.service.js';
import { PhotonGeocoder } from './photon.geocoder.js';

/** Address search of the delivery forms, chosen by `GEOCODING_PROVIDER`. */
@Module({
  controllers: [GeocodingController],
  providers: [
    {
      provide: GEOCODER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): Geocoder | null => {
        switch (config.get('GEOCODING_PROVIDER', { infer: true })) {
          case 'none':
            return null;
          case 'photon':
            return new PhotonGeocoder({
              url: config.get('PHOTON_URL', { infer: true }),
            });
        }
      },
    },
    GeocodingMetrics,
    Geocoding,
  ],
})
export class GeocodingModule {}
