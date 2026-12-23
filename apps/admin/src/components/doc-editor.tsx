import { type FormEvent, useState } from 'react';
import { Link, isRedirect, useBlocker } from '@tanstack/react-router';
import { useTranslations } from 'use-intl';
import { ConfirmDialog } from '#/components/confirm-dialog';
import { DocMarkdown } from '#/components/markdown';
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert';
import { Button } from '#/components/ui/button';
import { Input } from '#/components/ui/input';
import { Label } from '#/components/ui/label';
import { Textarea } from '#/components/ui/textarea';
import { MAX_BODY, MAX_COMMENT } from '#/docs/limits';
import {
  type DocDraft,
  type DocEditError,
  type Proposal,
  getDocDraft,
  proposeDocEdit,
} from '#/server/docs.functions';

interface Props {
  /** The document as it was when the page opened; later changes of this prop are ignored on purpose. */
  initial: DocDraft;
  /** Documents the user may read, for the links of the preview. */
  readable: ReadonlySet<string>;
}

function ProposalLink({ proposal }: { proposal: Proposal }) {
  const t = useTranslations('docs.edit');
  return (
    <a
      href={proposal.url}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-4"
    >
      {t('proposal', { number: String(proposal.number) })}
    </a>
  );
}

/** Edits the text of a document and proposes it as a pull request. */
export function DocEditor({ initial, readable }: Props) {
  const t = useTranslations('docs.edit');
  // Kept in state: a new `initial` must not swap the version under the typed
  // text, or the check for a changed document would pass.
  const [draft, setDraft] = useState(initial);
  const [body, setBody] = useState(initial.body);
  const [comment, setComment] = useState('');
  const [preview, setPreview] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<DocEditError | 'signedOut' | null>(null);
  const [saved, setSaved] = useState<Proposal | null>(null);
  const [confirmReload, setConfirmReload] = useState(false);

  const dirty = saved === null && body !== draft.body;
  const blocker = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });

  // Server functions are called directly here, without `useServerFn`: it would
  // follow the redirect of an expired session to /login, away from the unsent
  // text, and never settle when the user chooses to stay.
  async function run(work: () => Promise<void>) {
    setPending(true);
    setError(null);
    try {
      await work();
    } catch (reason) {
      // Otherwise the admin server or the API did not answer. The text stays on the screen.
      setError(isRedirect(reason) ? 'signedOut' : 'unavailable');
    } finally {
      setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      const result = await proposeDocEdit({
        data: { path: draft.path, blobId: draft.blobId, body, comment },
      });
      if (isRedirect(result)) throw result;
      if (result.ok) setSaved(result.proposal);
      else setError(result.error);
    });
  }

  function reload() {
    void run(async () => {
      const result = await getDocDraft({ data: { path: draft.path } });
      if (isRedirect(result)) throw result;
      if (result.ok) {
        setDraft(result.draft);
        setBody(result.draft.body);
      } else setError(result.error);
    }).then(() => setConfirmReload(false));
  }

  if (saved) {
    return (
      <Alert role="status">
        <AlertTitle>{t(`saved.${saved.state}.title`)}</AlertTitle>
        <AlertDescription>
          <p>{t(`saved.${saved.state}.description`)}</p>
          <p className="flex flex-wrap gap-4">
            <ProposalLink proposal={saved} />
            <Link
              to="/docs/$"
              params={{ _splat: draft.path }}
              className="underline underline-offset-4"
            >
              {t('backToDocument')}
            </Link>
          </p>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Alert>
        <AlertTitle>{t('public.title')}</AlertTitle>
        <AlertDescription>{t('public.description')}</AlertDescription>
      </Alert>
      {draft.open.length > 0 && (
        <Alert>
          <AlertTitle>{t('open.title')}</AlertTitle>
          <AlertDescription>
            <p>{t('open.description')}</p>
            <ul>
              {draft.open.map((proposal) => (
                <li key={proposal.number}>
                  <ProposalLink proposal={proposal} />
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="doc-body">{t('body')}</Label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={preview}
            onClick={() => setPreview((current) => !current)}
          >
            {preview ? t('write') : t('preview')}
          </Button>
        </div>
        {preview ? (
          <div className="rounded-md border p-4">
            <DocMarkdown body={body} path={draft.path} readable={readable} />
          </div>
        ) : (
          <Textarea
            id="doc-body"
            value={body}
            maxLength={MAX_BODY}
            required
            readOnly={pending}
            spellCheck
            lang="en"
            className="min-h-96 font-mono"
            aria-describedby="doc-body-hint"
            onChange={(event) => setBody(event.target.value)}
          />
        )}
        <p id="doc-body-hint" className="text-muted-foreground text-sm">
          {t('bodyHint')}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="doc-comment">{t('comment')}</Label>
        <Input
          id="doc-comment"
          value={comment}
          maxLength={MAX_COMMENT}
          aria-describedby="doc-comment-hint"
          onChange={(event) => setComment(event.target.value)}
        />
        <p id="doc-comment-hint" className="text-muted-foreground text-sm">
          {t('commentHint')}
        </p>
      </div>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <p>{t(`errors.${error}`)}</p>
            {error === 'signedOut' && (
              <a
                href="/login"
                target="_blank"
                rel="noopener"
                className="underline underline-offset-4"
              >
                {t('signIn')}
              </a>
            )}
            {error === 'changed' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setConfirmReload(true)}
              >
                {t('loadCurrent')}
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={pending || !dirty || !body.trim()}>
          {pending ? t('submitting') : t('submit')}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title={t('reload.title')}
        description={t('reload.description')}
        confirmLabel={t('loadCurrent')}
        pending={pending}
        onConfirm={reload}
      />
      <ConfirmDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(open) => {
          if (!open) blocker.reset?.();
        }}
        title={t('leave.title')}
        description={t('leave.description')}
        confirmLabel={t('leave.confirm')}
        pending={false}
        onConfirm={() => blocker.proceed?.()}
      />
    </form>
  );
}
