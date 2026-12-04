import { z } from 'zod';

/** A message: an id, the schema of its variables, texts in `messages/<locale>.json` under the id. */
export interface NotificationTemplate {
  /** Dotted id; the catalog holds `<id>.subject` and `<id>.body`. */
  readonly id: string;
  readonly variables: z.ZodType<Record<string, unknown>>;
}

/** Defined in code, one per id. Order templates join with NTF-02. */
export const notificationTemplates = {
  'staff.test': {
    id: 'staff.test',
    variables: z.object({ name: z.string().min(1).max(200) }).strict(),
  },
} as const satisfies Record<string, NotificationTemplate>;

export type NotificationTemplateId = keyof typeof notificationTemplates;

/** Variables of template `T`. */
export type NotificationVariables<T extends NotificationTemplateId> = z.infer<
  (typeof notificationTemplates)[T]['variables']
>;

export function isTemplateId(id: string): id is NotificationTemplateId {
  return Object.hasOwn(notificationTemplates, id);
}

/** Thrown for an unknown template or variables that do not match its schema. */
export class InvalidNotificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidNotificationError';
  }
}

/** The validated variables of `template`; throws `InvalidNotificationError`. */
export function parseVariables(
  template: string,
  variables: unknown,
): Record<string, unknown> {
  if (!isTemplateId(template)) {
    throw new InvalidNotificationError(`Unknown template "${template}"`);
  }
  const result = notificationTemplates[template].variables.safeParse(variables);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new InvalidNotificationError(
      `Invalid variables for "${template}": ${problems}`,
    );
  }
  return result.data;
}
