import { Loader2 } from 'lucide-react';

/** Neutral pending state: no text, so it needs no locale. */
export function Spinner() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Loader2 className="text-muted-foreground size-6 animate-spin" />
    </div>
  );
}
