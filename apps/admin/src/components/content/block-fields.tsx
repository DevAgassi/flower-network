import { useTranslations } from 'use-intl';
import {
  type Block,
  type BlockOf,
  type BlockType,
  DRAWINGS,
  LIMITS,
  newCard,
  newQuestion,
  newRow,
  newStep,
  newTable,
  PLACES,
  TONES,
} from '#/content/blocks';
import { SearchableSelect } from '#/components/searchable-select';
import { Checkbox } from '#/components/ui/checkbox';
import { Label } from '#/components/ui/label';
import type { CategoryTree } from '#/server/taxonomies.functions';
import {
  ChoiceField,
  ItemsField,
  LinkField,
  OptionalTextField,
  TextField,
} from './fields';
import { PhotoField } from './photo-field';

interface FieldsProps<T extends BlockType> {
  block: BlockOf<T>;
  set: (patch: Partial<BlockOf<T>>) => void;
}

/** The fields of one block by its type. */
export function BlockFields({
  block,
  trees,
  onChange,
}: {
  block: Block;
  trees: readonly CategoryTree[];
  onChange: (block: Block) => void;
}) {
  const props = <T extends BlockType>(typed: BlockOf<T>): FieldsProps<T> => ({
    block: typed,
    set: (patch) => onChange({ ...typed, ...patch }),
  });
  switch (block.type) {
    case 'text':
      return <TextFields {...props<'text'>(block)} />;
    case 'photo':
      return <PhotoFields {...props<'photo'>(block)} />;
    case 'banner':
      return <BannerFields {...props<'banner'>(block)} />;
    case 'cards':
      return <CardsFields {...props<'cards'>(block)} />;
    case 'questions':
      return <QuestionsFields {...props<'questions'>(block)} />;
    case 'facts':
      return <FactsFields {...props<'facts'>(block)} />;
    case 'steps':
      return <StepsFields {...props<'steps'>(block)} />;
    case 'products':
      return <ProductsFields {...props<'products'>(block)} trees={trees} />;
    case 'stores':
      return <SettingsFields {...props<'stores'>(block)} />;
    case 'delivery':
      return <SettingsFields {...props<'delivery'>(block)} />;
  }
}

/** A block that shows data of the stores: only its heading is written here. */
function SettingsFields({
  block,
  set,
}: FieldsProps<'stores'> | FieldsProps<'delivery'>) {
  const t = useTranslations('content.fields');
  return (
    <TextField
      label={t('title')}
      hint={t(block.type === 'stores' ? 'storesHint' : 'deliveryHint')}
      value={block.title}
      max={LIMITS.title}
      onChange={(title) => set({ title })}
    />
  );
}

