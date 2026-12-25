import { type FormEvent, useMemo, useState } from 'react';
import { cashRoundingSteps } from '@flower/i18n';
import { useFormatMoney } from '@flower/i18n/react';
import { useLocale, useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import { SearchableSelect } from '#/components/searchable-select';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  countryOptions,
  currencyOptions,
  languageOptions,
  timeZoneOptions,
} from '#/settings/options';
import {
  type SettingsChanges,
  fieldsOf,
  toBody,
  toChanges,
} from '#/settings/payload';
import type { SettingsFields } from '#/settings/payload';
import type { ApiError } from '#/server/failure';
import type { NetworkSettings } from '#/server/settings.functions';

interface SettingsFormProps {
  settings: NetworkSettings;
  /** The deployed UI languages (LOCALES of the admin). */
  locales: readonly string[];
  /** Money exists (or the API just refused the currency with 409): the currency cannot change. */
  currencyLocked: boolean;
  error: ApiError | null;
  pending: boolean;
  /**
   * Text of the button in the first-run setup. With it the form can be sent
   * untouched, and it sends every field: the owner confirms what is shown.
   */
  confirmLabel?: string;
  onSubmit: (changes: SettingsChanges) => void;
}

/** Currency, country, time zone, language and counter rules of the network; the API repeats every check. */
export function SettingsForm({
  settings,
  locales,
  currencyLocked,
  error,
  pending,
  confirmLabel,
  onSubmit,
}: SettingsFormProps) {
  const t = useTranslations('settings');
  const common = useTranslations('common');
  const locale = useLocale();
  const formatMoney = useFormatMoney();
  const [fields, setFields] = useState<SettingsFields>(() =>
    fieldsOf(settings),
  );

  const currencies = useMemo(() => currencyOptions(locale), [locale]);
  const countries = useMemo(() => countryOptions(locale), [locale]);
  const timeZones = useMemo(
    () => timeZoneOptions(settings.timeZone, locale),
    [settings.timeZone, locale],
  );
  const appDefault = t('defaultLocale.appDefault');
  const languages = useMemo(
    () => languageOptions(locales, locale, appDefault),
    [locales, locale, appDefault],
  );

  const cashSteps = useMemo(
    () => [
      { value: '', label: t('cashRounding.off') },
      ...cashRoundingSteps(fields.currency).map((step) => ({
        value: String(step),
        label: formatMoney(BigInt(step), fields.currency),
      })),
    ],
    [fields.currency, formatMoney, t],
  );

  const changes = confirmLabel ? toBody(fields) : toChanges(fields, settings);
  const pristine = Object.keys(changes).length === 0;
  const set = (key: keyof SettingsFields) => (value: string) =>
    setFields((current) => ({ ...current, [key]: value }));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(changes);
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-6">
      <FormError error={error} />
      <SearchableSelect
        id="settings-currency"
        label={t('currency.label')}
        hint={t('currency.hint')}
        options={currencies}
        value={fields.currency}
        onChange={(value) =>
          setFields((current) => ({
            ...current,
            currency: value,
            // A step of the old currency may not fit the new one.
            cashRoundingStep: cashRoundingSteps(value).includes(
              Number(current.cashRoundingStep),
            )
              ? current.cashRoundingStep
              : '',
          }))
        }
        disabled={currencyLocked}
        note={currencyLocked ? t('currency.locked') : undefined}
      />
      <SearchableSelect
        id="settings-country"
        label={t('country.label')}
        options={countries}
        value={fields.country}
        onChange={set('country')}
      />
      <SearchableSelect
        id="settings-time-zone"
        label={t('timeZone.label')}
        hint={t('timeZone.hint')}
        options={timeZones}
        value={fields.timeZone}
        onChange={set('timeZone')}
      />
      <SearchableSelect
        id="settings-default-locale"
        label={t('defaultLocale.label')}
        hint={t('defaultLocale.hint')}
        options={languages}
        value={fields.defaultLocale}
        onChange={set('defaultLocale')}
      />
      <SearchableSelect
        id="settings-cash-rounding"
        label={t('cashRounding.label')}
        hint={t('cashRounding.hint')}
        options={cashSteps}
        value={fields.cashRoundingStep}
        onChange={set('cashRoundingStep')}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor="settings-discount-limit">
          {t('discountLimit.label')}
        </Label>
        <Input
          id="settings-discount-limit"
          type="number"
          required
          min={0}
          max={100}
          step={1}
          className="w-24"
          aria-describedby="settings-discount-limit-hint"
          value={fields.posDiscountLimitPercent}
          onChange={(event) =>
            set('posDiscountLimitPercent')(event.target.value)
          }
        />
        <p
          id="settings-discount-limit-hint"
          className="text-muted-foreground text-sm"
        >
          {t('discountLimit.hint')}
        </p>
      </div>
      <div>
        <Button type="submit" disabled={pending || pristine}>
          {confirmLabel ?? common('save')}
        </Button>
      </div>
    </form>
  );
}
