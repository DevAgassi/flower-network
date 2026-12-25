import { createFileRoute } from '@tanstack/react-router';
import { EditContent } from '#/components/content/edit-content';
import { getContentLanguages } from '#/server/content.functions';
import { listContentTopics } from '#/server/content-topics.functions';
import { listCategoryTrees } from '#/server/taxonomies.functions';

export const Route = createFileRoute('/_app/_authed/articles/$id')({
  loader: async () => {
    const [languages, trees, topics] = await Promise.all([
      getContentLanguages(),
      listCategoryTrees(),
      listContentTopics(),
    ]);
    return { languages, trees, topics };
  },
  component: EditArticle,
});

function EditArticle() {
  const { id } = Route.useParams();
  return <EditContent {...Route.useLoaderData()} id={id} kind="article" />;
}
