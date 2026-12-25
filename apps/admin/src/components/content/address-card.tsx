import { useId, useState } from 'react';
import { useTranslations } from 'use-intl';
import { Button } from '#/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { LIMITS } from '#/content/blocks';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The address of the page; permanent once visitors could open it. */
export function AddressCard({
  slug,
  locked,
  onSave,
}: {
  slug: string;
  locked: boolean;
  onSave: (slug: string) => void;
}) {
  const t = useTranslations('content.address');
  const common = useTranslations('common');
  const [typed, setTyped] = useState(slug);
  const id = useId();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Label htmlFor={id}>{common('slug')}</Label>
        <Input
          id={id}
          value={locked ? slug : typed}
          readOnly={locked}
          maxLength={LIMITS.slug}
          aria-invalid={!locked && !SLUG.test(typed)}
          aria-describedby={`${id}-hint`}
          onChange={(event) => setTyped(event.target.value)}
        />
        <p id={`${id}-hint`} className="text-muted-foreground text-sm">
          {locked ? t('locked') : common('slugHint')}
        </p>
        {!locked && (
          <Button
            variant="outline"
            disabled={typed === slug || !SLUG.test(typed)}
            onClick={() => onSave(typed)}
          >
            {t('save')}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
