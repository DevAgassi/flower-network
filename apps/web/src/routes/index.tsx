import { createFileRoute, redirect } from '@tanstack/react-router';
import { getPreferredLocale } from '#/i18n/i18n.functions';

/**
 * `/` has no content of its own: it sends the visitor to the home page in
 * their language (cookie, then Accept-Language, then the network default).
 * 302, because the answer depends on the visitor.
 */
export const Route = createFileRoute('/')({
  beforeLoad: async () => {
    const locale = await getPreferredLocale();
    throw redirect({
      to: '/$locale',
      params: { locale },
      statusCode: 302,
    });
  },
});
