import {
  HeadContent,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router';
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools';
import { TanStackDevtools } from '@tanstack/react-devtools';
import { I18nProvider } from '@flower/i18n/react';
import { createTranslator } from 'use-intl/core';
import { getI18n } from '../i18n/i18n.functions';
import '../i18n/messages';

import TanStackQueryDevtools from '../integrations/tanstack-query/devtools';

import appCss from '../styles.css?url';

import type { QueryClient } from '@tanstack/react-query';

interface MyRouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<MyRouterContext>()({
  // The locale is decided once per navigation on the server (cookie, then Accept-Language).
  loader: () => getI18n(),
  staleTime: Infinity,
  head: ({ loaderData }) => ({
    meta: [
      {
        charSet: 'utf-8',
      },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1',
      },
      {
        title: loaderData
          ? createTranslator({
              locale: loaderData.locale,
              messages: loaderData.messages,
              namespace: 'meta',
            })('title')
          : 'Flower Network',
      },
    ],
    links: [
      {
        rel: 'stylesheet',
        href: appCss,
      },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  const i18n = Route.useLoaderData();
  return (
    <html lang={i18n?.locale ?? 'en'}>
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
            position: 'bottom-right',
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
