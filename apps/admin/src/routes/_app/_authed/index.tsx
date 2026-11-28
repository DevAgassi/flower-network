import { Link, createFileRoute } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '#/components/ui/card';
import { NAV_ITEMS, visibleNavItems } from '#/navigation';

export const Route = createFileRoute('/_app/_authed/')({
  component: Home,
});

function Home() {
  const { me } = Route.useRouteContext();
  const t = useTranslations('home');
  const nav = useTranslations('nav');
  const roles = useTranslations('roles');
  // The home page itself is not a "section" to open.
  const sections = visibleNavItems(me.permissions, NAV_ITEMS).filter(
    (item) => item.to !== '/',
  );

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">
          {t('greeting', { name: me.name })}
        </h1>
        <p className="text-muted-foreground">
          {t('signedInAs', { role: roles(me.role) })}
        </p>
      </div>
      <section aria-labelledby="sections" className="flex flex-col gap-3">
        <h2 id="sections" className="text-lg font-medium">
          {t('sections')}
        </h2>
        {sections.length === 0 ? (
          <p className="text-muted-foreground">{t('empty')}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {sections.map((item) => (
              <Link key={item.to} to={item.to}>
                <Card className="hover:bg-accent transition-colors">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <item.icon className="size-4" />
                      {nav(item.labelKey)}
                    </CardTitle>
                    {item.descriptionKey && (
                      <CardDescription>
                        {t(item.descriptionKey)}
                      </CardDescription>
                    )}
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
