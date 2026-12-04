import { type FormEvent, useState } from 'react';
import { useTranslations } from 'use-intl';
import { FormError } from '#/components/form-error';
import {
  LocationPicker,
  TaxonPicker,
} from '#/components/promotion-rule-pickers';
import { ProductPicker } from '#/components/promotion-product-picker';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { Switch } from '#/components/ui/switch';
import { Textarea } from '#/components/ui/textarea';
import { useCurrency } from '#/documents/currency';
import {
  ACTION_TYPES,
  type ActionFields,
  type DiscountMode,
  type PromotionFields,
  type PromotionProblem,
  RULE_TYPES,
  type RuleFields,
  fieldsOf,
  missingTypes,
  newAction,
  newRule,
  toBody,
} from '#/promotions/payload';
import type { Location } from '#/server/locations.functions';
import type { ApiError } from '#/server/failure';
import type {
  ProductName,
  Promotion,
  PromotionInput,
} from '#/server/promotions.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';

interface PromotionFormProps {
  /** Existing promotion (edit) or nothing (create). */
  promotion?: Promotion;
  locations: Location[];
  trees: CategoryTree[];
  /** Names of the products of the saved product rule. */
  productNames: ProductName[];
  submitLabel: string;
  error: ApiError | null;
  pending: boolean;
  onSubmit: (body: PromotionInput) => void;
}

