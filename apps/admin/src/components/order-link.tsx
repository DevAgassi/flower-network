import { Link } from '@tanstack/react-router';

/** An order number that opens the order page (`orders:read`). */
export function OrderLink({ number }: { number: string }) {
  return (
    <Link
      to="/orders/$number"
      params={{ number }}
      className="underline-offset-4 hover:underline"
    >
      {number}
    </Link>
  );
}
