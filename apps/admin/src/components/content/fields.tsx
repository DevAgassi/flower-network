import { type ReactNode, useId } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { isHref, LIMITS, moved } from '#/content/blocks';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import { Textarea } from '#/components/ui/textarea';

// Fields of the page editor (CNT-02): a label, a value, a change.

interface TextFieldProps {
  label: string;
  value: string;
  max: number;
  hint?: string;
  /** Several lines; the number is how many are seen at first. */
  rows?: number;
  onChange: (value: string) => void;
}

export function TextField({
  label,
  value,
  max,
  hint,
  rows,
  onChange,
}: TextFieldProps) {
  const id = useId();
  const field = {
    id,
    value,
    maxLength: max,
    'aria-describedby': hint ? `${id}-hint` : undefined,
  };
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {rows ? (
        <Textarea
          {...field}
          rows={rows}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input {...field} onChange={(event) => onChange(event.target.value)} />
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A text that may be absent: an empty field is null. */
export function OptionalTextField({
  value,
  onChange,
  ...rest
}: Omit<TextFieldProps, 'value' | 'onChange'> & {
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <TextField
      {...rest}
      value={value ?? ''}
      onChange={(next) => onChange(next === '' ? null : next)}
    />
  );
}

/** An address a page may lead to; a wrong one is said at once. */
export function LinkField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('content.fields');
  const id = useId();
  const wrong = !isHref(value);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        maxLength={LIMITS.href}
        aria-invalid={wrong}
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.value)}
      />
      <p
        id={`${id}-hint`}
        className={`text-sm ${wrong ? 'text-destructive' : 'text-muted-foreground'}`}
      >
        {wrong ? t('hrefWrong') : t('hrefHint')}
      </p>
    </div>
  );
}

export function ChoiceField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger id={id} className="w-full max-w-sm">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** Buttons that move something in its list and take it out. */
export function OrderButtons({
  name,
  index,
  total,
  onMove,
  onRemove,
}: {
  /** What is moved, for screen readers. */
  name: string;
  index: number;
  total: number;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}) {
  const t = useTranslations('content.fields');
  return (
    <div className="flex gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={index === 0}
        aria-label={t('moveUp', { name })}
        onClick={() => onMove(-1)}
      >
        <ChevronUp />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={index === total - 1}
        aria-label={t('moveDown', { name })}
        onClick={() => onMove(1)}
      >
        <ChevronDown />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={t('remove', { name })}
        onClick={onRemove}
      >
        <Trash2 />
      </Button>
    </div>
  );
}

/** A list inside a block: cards, questions, steps, rows of a table. */
export function ItemsField<T>({
  items,
  itemName,
  addLabel,
  newItem,
  max = LIMITS.items,
  onChange,
  children,
}: {
  items: readonly T[];
  itemName: (number: number) => string;
  addLabel: string;
  newItem: () => T;
  max?: number;
  onChange: (items: T[]) => void;
  /** The fields of one item; `set` changes the named ones. */
  children: (item: T, set: (patch: Partial<T>) => void) => ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {items.map((item, index) => (
          // The items have no ids, and everything in them is controlled.
          <li key={index} className="flex flex-col gap-3 rounded-md border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium">{itemName(index + 1)}</span>
              <OrderButtons
                name={itemName(index + 1)}
                index={index}
                total={items.length}
                onMove={(delta) => onChange(moved(items, index, delta))}
                onRemove={() => onChange(items.filter((_, i) => i !== index))}
              />
            </div>
            {children(item, (patch) =>
              onChange(
                items.map((other, i) =>
                  i === index ? { ...other, ...patch } : other,
                ),
              ),
            )}
          </li>
        ))}
      </ol>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={items.length >= max}
        onClick={() => onChange([...items, newItem()])}
      >
        {addLabel}
      </Button>
    </div>
  );
}