/** Fields shared by "new promotion" and "edit promotion". The API repeats every check. */
export function PromotionForm({
  promotion,
  locations,
  trees,
  productNames,
  submitLabel,
  error,
  pending,
  onSubmit,
}: PromotionFormProps) {
  const t = useTranslations('promotions.form');
  const problemsText = useTranslations('promotions.problems');
  const common = useTranslations('common');
  const currency = useCurrency();
  const [fields, setFields] = useState<PromotionFields>(() =>
    fieldsOf(promotion, currency),
  );
  const [names, setNames] = useState<Record<string, string>>(() =>
    Object.fromEntries(productNames.map(({ id, name }) => [id, name])),
  );
  const [problems, setProblems] = useState<PromotionProblem[]>([]);

  function set<K extends keyof PromotionFields>(
    key: K,
    value: PromotionFields[K],
  ) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  function setRule(index: number, rule: RuleFields) {
    set(
      'rules',
      fields.rules.map((current, i) => (i === index ? rule : current)),
    );
  }

  function setAction(index: number, action: ActionFields) {
    set(
      'actions',
      fields.actions.map((current, i) => (i === index ? action : current)),
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = toBody(
      fields,
      currency,
      promotion && {
        startsAt: promotion.startsAt,
        expiresAt: promotion.expiresAt,
      },
    );
    if (!result.ok) {
      setProblems(result.problems);
      return;
    }
    setProblems([]);
    onSubmit(result.body);
  }

  const addableRules = missingTypes(RULE_TYPES, fields.rules);
  const addableActions = missingTypes(ACTION_TYPES, fields.actions);

  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-6">
      <FormError error={error} />
      {problems.length > 0 && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <ul className="list-disc pl-4">
              {problems.map((problem) => (
                <li key={problem}>{problemsText(problem)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="promotion-name">{t('name')}</Label>
        <Input
          id="promotion-name"
          value={fields.name}
          maxLength={120}
          required
          pattern=".*\S.*"
          title={common('notBlank')}
          onChange={(event) => set('name', event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="promotion-description">{t('description')}</Label>
        <Textarea
          id="promotion-description"
          value={fields.description}
          maxLength={2000}
          onChange={(event) => set('description', event.target.value)}
        />
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id="promotion-active"
          checked={fields.active}
          onCheckedChange={(checked) => set('active', checked)}
        />
        <Label htmlFor="promotion-active">{t('active')}</Label>
      </div>
      <p className="text-muted-foreground -mt-4 text-sm">{t('activeHint')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="promotion-starts">{t('startsAt')}</Label>
          <Input
            id="promotion-starts"
            type="datetime-local"
            value={fields.startsAt}
            onChange={(event) => set('startsAt', event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="promotion-expires">{t('expiresAt')}</Label>
          <Input
            id="promotion-expires"
            type="datetime-local"
            value={fields.expiresAt}
            onChange={(event) => set('expiresAt', event.target.value)}
          />
        </div>
      </div>
      <p className="text-muted-foreground -mt-4 text-sm">{t('periodHint')}</p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="promotion-usage-limit">{t('usageLimit')}</Label>
        <Input
          id="promotion-usage-limit"
          inputMode="numeric"
          className="max-w-40"
          value={fields.usageLimit}
          pattern="([0-9]+)?"
          title={t('usageLimitHint')}
          onChange={(event) => set('usageLimit', event.target.value)}
        />
        <p className="text-muted-foreground text-sm">{t('usageLimitHint')}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('conditions.title')}</CardTitle>
          <CardDescription>{t('conditions.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {fields.rules.length === 0 && (
            <p className="text-muted-foreground text-sm">
              {t('conditions.none')}
            </p>
          )}
          {fields.rules.map((rule, index) => (
            <div
              key={rule.type}
              className="flex flex-col gap-3 rounded-md border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">
                  {t(`ruleTypes.${rule.type}`)}
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    set(
                      'rules',
                      fields.rules.filter((_, i) => i !== index),
                    )
                  }
                >
                  {t('remove')}
                </Button>
              </div>
              {rule.type === 'item_total' && (
                <MoneyField
                  id="promotion-min-amount"
                  label={t('minAmount')}
                  value={rule.minAmount}
                  currency={currency}
                  onChange={(value) =>
                    setRule(index, { ...rule, minAmount: value })
                  }
                />
              )}
              {rule.type === 'product' && (
                <ProductPicker
                  ids={rule.productIds}
                  names={names}
                  onNamesFound={(found) =>
                    setNames((current) => ({
                      ...current,
                      ...Object.fromEntries(
                        found.map(({ id, name }) => [id, name]),
                      ),
                    }))
                  }
                  onChange={(ids) =>
                    setRule(index, { ...rule, productIds: ids })
                  }
                />
              )}
              {rule.type === 'taxon' && (
                <TaxonPicker
                  ids={rule.taxonIds}
                  trees={trees}
                  onChange={(ids) => setRule(index, { ...rule, taxonIds: ids })}
                />
              )}
              {rule.type === 'location' && (
                <LocationPicker
                  ids={rule.locationIds}
                  locations={locations}
                  onChange={(ids) =>
                    setRule(index, { ...rule, locationIds: ids })
                  }
                />
              )}
            </div>
          ))}
          {addableRules.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-sm">
                {t('addCondition')}
              </span>
              {addableRules.map((type) => (
                <Button
                  key={type}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => set('rules', [...fields.rules, newRule(type)])}
                >
                  {t(`ruleTypes.${type}`)}
                </Button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('rewards.title')}</CardTitle>
          <CardDescription>{t('rewards.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {fields.actions.length === 0 && (
            <p className="text-muted-foreground text-sm">{t('rewards.none')}</p>
          )}
          {fields.actions.map((action, index) => (
            <div
              key={action.type}
              className="flex flex-col gap-3 rounded-md border p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">
                  {t(`actionTypes.${action.type}`)}
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    set(
                      'actions',
                      fields.actions.filter((_, i) => i !== index),
                    )
                  }
                >
                  {t('remove')}
                </Button>
              </div>
              {action.type !== 'free_shipping' && (
                <DiscountEditor
                  idPrefix={`promotion-${action.type}`}
                  perUnit={action.type === 'line_discount'}
                  mode={action.mode}
                  value={action.value}
                  currency={currency}
                  onChange={(mode, value) =>
                    setAction(index, { ...action, mode, value })
                  }
                />
              )}
              {action.type === 'free_shipping' && (
                <p className="text-muted-foreground text-sm">
                  {t('freeShippingHint')}
                </p>
              )}
              {action.type === 'line_discount' && (
                <p className="text-muted-foreground text-sm">
                  {t('lineDiscountHint')}
                </p>
              )}
            </div>
          ))}
          {addableActions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-sm">
                {t('addReward')}
              </span>
              {addableActions.map((type) => (
                <Button
                  key={type}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    set('actions', [...fields.actions, newAction(type)])
                  }
                >
                  {t(`actionTypes.${type}`)}
                </Button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div>
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface MoneyFieldProps {
  id: string;
  label: string;
  value: string;
  currency: string;
  onChange: (value: string) => void;
}

function MoneyField({ id, label, value, currency, onChange }: MoneyFieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode="decimal"
          className="max-w-40"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="text-muted-foreground text-sm">{currency}</span>
      </div>
    </div>
  );
}

interface DiscountEditorProps {
  idPrefix: string;
  /** A line discount's amount is per unit. */
  perUnit: boolean;
  mode: DiscountMode;
  value: string;
  currency: string;
  onChange: (mode: DiscountMode, value: string) => void;
}

/** Percent or amount of a discount: a toggle and one value field. Switching the mode clears the value. */
function DiscountEditor({
  idPrefix,
  perUnit,
  mode,
  value,
  currency,
  onChange,
}: DiscountEditorProps) {
  const t = useTranslations('promotions.form');
  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2" role="group" aria-label={t('discountKind')}>
        {(['percent', 'amount'] as const).map((kind) => (
          <Button
            key={kind}
            type="button"
            size="sm"
            variant={mode === kind ? 'default' : 'outline'}
            aria-pressed={mode === kind}
            onClick={() => kind !== mode && onChange(kind, '')}
          >
            {kind === 'percent' ? t('percent') : t('amount')}
          </Button>
        ))}
      </div>
      {mode === 'percent' ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${idPrefix}-value`}>{t('percentValue')}</Label>
          <div className="flex items-center gap-2">
            <Input
              id={`${idPrefix}-value`}
              inputMode="numeric"
              className="max-w-40"
              value={value}
              onChange={(event) => onChange(mode, event.target.value)}
            />
            <span className="text-muted-foreground text-sm">%</span>
          </div>
        </div>
      ) : (
        <MoneyField
          id={`${idPrefix}-value`}
          label={perUnit ? t('amountPerUnit') : t('amountValue')}
          value={value}
          currency={currency}
          onChange={(next) => onChange(mode, next)}
        />
      )}
    </div>
  );
}
