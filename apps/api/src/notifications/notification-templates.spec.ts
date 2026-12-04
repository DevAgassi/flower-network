import {
  InvalidNotificationError,
  isTemplateId,
  parseVariables,
} from './notification-templates.js';

describe('parseVariables', () => {
  it('returns the validated variables', () => {
    expect(parseVariables('staff.test', { name: 'Olena' })).toEqual({
      name: 'Olena',
    });
  });

  it.each([
    ['unknown template', 'nope', {}],
    ['prototype key', 'constructor', {}],
    ['missing variable', 'staff.test', {}],
    ['wrong type', 'staff.test', { name: 1 }],
    ['empty value', 'staff.test', { name: '' }],
    ['extra variable', 'staff.test', { name: 'A', extra: true }],
    ['not an object', 'staff.test', 'text'],
  ])('rejects %s', (_label, template, variables) => {
    expect(() => parseVariables(template, variables)).toThrow(
      InvalidNotificationError,
    );
  });
});

describe('isTemplateId', () => {
  it('knows registered ids only', () => {
    expect(isTemplateId('staff.test')).toBe(true);
    expect(isTemplateId('toString')).toBe(false);
  });
});
