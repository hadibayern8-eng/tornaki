import { describe, expect, it } from 'vitest';
import { changeRefusal, isAddable, sameChange, type LinkedMethodState } from '../src/index.js';

/** The rules for changing sign-in methods (owner decision 77, D5, D7 and D9). */
const entry = (id: string, method: LinkedMethodState['method'], usable = true) => ({ id, method, usable });
const remove = (identityId: string) => ({ operation: 'remove', identityId }) as const;
const add = (method: 'google' | 'apple' | 'facebook') => ({ operation: 'add', method }) as const;

describe('changeRefusal', () => {
  const both = [entry('g', 'google'), entry('w', 'phone')];

  it('adds a provider that is not linked yet, and no second one of a provider', () => {
    expect(changeRefusal(both, add('apple'))).toBeNull();
    expect(changeRefusal(both, add('google'))).toBe('provider_already_linked');
  });

  it('removes a method while a usable one stays; WhatsApp and an unknown one never', () => {
    expect(changeRefusal(both, remove('g'))).toBeNull();
    expect(changeRefusal(both, remove('w'))).toBe('sign_in_method_not_removable');
    expect(changeRefusal(both, remove('x'))).toBe('identity_not_found');
    expect(changeRefusal([entry('g', 'google')], remove('g'))).toBe('last_identity');
  });

  it('a method nobody can sign in with does not count as the one that stays, but can be removed', () => {
    const linked = [entry('g', 'google'), entry('a', 'apple', false)];
    expect(changeRefusal(linked, remove('g'))).toBe('last_identity');
    expect(changeRefusal(linked, remove('a'))).toBeNull();
  });

  it('an account that already has two of one provider keeps both and may remove either', () => {
    const linked = [entry('1', 'google'), entry('2', 'google')];
    expect(changeRefusal(linked, remove('1'))).toBeNull();
    expect(changeRefusal(linked, remove('2'))).toBeNull();
    expect(changeRefusal(linked, add('google'))).toBe('provider_already_linked');
    expect(changeRefusal(linked, add('apple'))).toBeNull();
  });
});

it('a change is the same only in operation and target', () => {
  expect(sameChange(add('google'), add('google'))).toBe(true);
  expect(sameChange(remove('a'), remove('a'))).toBe(true);
  for (const [a, b] of [
    [add('google'), add('apple')],
    [remove('a'), remove('b')],
    [add('google'), remove('a')],
    [remove('a'), add('google')],
  ] as const)
    expect(sameChange(a, b)).toBe(false);
});

it('only providers can be added', () => {
  expect((['google', 'apple', 'facebook', 'phone'] as const).map(isAddable)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});
