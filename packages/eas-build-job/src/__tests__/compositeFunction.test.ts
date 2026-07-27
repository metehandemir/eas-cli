import { ZodError, z } from 'zod';

import {
  CompositeFunctionConfigZ,
  LegacyFunctionConfigZ,
  LocalFunctionConfigZ,
  isLegacyFunctionConfig,
} from '../compositeFunction';

function parseErrorMessages(schema: z.ZodType, config: unknown): string[] {
  const result = schema.safeParse(config);
  expect(result.success).toBe(false);
  return result.error!.issues.map(issue => issue.message);
}

describe('CompositeFunctionConfigZ', () => {
  it('accepts a valid local composite function config', () => {
    const config = {
      name: 'Setup',
      inputs: [{ name: 'greeting', type: 'string', default_value: 'hello' }],
      outputs: { version: { value: '${{ steps.read.outputs.version }}' } },
      runs: {
        steps: [{ id: 'read', run: 'set-output version "1.0.0"' }],
      },
    };
    expect(CompositeFunctionConfigZ.parse(config)).toEqual(config);
  });

  it('accepts shorthand input names', () => {
    const config = {
      inputs: ['greeting'],
      runs: {
        steps: [{ run: 'echo hello' }],
      },
    };
    expect(CompositeFunctionConfigZ.parse(config)).toEqual(config);
  });

  it('accepts a minimal config with only runs.steps', () => {
    const config = {
      runs: {
        steps: [{ run: 'echo hello' }],
      },
    };
    expect(CompositeFunctionConfigZ.parse(config)).toEqual(config);
  });

  it('applies default input type "string" when omitted', () => {
    const config = {
      inputs: [{ name: 'greeting' }],
      runs: {
        steps: [{ run: 'echo hello' }],
      },
    };
    expect(CompositeFunctionConfigZ.parse(config)).toEqual({
      inputs: [{ name: 'greeting', type: 'string' }],
      runs: {
        steps: [{ run: 'echo hello' }],
      },
    });
  });

  it('rejects unknown top-level keys', () => {
    const config = {
      unknown_field: true,
      runs: {
        steps: [{ run: 'echo hello' }],
      },
    };
    expect(() => CompositeFunctionConfigZ.parse(config)).toThrow(ZodError);
    expect(() => CompositeFunctionConfigZ.parse(config)).toThrow(/unknown_field/);
  });

  it('errors when runs.steps is empty', () => {
    const config = {
      name: 'Broken',
      runs: { steps: [] },
    };
    expect(() => CompositeFunctionConfigZ.parse(config)).toThrow(ZodError);
    try {
      CompositeFunctionConfigZ.parse(config);
    } catch (err) {
      expect(err).toBeInstanceOf(ZodError);
      expect((err as ZodError).issues[0]?.message).toMatch(
        /must declare at least one step under "runs.steps"/
      );
    }
  });

  it('rejects the single-step output shape', () => {
    const config = {
      outputs: [{ name: 'version' }],
      runs: { steps: [{ run: 'echo hello' }] },
    };
    expect(() => CompositeFunctionConfigZ.parse(config)).toThrow(ZodError);
  });
});

describe('LegacyFunctionConfigZ', () => {
  it('accepts a command function with inputs, outputs, shell and supported platforms', () => {
    const config = {
      name: 'Say hi',
      description: 'Greets somebody',
      inputs: [
        'name',
        { name: 'greeting', type: 'string', default_value: 'Hi', allowed_values: ['Hi', 'Hello'] },
        { name: 'loud', type: 'boolean', required: false },
      ],
      outputs: ['greeted', { name: 'skipped', required: false }],
      command: 'echo "${ inputs.greeting }, ${ inputs.name }!"',
      shell: 'sh',
      supported_platforms: ['darwin', 'linux'],
    };
    expect(LegacyFunctionConfigZ.parse(config)).toEqual({
      ...config,
      inputs: [
        'name',
        { name: 'greeting', type: 'string', default_value: 'Hi', allowed_values: ['Hi', 'Hello'] },
        { name: 'loud', type: 'boolean', required: false },
      ],
    });
  });

  it('accepts a path function', () => {
    const config = { name: 'Build', path: './my-function' };
    expect(LegacyFunctionConfigZ.parse(config)).toEqual(config);
  });

  it('rejects a config declaring both command and path', () => {
    expect(parseErrorMessages(LegacyFunctionConfigZ, { command: 'echo hi', path: './fn' })).toEqual(
      [
        'A local function must declare either "command" (a shell script) or "path" (a JavaScript function module), not both.',
      ]
    );
  });

  it('rejects a config declaring neither command nor path', () => {
    expect(parseErrorMessages(LegacyFunctionConfigZ, { name: 'Nothing' })).toEqual([
      'A local function must declare "runs.steps" (a composite function), "command" (a shell script) or "path" (a JavaScript function module).',
    ]);
  });

  it('rejects unknown top-level keys', () => {
    expect(parseErrorMessages(LegacyFunctionConfigZ, { command: 'echo hi', runz: {} })).toEqual([
      'Unrecognized key: "runz"',
    ]);
  });

  it('rejects unknown supported platforms', () => {
    expect(
      parseErrorMessages(LegacyFunctionConfigZ, {
        command: 'echo hi',
        supported_platforms: ['windows'],
      })
    ).toEqual(['Invalid option: expected one of "darwin"|"linux"']);
  });

  it('rejects the composite output shape', () => {
    expect(
      LegacyFunctionConfigZ.safeParse({
        command: 'echo hi',
        outputs: { version: { value: '1.0.0' } },
      }).success
    ).toBe(false);
  });

  it('rejects runs.steps', () => {
    expect(
      LegacyFunctionConfigZ.safeParse({
        command: 'echo hi',
        runs: { steps: [{ run: 'echo hello' }] },
      }).success
    ).toBe(false);
  });
});

