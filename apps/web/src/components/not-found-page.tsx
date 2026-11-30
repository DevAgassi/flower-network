import { Link, useParams } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';

/** 404 inside a locale (rendered in the layout): an unknown category or product, or a hidden product. */
export function NotFoundPage() {
  const t = useTranslations('notFound');
  const { locale } = useParams({ strict: false });
  return (
    <div className="py-6">
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      {locale && (
        <p className="mt-4">
          <Link className="underline" to="/$locale" params={{ locale }}>
            {t('home')}
          </Link>
        </p>
      )}
    </div>
  );
}
