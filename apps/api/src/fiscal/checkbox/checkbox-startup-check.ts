import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.module.js';
import { LocationsService } from '../../locations/locations.service.js';
import { SettingsService } from '../../settings/settings.service.js';

/**
 * Startup check of `FISCAL_PROVIDER=checkbox` (FSC-03), after the config
 * itself was validated: Checkbox registers UAH only, so another network
 * currency stops the app; active stores without a register are fiscalized
 * nowhere, which is allowed but worth a warning.
 */
@Injectable()
export class CheckboxStartupCheck implements OnApplicationBootstrap {
  private readonly logger = new Logger(CheckboxStartupCheck.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly settings: SettingsService,
    private readonly locations: LocationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.config.get('FISCAL_PROVIDER', { infer: true }) !== 'checkbox') {
      return;
    }
    const { currency } = await this.settings.read();
    if (currency !== 'UAH') {
      throw new Error(
        `FISCAL_PROVIDER=checkbox registers UAH only; the network currency is ${currency}`,
      );
    }
    const registers = this.config.get('CHECKBOX_REGISTERS', { infer: true });
    const without = (await this.locations.activeStoreNames()).filter(
      (store) => !(store.id in registers),
    );
    if (without.length > 0) {
      this.logger.warn(
        `Active stores without a Checkbox register are not fiscalized: ${without
          .map((store) => `${store.name} (${store.id})`)
          .join(', ')}`,
      );
    }
  }
}