function TextFields({ block, set }: FieldsProps<'text'>) {
  const t = useTranslations('content.fields');
  return (
    <>
      <OptionalTextField
        label={t('titleOptional')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <TextField
        label={t('body')}
        hint={t('bodyHint')}
        value={block.body}
        max={LIMITS.markdown}
        rows={8}
        onChange={(body) => set({ body })}
      />
    </>
  );
}

function PhotoFields({ block, set }: FieldsProps<'photo'>) {
  const t = useTranslations('content.fields');
  return (
    <>
      <PhotoField
        label={t('photo')}
        mediaId={block.mediaId}
        onChange={(mediaId) => set({ mediaId })}
      />
      <OptionalTextField
        label={t('alt')}
        hint={t('altHint')}
        value={block.alt}
        max={LIMITS.line}
        onChange={(alt) => set({ alt })}
      />
      <OptionalTextField
        label={t('caption')}
        value={block.caption}
        max={LIMITS.line}
        onChange={(caption) => set({ caption })}
      />
    </>
  );
}

function BannerFields({ block, set }: FieldsProps<'banner'>) {
  const t = useTranslations('content.fields');
  const places = useTranslations('content.places');
  const { link } = block;
  const linkId = `${block.id}-link`;
  return (
    <>
      <TextField
        label={t('title')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <OptionalTextField
        label={t('textOptional')}
        value={block.text}
        max={LIMITS.paragraph}
        rows={3}
        onChange={(text) => set({ text })}
      />
      <div className="flex items-center gap-2">
        <Checkbox
          id={linkId}
          checked={link !== null}
          onCheckedChange={(checked) =>
            set({ link: checked === true ? { label: '', href: '' } : null })
          }
        />
        <Label htmlFor={linkId}>{t('withLink')}</Label>
      </div>
      {link && (
        <>
          <TextField
            label={t('linkLabel')}
            value={link.label}
            max={LIMITS.title}
            onChange={(label) => set({ link: { ...link, label } })}
          />
          <LinkField
            label={t('href')}
            value={link.href}
            onChange={(href) => set({ link: { ...link, href } })}
          />
        </>
      )}
      <ToneField value={block.tone} onChange={(tone) => set({ tone })} />
      <PhotoField
        label={t('photoOptional')}
        mediaId={block.mediaId}
        onChange={(mediaId) => set({ mediaId })}
      />
      <ChoiceField
        label={t('place')}
        value={block.place}
        options={PLACES.map((value) => ({ value, label: places(value) }))}
        onChange={(place) => set({ place })}
      />
    </>
  );
}

function CardsFields({ block, set }: FieldsProps<'cards'>) {
  const t = useTranslations('content.fields');
  return (
    <>
      <TextField
        label={t('title')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <ItemsField
        items={block.items}
        itemName={(number) => t('card', { number })}
        addLabel={t('addCard')}
        newItem={newCard}
        onChange={(items) => set({ items })}
      >
        {(card, setCard) => (
          <>
            <TextField
              label={t('cardLabel')}
              value={card.label}
              max={LIMITS.title}
              onChange={(label) => setCard({ label })}
            />
            <OptionalTextField
              label={t('textOptional')}
              value={card.text}
              max={LIMITS.line}
              onChange={(text) => setCard({ text })}
            />
            <LinkField
              label={t('href')}
              value={card.href}
              onChange={(href) => setCard({ href })}
            />
            <ToneField
              value={card.tone}
              onChange={(tone) => setCard({ tone })}
            />
            <PhotoField
              label={t('photoOptional')}
              mediaId={card.mediaId}
              onChange={(mediaId) => setCard({ mediaId })}
            />
          </>
        )}
      </ItemsField>
    </>
  );
}

function QuestionsFields({ block, set }: FieldsProps<'questions'>) {
  const t = useTranslations('content.fields');
  return (
    <>
      <TextField
        label={t('title')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <ItemsField
        items={block.items}
        itemName={(number) => t('question', { number })}
        addLabel={t('addQuestion')}
        newItem={newQuestion}
        onChange={(items) => set({ items })}
      >
        {(item, setItem) => (
          <>
            <TextField
              label={t('ask')}
              value={item.ask}
              max={LIMITS.line}
              onChange={(ask) => setItem({ ask })}
            />
            <TextField
              label={t('answer')}
              value={item.answer}
              max={LIMITS.paragraph}
              rows={3}
              onChange={(answer) => setItem({ answer })}
            />
          </>
        )}
      </ItemsField>
    </>
  );
}

function FactsFields({ block, set }: FieldsProps<'facts'>) {
  const t = useTranslations('content.fields');
  return (
    <ItemsField
      items={block.tables}
      itemName={(number) => t('table', { number })}
      addLabel={t('addTable')}
      newItem={newTable}
      max={LIMITS.tables}
      onChange={(tables) => set({ tables })}
    >
      {(table, setTable) => (
        <>
          <TextField
            label={t('title')}
            value={table.title}
            max={LIMITS.title}
            onChange={(title) => setTable({ title })}
          />
          <ItemsField
            items={table.rows}
            itemName={(number) => t('row', { number })}
            addLabel={t('addRow')}
            newItem={newRow}
            onChange={(rows) => setTable({ rows })}
          >
            {(row, setRow) => (
              <>
                <TextField
                  label={t('rowName')}
                  value={row.name}
                  max={LIMITS.title}
                  onChange={(name) => setRow({ name })}
                />
                <TextField
                  label={t('rowValue')}
                  value={row.value}
                  max={LIMITS.line}
                  onChange={(value) => setRow({ value })}
                />
                <OptionalTextField
                  label={t('rowNote')}
                  value={row.note}
                  max={LIMITS.title}
                  onChange={(note) => setRow({ note })}
                />
              </>
            )}
          </ItemsField>
        </>
      )}
    </ItemsField>
  );
}

function StepsFields({ block, set }: FieldsProps<'steps'>) {
  const t = useTranslations('content.fields');
  const drawings = useTranslations('content.drawings');
  return (
    <>
      <TextField
        label={t('title')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <ToneField value={block.tone} onChange={(tone) => set({ tone })} />
      <ItemsField
        items={block.items}
        itemName={(number) => t('step', { number })}
        addLabel={t('addStep')}
        newItem={newStep}
        onChange={(items) => set({ items })}
      >
        {(step, setStep) => (
          <>
            <ChoiceField
              label={t('drawing')}
              value={step.drawing}
              options={DRAWINGS.map((value) => ({
                value,
                label: drawings(value),
              }))}
              onChange={(drawing) => setStep({ drawing })}
            />
            <TextField
              label={t('title')}
              value={step.title}
              max={LIMITS.title}
              onChange={(title) => setStep({ title })}
            />
            <TextField
              label={t('text')}
              value={step.text}
              max={LIMITS.paragraph}
              rows={2}
              onChange={(text) => setStep({ text })}
            />
          </>
        )}
      </ItemsField>
    </>
  );
}

function ProductsFields({
  block,
  set,
  trees,
}: FieldsProps<'products'> & { trees: readonly CategoryTree[] }) {
  const t = useTranslations('content.fields');
  return (
    <>
      <TextField
        label={t('title')}
        value={block.title}
        max={LIMITS.title}
        onChange={(title) => set({ title })}
      />
      <SearchableSelect
        id={`${block.id}-taxon`}
        label={t('category')}
        hint={t('categoryHint')}
        options={taxonOptions(trees)}
        value={block.taxonId ?? ''}
        onChange={(taxonId) => set({ taxonId: taxonId || null })}
      />
    </>
  );
}

function ToneField({
  value,
  onChange,
}: {
  value: (typeof TONES)[number];
  onChange: (tone: (typeof TONES)[number]) => void;
}) {
  const t = useTranslations('content.fields');
  const tones = useTranslations('content.tones');
  return (
    <ChoiceField
      label={t('tone')}
      value={value}
      options={TONES.map((tone) => ({ value: tone, label: tones(tone) }))}
      onChange={onChange}
    />
  );
}

/** Every category as "Tree / Parent / Name". */
export function taxonOptions(trees: readonly CategoryTree[]) {
  return trees.flatMap(({ taxonomy, taxons }) => {
    const names = new Map(taxons.map(({ path, name }) => [path, name]));
    return taxons.map(({ id, path }) => {
      const steps = path.split('.');
      const parents = steps.map((_, i) =>
        names.get(steps.slice(0, i + 1).join('.')),
      );
      return {
        value: id,
        label: [taxonomy.name, ...parents.filter(Boolean)].join(' / '),
      };
    });
  });
}
