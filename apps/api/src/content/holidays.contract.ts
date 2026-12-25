import { z } from 'zod';
import {
  translationsPatch,
  translationsView,
} from '../i18n/translations.contract.js';
import {
  EASTER_CALENDARS,
  type HolidayRule,
  MAX_EASTER_OFFSET,
} from './holiday-dates.js';

// The holiday calendar (CNT-05): when flowers are given.

export const holidayIdSchema = z.uuid().toLowerCase();

const NAME_MAX = 100;
const DESCRIPTION_MAX = 300;

/** 29 February is refused: it is not a day of every year. */
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const month = z.number().int().min(1).max(12);

const holidayRuleSchema = z
  .discriminatedUnion('type', [
    z
      .strictObject({
        type: z.literal('fixed'),
        month,
        day: z.number().int().min(1).max(31),
      })
      .refine(({ month: of, day }) => day <= DAYS[of - 1], {
        path: ['day'],
        message: 'Not a day of this month in every year',
      })
      .meta({
        id: 'HolidayFixedRule',
        description: 'The same day every year',
      }),
    z
      .strictObject({
        type: z.literal('weekday'),
        month,
        weekday: z
          .number()
          .int()
          .min(1)
          .max(7)
          .meta({ description: 'Monday is 1, Sunday is 7' }),
        nth: z
          .union([z.literal([1, 2, 3, 4]), z.literal(-1)])
          .meta({ description: '1 to 4 from the start; -1 is the last one' }),
      })
      .meta({
        id: 'HolidayWeekdayRule',
        description: 'A weekday of a month: the second Sunday of May',
      }),
    z
      .strictObject({
        type: z.literal('easter'),
        calendar: z.enum(EASTER_CALENDARS),
        offset: z
          .number()
          .int()
          .min(-MAX_EASTER_OFFSET)
          .max(MAX_EASTER_OFFSET)
          .meta({ description: 'Days after Easter; before it when negative' }),
      })
      .meta({
        id: 'HolidayEasterRule',
        description: 'So many days from Easter',
      }),
  ])
  .meta({
    id: 'HolidayRule',
    description: 'How the date is found every year',
  }) satisfies z.ZodType<HolidayRule>;

const nextDate = z.iso.date().meta({
  example: '2027-03-08',
  description:
    'The nearest day of the holiday, today included, in the time zone of the network',
});

export const holidaySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    rule: holidayRuleSchema,
    nextDate,
    taxonId: z
      .uuid()
      .nullable()
      .meta({ description: 'Category with the flowers for it' }),
    articleId: z
      .uuid()
      .nullable()
      .meta({ description: 'Article of the blog about it' }),
    shown: z.boolean().meta({ description: 'Whether visitors see it' }),
    translations: translationsView(
      ['name', 'description'],
      'HolidayTranslation',
    ),
  })
  .meta({ id: 'Holiday' });
export type HolidayDto = z.infer<typeof holidaySchema>;

export const holidayListSchema = z
  .object({
    country: z.string().meta({
      example: 'UA',
      description: 'Country of the network settings; the list is of it only',
    }),
    readyMissing: z.number().int().meta({
      description:
        'Entries of the ready list of the country that are not in the calendar; 0 also when there is no such list',
    }),
    items: z.array(holidaySchema).meta({ description: 'By `nextDate`' }),
  })
  .meta({ id: 'HolidayList' });
export type HolidayListDto = z.infer<typeof holidayListSchema>;

const fields = {
  name: z.string().trim().min(1).max(NAME_MAX),
  description: z
    .string()
    .trim()
    .max(DESCRIPTION_MAX)
    .transform((text) => text || null)
    .nullable()
    .meta({ description: 'What is given and to whom' }),
  rule: holidayRuleSchema,
  taxonId: z.uuid().toLowerCase().nullable(),
  articleId: z.uuid().toLowerCase().nullable(),
  shown: z.boolean(),
};

export const createHolidayRequestSchema = z
  .object({
    ...fields,
    description: fields.description.default(null),
    taxonId: fields.taxonId.default(null),
    articleId: fields.articleId.default(null),
    shown: fields.shown.default(true),
  })
  .meta({ id: 'CreateHolidayRequest' });
export type CreateHolidayRequest = z.infer<typeof createHolidayRequestSchema>;

export const updateHolidayRequestSchema = z
  .object({
    ...fields,
    translations: translationsPatch(
      { name: NAME_MAX, description: DESCRIPTION_MAX },
      'HolidayTranslationInput',
    ),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change')
  .meta({ id: 'UpdateHolidayRequest' });
export type UpdateHolidayRequest = z.infer<typeof updateHolidayRequestSchema>;

export const holidayImportSchema = z
  .object({ added: z.number().int() })
  .meta({ id: 'HolidayImport' });
export type HolidayImportDto = z.infer<typeof holidayImportSchema>;

// ---- Public, for the storefront ----

export const storefrontHolidayListSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.uuid(),
            date: nextDate,
            name: z.string(),
            description: z.string().nullable(),
            taxonId: z.uuid().nullable(),
            article: z
              .object({ slug: z.string(), title: z.string() })
              .nullable()
              .meta({
                id: 'StorefrontHolidayArticle',
                description: 'Null when there is none on the site',
              }),
          })
          .meta({ id: 'StorefrontHoliday' }),
      )
      .meta({ description: 'By date; each holiday once' }),
  })
  .meta({ id: 'StorefrontHolidayList' });
export type StorefrontHolidayListDto = z.infer<
  typeof storefrontHolidayListSchema
>;