describe('LocalFunctionConfigZ', () => {
  it('parses a composite function', () => {
    const config = {
      name: 'Setup',
      inputs: ['greeting'],
      outputs: { version: { value: '${{ steps.read.outputs.version }}' } },
      runs: { steps: [{ id: 'read', run: 'set-output version "1.0.0"' }] },
    };
    const parsed = LocalFunctionConfigZ.parse(config);
    expect(parsed).toEqual(config);
    expect(isLegacyFunctionConfig(parsed)).toBe(false);
  });

  it('parses a command function', () => {
    const config = { name: 'Say hi', inputs: ['name'], command: 'echo hi' };
    const parsed = LocalFunctionConfigZ.parse(config);
    expect(parsed).toEqual(config);
    expect(isLegacyFunctionConfig(parsed)).toBe(true);
  });

  it('parses a path function', () => {
    const parsed = LocalFunctionConfigZ.parse({ path: './my-function' });
    expect(parsed).toEqual({ path: './my-function' });
    expect(isLegacyFunctionConfig(parsed)).toBe(true);
  });

  it.each([
    ['command', { command: 'echo hi', runs: { steps: [{ run: 'echo hello' }] } }],
    ['path', { path: './my-function', runs: { steps: [{ run: 'echo hello' }] } }],
  ])('rejects a config mixing runs.steps with %s', (_field, config) => {
    expect(parseErrorMessages(LocalFunctionConfigZ, config)).toEqual([
      'A local function must declare either "runs.steps" (a composite function) or "command"/"path" (a single-step function), not both.',
    ]);
  });

  it('rejects a config declaring both command and path', () => {
    expect(parseErrorMessages(LocalFunctionConfigZ, { command: 'echo hi', path: './fn' })).toEqual([
      'A local function must declare either "command" (a shell script) or "path" (a JavaScript function module), not both.',
    ]);
  });

  it('rejects a config declaring none of runs.steps, command and path', () => {
    expect(parseErrorMessages(LocalFunctionConfigZ, { name: 'Nothing' })).toEqual([
      'A local function must declare "runs.steps" (a composite function), "command" (a shell script) or "path" (a JavaScript function module).',
    ]);
  });

  it.each([
    ['a string', 'command: echo hi'],
    ['an array', [{ command: 'echo hi' }]],
    ['null', null],
  ])('rejects %s in place of a mapping', (_description, config) => {
    expect(parseErrorMessages(LocalFunctionConfigZ, config)).toEqual([
      'A local function configuration file must contain a mapping of function fields.',
    ]);
  });

  it('reports composite function errors with their field paths', () => {
    const result = LocalFunctionConfigZ.safeParse({ runs: { steps: [] }, unknown_field: true });
    expect(result.success).toBe(false);
    expect(z.prettifyError(result.error!)).toMatch(/unknown_field/);
    expect(z.prettifyError(result.error!)).toMatch(
      /must declare at least one step under "runs.steps"\.\n {2}→ at runs.steps/
    );
  });

  it('reports single-step function errors with their field paths', () => {
    const result = LocalFunctionConfigZ.safeParse({ command: 42 });
    expect(result.success).toBe(false);
    expect(z.prettifyError(result.error!)).toMatch(
      /expected string, received number\n {2}→ at command/
    );
  });
});
