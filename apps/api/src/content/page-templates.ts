import { randomUUID } from 'node:crypto';
import type {
  ContentBlock,
  PageContent,
  PageVersions,
} from './content-blocks.js';

// Texts a new page can start from (CNT-03). What the network has to decide or
// check itself, a term above all, is an example in `[[ ]]`: `pageProblems`
// refuses to publish a page that still has one. Prices, addresses and hours
// are never written here, the blocks `delivery` and `stores` show them.

export const PAGE_TEMPLATES = ['delivery', 'returns', 'contacts'] as const;
export type PageTemplate = (typeof PAGE_TEMPLATES)[number];

/** A block without its id, which every page gets of its own. */
export type BlockDraft = ContentBlock extends infer B
  ? B extends ContentBlock
    ? Omit<B, 'id'>
    : never
  : never;

interface TemplateText {
  title: string;
  seoDescription: string;
  blocks: BlockDraft[];
}

/** By language; English is there for a network whose language has none. */
type Template = { en: TemplateText } & Record<string, TemplateText>;

const TEMPLATES: Record<PageTemplate, Template> = {
  delivery: {
    uk: {
      title: 'Доставка та оплата',
      seoDescription:
        'Скільки коштує доставка квітів, коли приїде кур’єр і як оплатити замовлення.',
      blocks: [
        {
          type: 'text',
          title: null,
          body: 'Букет збирає флорист магазину. Кур’єр привозить його у час, який ви обираєте під час оформлення.',
        },
        { type: 'delivery', title: 'Скільки коштує доставка' },
        {
          type: 'text',
          title: 'Самовивіз',
          body: 'Забрати замовлення в [магазині](/stores) можна безкоштовно. Ми повідомимо, коли букет буде готовий.',
        },
        {
          type: 'text',
          title: 'Оплата',
          body: '- Замовлення з доставкою оплачують карткою на сайті.\n- Самовивіз можна оплатити на сайті або в магазині.\n\nНа оплату на сайті є 15 хвилин, після цього замовлення скасовується.',
        },
        {
          type: 'questions',
          title: 'Часті питання',
          items: [
            {
              ask: 'Чи можна надіслати букет іншій людині?',
              answer:
                'Так. Вкажіть ім’я й телефон отримувача. Можна додати текст листівки та не називати себе.',
            },
            {
              ask: 'Що буде, якщо отримувача немає вдома?',
              answer:
                '[[Кур’єр зателефонує отримувачу й зачекає 10 хвилин. Якщо зустрітися не вдасться, букет чекатиме в магазині.]]',
            },
          ],
        },
      ],
    },
    en: {
      title: 'Delivery and payment',
      seoDescription:
        'How much flower delivery costs, when the courier comes and how to pay.',
      blocks: [
        {
          type: 'text',
          title: null,
          body: 'A florist of the store makes the bouquet. A courier brings it at the time you choose at checkout.',
        },
        { type: 'delivery', title: 'How much delivery costs' },
        {
          type: 'text',
          title: 'Pickup',
          body: 'Picking an order up in a [store](/stores) is free. We will tell you when the bouquet is ready.',
        },
        {
          type: 'text',
          title: 'Payment',
          body: '- An order with delivery is paid by card on the site.\n- A pickup order can be paid on the site or in the store.\n\nYou have 15 minutes to pay on the site, then the order is cancelled.',
        },
        {
          type: 'questions',
          title: 'Common questions',
          items: [
            {
              ask: 'Can I send a bouquet to someone else?',
              answer:
                'Yes. Enter the name and the phone of the recipient. You can add the text of a card and stay anonymous.',
            },
            {
              ask: 'What if the recipient is not at home?',
              answer:
                '[[The courier calls the recipient and waits 10 minutes. If they cannot meet, the bouquet waits in the store.]]',
            },
          ],
        },
      ],
    },
  },
  returns: {
    uk: {
      title: 'Повернення та скарги',
      seoDescription:
        'Що робити, якщо букет не сподобався або зів’яв, і як повертаються гроші.',
      blocks: [
        {
          type: 'text',
          title: 'Якщо з квітами щось не так',
          body: 'Напишіть або зателефонуйте нам протягом [[24 годин]] після отримання. Додайте номер замовлення та фото букета. Телефони й пошта є на сторінці [контактів](/contacts).',
        },
        {
          type: 'text',
          title: 'Що ми зробимо',
          body: '[[Ми замінимо букет або повернемо гроші, повністю чи частково. Рішення повідомимо протягом одного дня.]]',
        },
        {
          type: 'text',
          title: 'Скасування замовлення',
          body: '[[Замовлення можна скасувати, доки його не передали кур’єру. Для цього зателефонуйте в магазин.]]',
        },
        {
          type: 'text',
          title: 'Як повертаються гроші',
          body: 'Гроші за оплату карткою повертаються на ту саму картку. Банк зараховує їх протягом [[трьох банківських днів]].',
        },
        {
          type: 'text',
          title: 'Ваші права',
          body: '[[Повернення та обмін товару відбуваються за Законом України «Про захист прав споживачів».]]',
        },
      ],
    },
    en: {
      title: 'Returns and complaints',
      seoDescription:
        'What to do when a bouquet is not right or has wilted, and how money is returned.',
      blocks: [
        {
          type: 'text',
          title: 'If something is wrong with the flowers',
          body: 'Write to us or call within [[24 hours]] of receiving them. Add the number of the order and a photo of the bouquet. Our phones and email are on the page of [contacts](/contacts).',
        },
        {
          type: 'text',
          title: 'What we will do',
          body: '[[We replace the bouquet or return the money, in full or in part. We tell you our decision within one day.]]',
        },
        {
          type: 'text',
          title: 'Cancelling an order',
          body: '[[An order can be cancelled until it is given to the courier. Call the store to do it.]]',
        },
        {
          type: 'text',
          title: 'How money is returned',
          body: 'Money paid by card returns to the same card. The bank adds it within [[three banking days]].',
        },
        {
          type: 'text',
          title: 'Your rights',
          body: '[[Goods are returned and exchanged under the consumer protection law of the country.]]',
        },
      ],
    },
  },
  contacts: {
    uk: {
      title: 'Контакти',
      seoDescription: 'Адреси, телефони та години роботи наших магазинів.',
      blocks: [
        { type: 'stores', title: 'Наші магазини' },
        {
          type: 'text',
          title: 'Написати нам',
          body: 'Пошта: [[hello@example.com]]. Відповідаємо [[щодня з 9:00 до 20:00]].\n\nЩодо замовлення найшвидше допоможе магазин, у якому його збирають: зателефонуйте туди й назвіть номер замовлення.',
        },
        {
          type: 'text',
          title: 'Продавець',
          body: '[[Назва компанії, код, юридична адреса]]',
        },
      ],
    },
    en: {
      title: 'Contacts',
      seoDescription: 'Addresses, phones and opening hours of our stores.',
      blocks: [
        { type: 'stores', title: 'Our stores' },
        {
          type: 'text',
          title: 'Write to us',
          body: 'Email: [[hello@example.com]]. We answer [[every day from 9:00 to 20:00]].\n\nFor an order, the store that makes it helps fastest: call it and say the number of the order.',
        },
        {
          type: 'text',
          title: 'Seller',
          body: '[[Name of the company, its code, legal address]]',
        },
      ],
    },
  },
};

const contentOf = ({
  title,
  seoDescription,
  blocks,
}: TemplateText): PageContent => ({
  title,
  seoTitle: null,
  seoDescription,
  blocks: blocks.map((block) => ({ ...block, id: randomUUID() })),
});

/** Whether a template has a text in the language of `locale` (`uk-UA` is `uk`). */
const textIn = (
  template: Template,
  locale: string,
): TemplateText | undefined => {
  const language = locale.toLowerCase().split('-')[0];
  return Object.hasOwn(template, language) ? template[language] : undefined;
};

/** The draft of a new page: `main` is the language of its default version, `others` can have versions of their own. */
export function draftFrom(
  name: PageTemplate,
  main: string,
  others: readonly string[],
): PageVersions {
  const template = TEMPLATES[name];
  return {
    base: contentOf(textIn(template, main) ?? template.en),
    translations: Object.fromEntries(
      others.flatMap((locale) => {
        const text = textIn(template, locale);
        return text ? [[locale, contentOf(text)]] : [];
      }),
    ),
  };
}
