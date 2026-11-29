import { Injectable } from '@nestjs/common';

/** "Do I hold any amount of money?" — answered from the module's own tables. */
export type MoneySourceCheck = () => Promise<boolean>;

/**
 * Modules that store amounts register a check here (in `onModuleInit`); the
 * network currency is locked as soon as one of them reports data. The settings
 * module never queries other modules' tables.
 */
@Injectable()
export class MoneySourceRegistry {
  private readonly sources = new Map<string, MoneySourceCheck>();

  register(name: string, check: MoneySourceCheck): void {
    if (this.sources.has(name)) {
      throw new Error(`Money source "${name}" is already registered`);
    }
    this.sources.set(name, check);
  }

  /** True when any registered source holds an amount. */
  async hasMoney(): Promise<boolean> {
    for (const check of this.sources.values()) {
      if (await check()) {
        return true;
      }
    }
    return false;
  }
}
