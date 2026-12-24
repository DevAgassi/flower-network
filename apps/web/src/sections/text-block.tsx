/** A heading with plain text next to it; line breaks of the text are kept. */
export function TextBlock({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <section className="grid gap-3 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-14">
      <h2 className="section-title">{title}</h2>
      <p className="max-w-[720px] break-words whitespace-pre-line lg:pt-1.5 lg:text-[17px]">
        {text}
      </p>
    </section>
  );
}
