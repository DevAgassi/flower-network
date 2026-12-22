import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { CAPTCHA_PROVIDER, type CaptchaProvider } from './captcha-provider.js';
import { Captcha, CaptchaMetrics } from './captcha.service.js';
import { TurnstileCaptchaProvider } from './turnstile-captcha.provider.js';

/**
 * Captcha of public forms (IAM-04), chosen by `CAPTCHA_PROVIDER`. The config
 * schema guarantees the keys of the chosen provider.
 */
@Module({
  providers: [
    {
      provide: CAPTCHA_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): CaptchaProvider | null => {
        switch (config.get('CAPTCHA_PROVIDER', { infer: true })) {
          case 'none':
            return null;
          case 'turnstile':
            return new TurnstileCaptchaProvider({
              siteKey: config.get('TURNSTILE_SITE_KEY', { infer: true })!,
              secretKey: config.get('TURNSTILE_SECRET_KEY', { infer: true })!,
            });
        }
      },
    },
    CaptchaMetrics,
    Captcha,
  ],
  exports: [Captcha],
})
export class CaptchaModule {}
