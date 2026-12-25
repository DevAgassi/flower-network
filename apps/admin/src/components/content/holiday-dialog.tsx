import { type FormEvent, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useLocale, useTranslations } from 'use-intl';
import { nestTaxons, type TaxonNode } from '#/catalog/tree';
import { FormError } from '#/components/form-error';
import { Button } from '#/components/ui/button';
import { Checkbox } from '#/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { LIMITS } from '#/content/blocks';
import {
  calendarNames,
  daysIn,
  EASTER_CALENDARS,
  fieldsOf,
  MAX_EASTER_OFFSET,
  NTHS,
  RULE_TYPES,
  type RuleFields,
  ruleOf,
} from '#/content/holiday-rule';
import { nativeName } from '#/i18n/native-name';
import type { ApiError } from '#/server/failure';
import {
  type ArticleChoice,
  createHoliday,
  type Holiday,
  updateHoliday,
} from '#/server/holidays.functions';
import type { CategoryTree } from '#/server/taxonomies.functions';
import { ChoiceField, TextField } from './fields';

export interface HolidayTarget {
  /** Nothing creates a new one. */
  holiday?: Holiday;
}

interface Choices {
  /** Languages the texts can be translated to. */
  locales: readonly string[];
  trees: readonly CategoryTree[];
  articles: readonly ArticleChoice[];
  onClose: () => void;
  /** Called after a successful save, before the dialog closes. */
  onSaved: () => Promise<unknown>;
}

/** Create or edit a day of the holiday calendar. */
export function HolidayDialog({
  target,
  ...choices
}: Choices & { target: HolidayTarget | null }) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => !open && choices.onClose()}
    >
      <DialogContent>
        {/* Mounted only while open: every opening starts from the saved values. */}
        {target && <HolidayForm {...target} {...choices} />}
      </DialogContent>
    </Dialog>
  );
}

/** Value of the option that leads nowhere: a select has no empty one. */
const NONE = 'none';
const orNull = (text: string) => text.trim() || null;

