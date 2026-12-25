import type { HolidayRule } from './holiday-dates.js';

// Holidays of a country that come with the software (CNT-05). A `code` is
// permanent: the import knows by it what is already in the calendar.

export interface HolidayText {
  name: string;
  description: string;
}

export interface ReadyHoliday {
  code: string;
  rule: HolidayRule;
  /** By language; English is there for a network whose language has none. */
  texts: { en: HolidayText } & Record<string, HolidayText>;
}

const SUNDAY = 7;
const fixed = (month: number, day: number): HolidayRule => ({
  type: 'fixed',
  month,
  day,
});
const sunday = (month: number, nth: number): HolidayRule => ({
  type: 'weekday',
  month,
  weekday: SUNDAY,
  nth,
});
const easter = (offset: number): HolidayRule => ({
  type: 'easter',
  calendar: 'orthodox',
  offset,
});

const UKRAINE: ReadyHoliday[] = [
  {
    code: 'new-year',
    rule: fixed(1, 1),
    texts: {
      uk: {
        name: 'Новий рік',
        description:
          'Зимові композиції з хвоєю й бавовною: у подарунок господарям і на святковий стіл.',
      },
      en: {
        name: 'New Year',
        description:
          'Winter arrangements with fir and cotton: for the hosts and for the festive table.',
      },
    },
  },
  {
    code: 'valentines-day',
    rule: fixed(2, 14),
    texts: {
      uk: {
        name: 'День святого Валентина',
        description:
          'Троянди й ніжні монобукети для коханої людини. Замовляйте заздалегідь: це найзавантаженіший день зими.',
      },
      en: {
        name: 'Valentine’s Day',
        description:
          'Roses and tender bouquets of one flower for the person you love. Order early: it is the busiest day of winter.',
      },
    },
  },
  {
    code: 'womens-day',
    rule: fixed(3, 8),
    texts: {
      uk: {
        name: 'Міжнародний жіночий день',
        description:
          'Тюльпани, мімоза й весняні букети для мами, дружини, подруги та колег.',
      },
      en: {
        name: 'International Women’s Day',
        description:
          'Tulips, mimosa and spring bouquets for mothers, wives, friends and colleagues.',
      },
    },
  },
  {
    code: 'palm-sunday',
    rule: easter(-7),
    texts: {
      uk: {
        name: 'Вербна неділя',
        description: 'Гілочки верби й весняні букети за тиждень до Великодня.',
      },
      en: {
        name: 'Palm Sunday',
        description:
          'Willow branches and spring bouquets a week before Easter.',
      },
    },
  },
  {
    code: 'easter',
    rule: easter(0),
    texts: {
      uk: {
        name: 'Великдень',
        description:
          'Світлі композиції на святковий стіл і букет, з яким ідуть у гості до рідних.',
      },
      en: {
        name: 'Easter',
        description:
          'Light arrangements for the festive table and a bouquet to bring to your family.',
      },
    },
  },
  {
    code: 'mothers-day',
    rule: sunday(5, 2),
    texts: {
      uk: {
        name: 'День матері',
        description:
          'Півонії, троянди та її улюблені квіти. Якщо мама далеко, букет привезе кур’єр.',
      },
      en: {
        name: 'Mother’s Day',
        description:
          'Peonies, roses and the flowers she loves. If she is far away, a courier brings the bouquet.',
      },
    },
  },
  {
    code: 'trinity',
    rule: easter(49),
    texts: {
      uk: {
        name: 'Трійця',
        description: 'Зелень, польові квіти й трави, якими прикрашають дім.',
      },
      en: {
        name: 'Trinity Sunday',
        description: 'Greenery, wild flowers and herbs to decorate the home.',
      },
    },
  },
  {
    code: 'fathers-day',
    rule: sunday(6, 3),
    texts: {
      uk: {
        name: 'День батька',
        description:
          'Стриманий букет або рослина в горщику: чоловікам теж дарують квіти.',
      },
      en: {
        name: 'Father’s Day',
        description:
          'A restrained bouquet or a potted plant: men are given flowers too.',
      },
    },
  },
  {
    code: 'knowledge-day',
    rule: fixed(9, 1),
    texts: {
      uk: {
        name: 'День знань',
        description:
          'Букети для вчителів і першокласників: айстри, гладіолуси, соняшники.',
      },
      en: {
        name: 'Knowledge Day',
        description:
          'Bouquets for teachers and first graders: asters, gladioli, sunflowers.',
      },
    },
  },
  {
    code: 'teachers-day',
    rule: sunday(10, 1),
    texts: {
      uk: {
        name: 'День вчителя',
        description: 'Осінній букет на знак подяки вчителям і вихователям.',
      },
      en: {
        name: 'Teachers’ Day',
        description: 'An autumn bouquet to thank teachers and educators.',
      },
    },
  },
  {
    code: 'saint-nicholas-day',
    rule: fixed(12, 6),
    texts: {
      uk: {
        name: 'День святого Миколая',
        description:
          'Невеликий букет або композиція до подарунка під подушкою.',
      },
      en: {
        name: 'Saint Nicholas Day',
        description:
          'A small bouquet or an arrangement to go with the gift under the pillow.',
      },
    },
  },
  {
    code: 'christmas',
    rule: fixed(12, 25),
    texts: {
      uk: {
        name: 'Різдво Христове',
        description:
          'Хвойні вінки, пуансетія та композиції зі свічками для родинного столу.',
      },
      en: {
        name: 'Christmas',
        description:
          'Fir wreaths, poinsettias and arrangements with candles for the family table.',
      },
    },
  },
];

const BY_COUNTRY: Record<string, readonly ReadyHoliday[]> = { UA: UKRAINE };

/** Empty for a country without a list. */
export const readyHolidays = (country: string): readonly ReadyHoliday[] =>
  Object.hasOwn(BY_COUNTRY, country) ? BY_COUNTRY[country] : [];
