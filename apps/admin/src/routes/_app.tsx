import { useEffect } from 'react';
import { Outlet, createFileRoute } from '@tanstack/react-router';
import { I18nProvider } from '@flower/i18n/react';
import { createTranslator } from 'use-intl/core';
import { ApiUnreachable } from '#/components/api-unreachable';
import { Spinner } from '#/components/spinner';
import { CurrencyProvider } from '#/documents/currency';
import type { SessionState } from '#/server/auth.functions';
import { sessionQuery } from '#/session';

// Pathless layout below the root: loads the session (who is signed in, which
// language) in the browser and provides the i18n context to every page.
export const Route = createFileRoute('/_app')({
  // fetchQuery, not ensureQueryData: it refetches a query that was invalidated
  // (after sign-in, sign-out or a language change) and reuses a fresh one.
  beforeLoad: async ({ context }) => ({
    session: await context.queryClient.fetchQuery(sessionQuery),
  }),
  head: ({ match }) => {
    // The prerendered shell runs `head` before beforeLoad: there is no session yet.
    const i18n = (match.context as { session?: SessionState }).session?.i18n;
    if (!i18n) return {};
    return {
      meta: [
        {
          title: createTranslator({
            locale: i18n.locale,
            messages: i18n.messages,
            namespace: 'meta',
          })('title'),
        },
      ],
    };
  },
  pendingComponent: Spinner,
  errorComponent: ApiUnreachable,
  component: AppLayout,
});

function AppLayout() {
  const { session } = Route.useRouteContext();
  const { i18n } = session;

  useEffect(() => {
    document.documentElement.lang = i18n.locale;
  }, [i18n.locale]);

  return (
    <I18nProvider
      locale={i18n.locale}
      messages={i18n.messages}
      timeZone={i18n.timeZone}
      now={i18n.now}
    >
      <CurrencyProvider currency={i18n.currency}>
        <Outlet />
      </CurrencyProvider>
    </I18nProvider>
  );
}
