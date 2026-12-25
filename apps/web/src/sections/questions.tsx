import { useId } from 'react';
import { ChevronIcon } from '#/components/icons';

export interface Question {
  ask: string;
  answer: string;
}

/**
 * Questions with answers, one open at a time, the first at the start. Native
 * `details` with a common name: it works before the page is hydrated and the
 * browser's search finds a closed answer.
 */
export function Questions({
  title,
  questions,
}: {
  title: string;
  questions: Question[];
}) {
  const group = useId();
  if (!questions.length) return null;
  return (
    <section className="grid gap-[18px] lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start lg:gap-14">
      <h2 className="section-title">{title}</h2>
      <div className="border-t border-line">
        {questions.map((question, index) => (
          <details
            key={index}
            name={group}
            open={index === 0}
            className="group border-b border-line"
          >
            <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-4 py-3 [&::-webkit-details-marker]:hidden">
              <h3 className="min-w-0 text-[17px] leading-[1.35] font-medium">
                {question.ask}
              </h3>
              <ChevronIcon className="flex-none group-open:rotate-180" />
            </summary>
            <p className="max-w-[640px] pr-9 pb-[18px] whitespace-pre-line text-stone">
              {question.answer}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