function HolidayForm({
  holiday,
  locales,
  trees,
  articles,
  onClose,
  onSaved,
}: HolidayTarget & Choices) {
  const t = useTranslations('content.holidays');
  const common = useTranslations('common');
  const create = useServerFn(createHoliday);
  const update = useServerFn(updateHoliday);
  const [name, setName] = useState(holiday?.name ?? '');
  const [description, setDescription] = useState(holiday?.description ?? '');
  const [fields, setFields] = useState(() => fieldsOf(holiday?.rule));
  const [taxonId, setTaxonId] = useState(holiday?.taxonId ?? NONE);
  const [articleId, setArticleId] = useState(holiday?.articleId ?? NONE);
  const [shown, setShown] = useState(holiday?.shown ?? true);
  const [texts, setTexts] = useState(() =>
    Object.fromEntries(
      locales.map((locale) => {
        const text = holiday?.translations[locale];
        return [
          locale,
          { name: text?.name ?? '', description: text?.description ?? '' },
        ];
      }),
    ),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  const rule = ruleOf(fields);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rule) return;
    setPending(true);
    setError(null);
    const body = {
      name: name.trim(),
      description: orNull(description),
      rule,
      taxonId: taxonId === NONE ? null : taxonId,
      articleId: articleId === NONE ? null : articleId,
      shown,
    };
    try {
      const result = holiday
        ? await update({
            data: {
              id: holiday.id,
              ...body,
              translations: Object.fromEntries(
                Object.entries(texts).map(([locale, text]) => {
                  const translated = {
                    name: orNull(text.name),
                    description: orNull(text.description),
                  };
                  return [
                    locale,
                    translated.name || translated.description
                      ? translated
                      : null,
                  ];
                }),
              ),
            },
          })
        : await create({ data: body });
      if (!result.ok) return setError(result.error);
      await onSaved();
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{t(holiday ? 'edit' : 'add')}</DialogTitle>
      </DialogHeader>
      <FormError error={error} />
      <TextField
        label={common('name')}
        value={name}
        max={LIMITS.holidayName}
        onChange={setName}
      />
      <TextField
        label={t('description')}
        hint={t('descriptionHint')}
        value={description}
        max={LIMITS.holidayDescription}
        rows={3}
        onChange={setDescription}
      />
      <RuleEditor
        fields={fields}
        wrong={!rule}
        onChange={(change) => setFields((now) => ({ ...now, ...change }))}
      />
      <ChoiceField
        label={t('category')}
        value={taxonId}
        options={[
          { value: NONE, label: t('noCategory') },
          ...trees.flatMap(({ taxonomy, taxons }) =>
            taxonOptions(nestTaxons(taxons), taxonomy.name),
          ),
        ]}
        onChange={setTaxonId}
      />
      <ChoiceField
        label={t('article')}
        value={articleId}
        options={[
          { value: NONE, label: t('noArticle') },
          ...articles.map(({ id, title, live }) => ({
            value: id,
            label: live ? title : t('notLive', { title }),
          })),
        ]}
        onChange={setArticleId}
      />
      {holiday ? (
        locales.map((locale) => {
          const language = nativeName(locale);
          const change = (text: { name?: string; description?: string }) =>
            setTexts((now) => ({
              ...now,
              [locale]: { ...now[locale], ...text },
            }));
          return (
            <fieldset key={locale} className="flex flex-col gap-4">
              <legend className="mb-2 text-sm font-medium">
                {t('translation', { language })}
              </legend>
              <TextField
                label={t('nameIn', { language })}
                value={texts[locale].name}
                max={LIMITS.holidayName}
                onChange={(text) => change({ name: text })}
              />
              <TextField
                label={t('descriptionIn', { language })}
                value={texts[locale].description}
                max={LIMITS.holidayDescription}
                rows={3}
                onChange={(text) => change({ description: text })}
              />
            </fieldset>
          );
        })
      ) : (
        <p className="text-muted-foreground text-sm">{t('createHint')}</p>
      )}
      <div className="flex items-center gap-2">
        <Checkbox
          id="holiday-shown"
          checked={shown}
          onCheckedChange={(checked) => setShown(checked === true)}
        />
        <Label htmlFor="holiday-shown">{t('shownField')}</Label>
      </div>
      <DialogFooter>
        <Button type="submit" disabled={pending || !name.trim() || !rule}>
          {common('save')}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Occasions › Love": the names on the way to a category. */
function taxonOptions(
  nodes: readonly TaxonNode[],
  parent: string,
): { value: string; label: string }[] {
  return nodes.flatMap(({ taxon, children }) => {
    const label = `${parent} › ${taxon.name}`;
    return [{ value: taxon.id, label }, ...taxonOptions(children, label)];
  });
}

const numbers = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);

function RuleEditor({
  fields,
  wrong,
  onChange,
}: {
  fields: RuleFields;
  wrong: boolean;
  onChange: (change: Partial<RuleFields>) => void;
}) {
  const t = useTranslations('content.holidays');
  const names = calendarNames(useLocale());
  const { type, month } = fields;
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-2 text-sm font-medium">{t('when')}</legend>
      <ChoiceField
        label={t('ruleType')}
        value={type}
        options={RULE_TYPES.map((value) => ({
          value,
          label: t(`types.${value}`),
        }))}
        onChange={(next) => onChange({ type: next })}
      />
      {type !== 'easter' && (
        <ChoiceField
          label={t('month')}
          value={String(month)}
          options={numbers(12).map((number) => ({
            value: String(number),
            label: names.month(number),
          }))}
          onChange={(next) => onChange({ month: Number(next) })}
        />
      )}
      {type === 'fixed' && (
        <NumberField
          id="holiday-day"
          label={t('day')}
          hint={t('dayHint', { max: daysIn(month) })}
          min={1}
          max={daysIn(month)}
          value={fields.day}
          wrong={wrong}
          onChange={(day) => onChange({ day })}
        />
      )}
      {type === 'weekday' && (
        <>
          <ChoiceField
            label={t('weekday')}
            value={String(fields.weekday)}
            options={numbers(7).map((number) => ({
              value: String(number),
              label: names.weekday(number),
            }))}
            onChange={(next) => onChange({ weekday: Number(next) })}
          />
          <ChoiceField
            label={t('nth')}
            value={fields.nth}
            options={NTHS.map((value) => ({
              value,
              label: t('nthOption', { nth: value }),
            }))}
            onChange={(nth) => onChange({ nth })}
          />
        </>
      )}
      {type === 'easter' && (
        <>
          <ChoiceField
            label={t('calendar')}
            value={fields.calendar}
            options={EASTER_CALENDARS.map((value) => ({
              value,
              label: t(`calendars.${value}`),
            }))}
            onChange={(calendar) => onChange({ calendar })}
          />
          <NumberField
            id="holiday-offset"
            label={t('offset')}
            hint={t('offsetHint', { max: MAX_EASTER_OFFSET })}
            min={-MAX_EASTER_OFFSET}
            max={MAX_EASTER_OFFSET}
            value={fields.offset}
            wrong={wrong}
            onChange={(offset) => onChange({ offset })}
          />
        </>
      )}
    </fieldset>
  );
}

function NumberField({
  id,
  label,
  hint,
  wrong,
  onChange,
  ...input
}: {
  id: string;
  label: string;
  hint: string;
  min: number;
  max: number;
  value: string;
  wrong: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        {...input}
        id={id}
        type="number"
        step={1}
        required
        aria-invalid={wrong}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p
        id={`${id}-hint`}
        className={`text-sm ${wrong ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {hint}
      </p>
    </div>
  );
}
