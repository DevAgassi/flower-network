import { type LifeDrawing, lifeDrawings } from './life-drawings';
import { type Tone, toneClass } from './section-parts';

export interface LifeStep {
  drawing: LifeDrawing;
  title: string;
  text: string;
}

/** Steps with a drawing: how flowers change and what to do with them. */
export function BouquetLife({
  title,
  steps,
  tone = 'sky',
}: {
  title: string;
  steps: LifeStep[];
  tone?: Tone;
}) {
  if (!steps.length) return null;
  return (
    <section>
      <h2 className="section-title">{title}</h2>
      <ol className="mt-[34px] grid gap-6 lg:grid-cols-3 xl:gap-10">
        {steps.map((step, index) => {
          const Drawing = lifeDrawings[step.drawing];
          return (
            <li key={index} className="flex items-center gap-5">
              <div
                className={`flex-none overflow-hidden rounded-card shadow-md ${toneClass[tone]}`}
              >
                <Drawing />
              </div>
              <div className="min-w-0">
                <h3 className="mb-1.5 font-serif text-xl leading-[1.3] font-medium tracking-[-0.015em]">
                  {step.title}
                </h3>
                <p className="max-w-[330px] whitespace-pre-line text-stone">
                  {step.text}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
