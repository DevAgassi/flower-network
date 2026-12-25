import { useTranslations } from 'use-intl';
import { type PageContent, problemPlace } from '#/content/blocks';
import { MAIN } from '#/content/editor';
import type { PageProblem } from '#/server/failure';

/** What keeps the page from being published, each place a button that leads to it. */
export function PageProblems({
  problems,
  versions,
  languageName,
  onOpen,
}: {
  problems: readonly PageProblem[];
  versions: Readonly<Record<string, PageContent>>;
  languageName: (locale: string | null) => string;
  onOpen: (problem: PageProblem) => void;
}) {
  const t = useTranslations('content.problems');
  const types = useTranslations('content.types');

  function describe(problem: PageProblem): string {
    const { block, item, field } = problemPlace(problem.path);
    const type = versions[problem.locale ?? MAIN]?.blocks.find(
      (other) => other.id === problem.blockId,
    )?.type;
    const named = { field: t(`fields.${field ?? 'other'}`) };
    const what =
      problem.problem === 'unknown_category'
        ? t('unknownCategory')
        : problem.problem === 'placeholder'
          ? t('placeholder', named)
          : t('empty', named);
    return [
      languageName(problem.locale),
      block !== null &&
        t('block', { number: block, type: type ? types(type) : '' }),
      item !== null && t('item', { number: item }),
      what,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  if (!problems.length) return null;
  return (
    <ul className="list-disc pl-5">
      {problems.map((problem) => (
        <li key={`${problem.locale}:${problem.path}`}>
          <button
            type="button"
            className="text-left underline underline-offset-4"
            onClick={() => onOpen(problem)}
          >
            {describe(problem)}
          </button>
        </li>
      ))}
    </ul>
  );
}
