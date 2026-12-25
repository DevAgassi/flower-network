import { useId } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card';
import { cn } from '#/lib/utils';

/** Frame of a chart: its title, and a text instead of an empty drawing. */
export function ChartCard({
  title,
  empty,
  className,
  children,
}: {
  title: string;
  /** Shown instead of the chart when there is nothing to draw. */
  empty?: string | false;
  className?: string;
  children: React.ReactNode;
}) {
  const titleId = useId();
  return (
    <Card className={cn('min-w-0', className)}>
      <CardHeader>
        <CardTitle id={titleId} className="text-base">
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="min-w-0">
        {empty ? (
          <p className="text-muted-foreground">{empty}</p>
        ) : (
          <div role="group" aria-labelledby={titleId}>
            {children}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
