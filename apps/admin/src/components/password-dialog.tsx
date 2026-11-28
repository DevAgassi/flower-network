import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { Alert, AlertDescription } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog';

interface PasswordDialogProps {
  kind: 'created' | 'reset';
  name: string;
  password: string;
  onClose: () => void;
}

/** Shows a generated password once. It cannot be dismissed by accident: only the button closes it. */
export function PasswordDialog({
  kind,
  name,
  password,
  onClose,
}: PasswordDialogProps) {
  const t = useTranslations('staff.password');
  const common = useTranslations('common');
  const [copied, setCopied] = useState(false);

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onInteractOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {kind === 'created' ? t('createdTitle') : t('resetTitle')}
          </DialogTitle>
          <DialogDescription>{t('description', { name })}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <code
            aria-label={t('label')}
            className="bg-muted flex-1 rounded-md px-3 py-2 font-mono text-base break-all select-all"
          >
            {password}
          </code>
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(password);
              setCopied(true);
            }}
          >
            {copied ? <Check /> : <Copy />}
            {copied ? common('copied') : common('copy')}
          </Button>
        </div>
        <Alert variant="destructive">
          <AlertDescription>{t('warning')}</AlertDescription>
        </Alert>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {common('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
