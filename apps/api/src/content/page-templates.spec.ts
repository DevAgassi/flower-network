import { pageContentSchema, pageProblems } from './content-blocks.js';
import { draftFrom, PAGE_TEMPLATES } from './page-templates.js';

describe('page templates', () => {
  it.each(PAGE_TEMPLATES)(
    '%s is a valid page that only its examples keep from publishing',
    (name) => {
      const { base, translations } = draftFrom(name, 'uk', ['en']);
      for (const content of [base, translations.en]) {
        expect(pageContentSchema.parse(content)).toEqual(content);
        const problems = pageProblems(content, new Set());
        expect(problems.length).toBeGreaterThan(0);
        expect(new Set(problems.map(({ problem }) => problem))).toEqual(
          new Set(['placeholder']),
        );
      }
      const ids = [base, translations.en].flatMap(({ blocks }) =>
        blocks.map(({ id }) => id),
      );
      expect(new Set(ids).size).toBe(ids.length);
    },
  );

  it('starts in English where the main language has no text', () => {
    const { base, translations } = draftFrom('delivery', 'pl', ['uk', 'de']);
    expect(base.title).toBe(draftFrom('delivery', 'en', []).base.title);
    expect(Object.keys(translations)).toEqual(['uk']);
  });
});
