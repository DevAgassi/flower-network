import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { LIMITS } from '#/content/blocks';

/** The place of the page among the links of the footer; empty takes the link away. */
export function FooterCard({
  position,
  onSave,
}: {
  position: number | null;
  onSave: (position: number | null) => void;
}) {
  const t = useTranslations('content.footer');
  const [typed, setTyped] = useState(position === null ? '' : `${position}`);
  const id = useId();
  const next = typed.trim() === '' ? null : Number(typed);
  const valid =
    next === null ||
    (Number.isInteger(next) && next >= 1 && next <= LIMITS.footerPosition);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Label htmlFor={id}>{t('position')}</Label>
        <Input
          id={id}
          inputMode="numeric"
          value={typed}
          aria-invalid={!valid}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setTyped(event.target.value)}
        />
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {t('hint', { max: LIMITS.footerPosition })}
        </p>
        <Button
          variant="outline"
          disabled={!valid || next === position}
          onClick={() => onSave(next)}
        >
          {t('save')}
        </Button>
      </CardContent>
    </Card>
  );
}
