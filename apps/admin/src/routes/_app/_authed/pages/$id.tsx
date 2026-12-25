import { createFileRoute } from '@tanstack/react-router';
import { EditContent } from '#/components/content/edit-content';
import { getContentLanguages } from '#/server/content.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/pages/$id')({
  loader: async () => {
    const [languages, trees] = await Promise.all([
      getContentLanguages(),
      listCategoryTrees(),
    ]);
    return { languages, trees };
  },
  component: EditPage,
});

function EditPage() {
  const { id } = Route.useParams();
  return <EditContent {...Route.useLoaderData()} id={id} kind="page" />;
}
