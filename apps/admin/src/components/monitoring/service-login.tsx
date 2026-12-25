import { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';
import { useTranslations } from 'use-intl';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu';

interface ServiceLoginProps {
  name: string;
  login: { user: string; password: string };
}

/** Sign-in of a local service: a press on a line copies its value. */
export function ServiceLogin({ name, login }: ServiceLoginProps) {
  const t = useTranslations('monitoring.services');
  const common = useTranslations('common');
  const [copied, setCopied] = useState<'user' | 'password' | null>(null);

  return (
    <DropdownMenu onOpenChange={() => setCopied(null)}>
      <DropdownMenuTrigger
        aria-label={t('login.show', { name })}
        title={t('login.show', { name })}
        className="hover:bg-accent -mr-2 shrink-0 rounded-md p-1.5"
      >
        <KeyRound aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t('login.title', { name })}</DropdownMenuLabel>
        {(['user', 'password'] as const).map((field) => (
          <DropdownMenuItem
            key={field}
            onSelect={async (event) => {
              // Stays open: the other value is usually needed next.
              event.preventDefault();
              await navigator.clipboard.writeText(login[field]);
              setCopied(field);
            }}
          >
            <span className="text-muted-foreground">{t(`login.${field}`)}</span>
            <code className="font-mono">{login[field]}</code>
            <span className="ml-auto pl-3">
              {copied === field ? <Check aria-hidden /> : <Copy aria-hidden />}
              <span className="sr-only">
                {copied === field ? common('copied') : common('copy')}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
