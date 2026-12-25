import { getRouteApi, useRouter } from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'use-intl';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '#/components/ui/select';
import { nativeName } from '#/i18n/native-name';
import { setLocale } from '#/server/auth.functions';

const appRoute = getRouteApi('/_app');

export function LanguageSwitcher() {
  const t = useTranslations('common');
  const locale = useLocale();
  const { session } = appRoute.useRouteContext();
  const router = useRouter();
  const queryClient = useQueryClient();
  const save = useServerFn(setLocale);

  return (
    <Select
      value={locale}
      onValueChange={async (value) => {
        await save({ data: { locale: value } });
        await queryClient.invalidateQueries({ queryKey: ['session'] });
        await router.invalidate();
      }}
    >
      <SelectTrigger size="sm" aria-label={t('language')} className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {session.i18n.locales.map((tag) => (
          <SelectItem key={tag} value={tag} lang={tag}>
            {nativeName(tag)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
