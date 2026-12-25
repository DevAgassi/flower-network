import {
  Link,
  Outlet,
  createFileRoute,
  redirect,
  useLocation,
  useRouter,
} from '@tanstack/react-router';
import { useServerFn } from '@tanstack/react-start';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronsUpDown, CircleHelp, KeyRound, LogOut } from 'lucide-react';
import { useTranslations } from 'use-intl';
import { LanguageSwitcher } from '#/components/language-switcher';
import { RouteError } from '#/components/route-error';
import { Button } from '#/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#/components/ui/dropdown-menu';
import { docsIndexQuery } from '#/docs/query';
import { sectionOf, visibleNavItems } from '#/navigation';
import { logout } from '#/server/auth.functions';

export const Route = createFileRoute('/_app/_authed')({
  beforeLoad: ({ context }) => {
    const { me, setup } = context.session;
    if (!me) throw redirect({ to: '/login' });
    // Before the owner enters a price: it locks the currency.
    if (setup) throw redirect({ to: '/setup' });
    return { me };
  },
  errorComponent: RouteError,
  component: AuthedLayout,
});

function AuthedLayout() {
  const { me } = Route.useRouteContext();
  const t = useTranslations('nav');
  const roles = useTranslations('roles');
  const router = useRouter();
  const queryClient = useQueryClient();
  const signOut = useServerFn(logout);
  const pathname = useLocation({ select: (location) => location.pathname });
  const docs = useQuery(docsIndexQuery(me));
  // Help opens the section's guide, only when the user may read it.
  const guide = sectionOf(pathname)?.guide;
  const help =
    guide && docs.data?.some((doc) => doc.path === guide) ? guide : undefined;

  async function onSignOut() {
    await signOut();
    queryClient.removeQueries({ queryKey: ['session'] });
    await router.navigate({ to: '/login' });
    await router.invalidate();
  }

  return (
    <div className="flex min-h-screen">
      <aside className="bg-sidebar text-sidebar-foreground hidden w-56 shrink-0 border-r md:block">
        <nav aria-label={t('menu')} className="flex flex-col gap-1 p-3">
          {visibleNavItems(me.permissions).map((item) => (
            <Link
              key={item.to}
              to={item.to}
              activeOptions={{ exact: item.to === '/' }}
              className="hover:bg-sidebar-accent [&.active]:bg-sidebar-accent flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium [&.active]:font-semibold"
            >
              <item.icon className="size-4" />
              {t(item.labelKey)}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-4 border-b px-4 py-2">
          <nav
            aria-label={t('menu')}
            className="flex gap-3 text-sm font-medium md:hidden"
          >
            {visibleNavItems(me.permissions).map((item) => (
              <Link key={item.to} to={item.to}>
                {t(item.labelKey)}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {help && (
              <Button variant="ghost" size="sm" asChild>
                <Link to="/docs/$" params={{ _splat: help }}>
                  <CircleHelp />
                  {t('help')}
                </Link>
              </Button>
            )}
            {/* Next to the menu, not inside it: a Select inside a dropdown fights over focus. */}
            <LanguageSwitcher />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" aria-label={t('account')}>
                  <span className="flex flex-col items-end leading-tight">
                    <span className="text-sm font-medium">{me.name}</span>
                    <span className="text-muted-foreground text-xs">
                      {roles(me.role)}
                    </span>
                  </span>
                  <ChevronsUpDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="text-sm font-medium">{me.name}</div>
                  <div className="text-muted-foreground text-xs">
                    {me.email}
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link to="/account">
                    <KeyRound />
                    {t('changePassword')}
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onSignOut}>
                  <LogOut />
                  {t('signOut')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        <main className="flex-1 p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
