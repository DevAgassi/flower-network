import { useTranslations } from 'use-intl';
import { type DocKind, isKnownModule } from './library';

/** Labels of modules and kinds; a module without a catalog entry shows its folder name. */
export function useDocLabels() {
  const modules = useTranslations('docs.modules');
  const kinds = useTranslations('docs.kinds');
  return {
    module: (module: string) =>
      isKnownModule(module) ? modules(module) : module,
    kind: (kind: DocKind) => kinds(kind),
  };
}
