import { createFileRoute, redirect } from '@tanstack/react-router';

/**
 * Short address of the contact link in a phone message (IAM-09), like
 * `/{locale}/s` of the sign-in link: `/{locale}/a#<token>` leads to the page
 * that adds the number to the signed-in account.
 */
export const Route = createFileRoute('/$locale/a')({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$locale/account/contact/confirm',
      params: { locale: params.locale },
    });
  },
});
