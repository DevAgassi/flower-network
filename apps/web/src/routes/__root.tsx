import {
  HeadContent,
  Scripts,
  createRootRouteWithContext,
  useMatch,
  useParams,
} from '@tanstack/react-router';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import { TanStackDevtools } from '@tanstack/react-devtools';
import { I18nProvider } from '@flower/i18n/react';
import '../i18n/messages';

import { errorLocale } from '../components/error-page';
import TanStackQueryDevtools from '../integrations/tanstack-query/devtools';

import appCss from '../styles.css?url';

import type { QueryClient } from '@tanstack/react-query';

interface MyRouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  head: () => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      { title: 'Flower Network' },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
  // Outside a locale (`/de/…`, `/nope`): no catalog is loaded, so the text
  // is not translated.
  notFoundComponent: () => (
    <main className="p-8">
      <h1 className="section-title">Page not found</h1>
      <p className="mt-4">
        <a className="underline" href="/">
          Flower Network
        </a>
      </p>
    </main>
  ),
});

function RootDocument({ children }: { children: React.ReactNode }) {
  // The locale lives in the URL (STF-01): the `/$locale` layout loads it.
  const i18n = useMatch({
    from: '/$locale',
    shouldThrow: false,
    select: (match) => match.loaderData,
  });
  // When the layout failed (error page), the URL's locale names the language.
  const { locale: param } = useParams({ strict: false });
  return (
    <html lang={i18n?.locale ?? errorLocale(param)}>
      <head>
        <HeadContent />
      </head>
      <body>
        {i18n ? (
          <I18nProvider
            locale={i18n.locale}
            messages={i18n.messages}
            timeZone={i18n.timeZone}
            now={i18n.now}
          >
            {children}
          </I18nProvider>
        ) : (
          children
        )}
        <TanStackDevtools
          config={{
            // At the bottom it would cover a tab of the phone's tab bar.
            position: 'middle-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
            TanStackQueryDevtools,
          ]}
        />
        <Scripts />
      </body>
    </html>
  );
}
