import type { TranslationTable } from '../i18n/content-translations.js';
import {
  optionTypeTranslations,
  optionValueTranslations,
  productMediaTranslations,
  productTranslations,
  taxonomyTranslations,
  taxonTranslations,
} from './catalog.schema.js';

/** Where the catalog's translated content lives (PLT-16). */
export const PRODUCT_TRANSLATIONS: TranslationTable<'name' | 'description'> = {
  table: productTranslations,
  owner: 'productId',
  fields: ['name', 'description'],
};

export const TAXONOMY_TRANSLATIONS: TranslationTable<'name'> = {
  table: taxonomyTranslations,
  owner: 'taxonomyId',
  fields: ['name'],
};

export const TAXON_TRANSLATIONS: TranslationTable<'name' | 'description'> = {
  table: taxonTranslations,
  owner: 'taxonId',
  fields: ['name', 'description'],
};

export const OPTION_TYPE_TRANSLATIONS: TranslationTable<'name'> = {
  table: optionTypeTranslations,
  owner: 'optionTypeId',
  fields: ['name'],
};

export const OPTION_VALUE_TRANSLATIONS: TranslationTable<'name'> = {
  table: optionValueTranslations,
  owner: 'optionValueId',
  fields: ['name'],
};

export const MEDIA_TRANSLATIONS: TranslationTable<'alt'> = {
  table: productMediaTranslations,
  owner: 'mediaId',
  fields: ['alt'],
};
