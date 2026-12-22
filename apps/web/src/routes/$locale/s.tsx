import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * Short address of the sign-in link in a phone message (IAM-05), which is
 * billed by its length: `/{locale}/s#<token>` leads to the confirm page. The
 * server never sees the token; the browser carries the fragment over the
 * redirect.
 */
export const Route = createFileRoute('/$locale/s')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$locale/account/sign-in/confirm',
      params: { locale: params.locale },
    });
  },
});
