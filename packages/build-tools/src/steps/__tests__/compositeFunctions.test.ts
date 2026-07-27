import { isLegacyFunctionConfig } from '@expo/eas-build-job';
import assert from 'assert';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';

import { buildCompositeFunctionCatalogAsync } from '../compositeFunctions';

async function makeProjectWithCompositeFunctionAsync(
  functionName: string,
  contents: string
): Promise<string> {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-test-'));
  const functionDir = path.join(projectRoot, '.eas', 'functions', functionName);
  await fs.mkdir(functionDir, { recursive: true });
  await fs.writeFile(path.join(functionDir, 'function.yml'), contents, 'utf-8');
  return projectRoot;
}

const setupCompositeFunctionContents = [
  'name: Setup',
  'inputs:',
  '  - name: greeting',
  '    type: string',
  '    default_value: hello',
  'outputs:',
  '  version:',
  '    value: ${{ steps.read.outputs.version }}',
  'runs:',
  '  steps:',
  '    - id: read',
  '      run: set-output version "1.0.0"',
].join('\n');

describe(buildCompositeFunctionCatalogAsync, () => {
  it('discovers, reads and validates referenced local composite functions keyed by normalized ref', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'setup',
      setupCompositeFunctionContents
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/setup', id: 'setup' }],
    });

    expect(Object.keys(catalog)).toEqual(['./.eas/functions/setup']);
    const action = catalog['./.eas/functions/setup'];
    assert(!isLegacyFunctionConfig(action));
    expect(action.name).toBe('Setup');
    expect(action.runs.steps).toHaveLength(1);
    expect(action.outputs?.version.value).toBe('${{ steps.read.outputs.version }}');
  });

  it('loads nested composite functions transitively referenced by other composite functions', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-nested-'));
    const innerDir = path.join(projectRoot, '.eas', 'functions', 'inner');
    const outerDir = path.join(projectRoot, '.eas', 'functions', 'outer');
    await fs.mkdir(innerDir, { recursive: true });
    await fs.mkdir(outerDir, { recursive: true });
    await fs.writeFile(
      path.join(innerDir, 'function.yml'),
      ['runs:', '  steps:', '    - run: echo inner'].join('\n'),
      'utf-8'
    );
    await fs.writeFile(
      path.join(outerDir, 'function.yml'),
      ['runs:', '  steps:', '    - uses: ./.eas/functions/inner'].join('\n'),
      'utf-8'
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/outer', id: 'outer' }],
    });

    expect(Object.keys(catalog).sort()).toEqual([
      './.eas/functions/inner',
      './.eas/functions/outer',
    ]);
  });

  it('returns an empty catalog when there are no referenced composite functions', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-empty-'));
    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ run: 'echo hi' }],
    });
    expect(catalog).toEqual({});
  });

  it('ignores unreferenced malformed composite functions on disk', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'broken',
      ['name: Broken', 'runs:', '  steps: []'].join('\n')
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ run: 'echo hi' }],
    });
    expect(catalog).toEqual({});
  });

  it('resolves composite functions referenced by an arbitrary path (arbitrary path style)', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-arbitrary-'));
    const functionDir = path.join(projectRoot, 'internal-functions', 'deploy');
    await fs.mkdir(functionDir, { recursive: true });
    await fs.writeFile(
      path.join(functionDir, 'function.yml'),
      ['runs:', '  steps:', '    - run: echo deploy'].join('\n'),
      'utf-8'
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './internal-functions/deploy', id: 'deploy' }],
    });

    expect(Object.keys(catalog)).toEqual(['./internal-functions/deploy']);
  });

  it('resolves composite functions defined with a function.yaml extension', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-yaml-'));
    const functionDir = path.join(projectRoot, '.eas', 'functions', 'setup');
    await fs.mkdir(functionDir, { recursive: true });
    await fs.writeFile(
      path.join(functionDir, 'function.yaml'),
      ['runs:', '  steps:', '    - run: echo hi'].join('\n'),
      'utf-8'
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/setup', id: 'setup' }],
    });

    expect(Object.keys(catalog)).toEqual(['./.eas/functions/setup']);
  });

  it('loads a shared composite function above the EAS project root', async () => {
    const sourceRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-monorepo-'));
    const projectRoot = path.join(sourceRoot, 'apps', 'my-app');
    const functionDir = path.join(sourceRoot, 'shared', 'functions', 'setup');
    await fs.mkdir(projectRoot, { recursive: true });
    await fs.mkdir(functionDir, { recursive: true });
    await fs.writeFile(
      path.join(functionDir, 'function.yml'),
      ['runs:', '  steps:', '    - run: echo shared'].join('\n'),
      'utf-8'
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: '../../shared/functions/setup', id: 'setup' }],
    });

    expect(Object.keys(catalog)).toEqual(['../../shared/functions/setup']);
  });

  it('throws a clear error for a referenced composite function that does not exist', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-missing-'));
    await expect(
      buildCompositeFunctionCatalogAsync(projectRoot, {
        steps: [{ uses: './.eas/functions/missing', id: 'missing' }],
      })
    ).rejects.toThrow(
      /Local composite function "\.\/\.eas\/functions\/missing" was referenced by a step but no such composite function exists/
    );
  });

  it('loads composite functions referenced from registered hook keys', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'setup',
      setupCompositeFunctionContents
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ run: 'echo hi' }],
      hooks: { before_install_node_modules: [{ uses: './.eas/functions/setup' }] },
    });

    expect(Object.keys(catalog)).toEqual(['./.eas/functions/setup']);
  });

  it('ignores composite references under unregistered hook keys and non-array hook values', async () => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'eas-functions-hooks-'));

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ run: 'echo hi' }],
      hooks: {
        before_some_future_anchor: [{ uses: './.eas/functions/missing' }],
        not_a_hook_key: [{ uses: './.eas/functions/missing' }],
        before_install_node_modules: 'garbage' as never,
      },
    });

    expect(catalog).toEqual({});
  });

  it('loads a referenced single-step command function', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'say-hi',
      [
        'name: Say hi',
        'inputs:',
        '  - name',
        'outputs:',
        '  - greeting',
        'command: set-output greeting "Hi, ${ inputs.name }!"',
        'shell: sh',
        'supported_platforms:',
        '  - linux',
      ].join('\n')
    );

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/say-hi', id: 'greet' }],
    });

    const localFunction = catalog['./.eas/functions/say-hi'];
    assert(isLegacyFunctionConfig(localFunction));
    expect(localFunction.name).toBe('Say hi');
    expect(localFunction.command).toBe('set-output greeting "Hi, ${ inputs.name }!"');
    expect(localFunction.shell).toBe('sh');
    expect(localFunction.supported_platforms).toEqual(['linux']);
    expect(localFunction.inputs).toEqual(['name']);
    expect(localFunction.outputs).toEqual(['greeting']);
  });

  it('resolves the module path of a single-step path function against the function directory', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'say-hi',
      ['path: ./my-function'].join('\n')
    );
    const moduleDir = path.join(projectRoot, '.eas', 'functions', 'say-hi', 'my-function');
    await fs.mkdir(moduleDir, { recursive: true });
    await fs.writeFile(path.join(moduleDir, 'package.json'), '{}', 'utf-8');

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/say-hi', id: 'greet' }],
    });

    const localFunction = catalog['./.eas/functions/say-hi'];
    assert(isLegacyFunctionConfig(localFunction));
    expect(localFunction.path).toBe(moduleDir);
  });

  it('throws when the module directory of a path function does not exist', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'say-hi',
      'path: ./my-function'
    );

    await expect(
      buildCompositeFunctionCatalogAsync(projectRoot, {
        steps: [{ uses: './.eas/functions/say-hi', id: 'greet' }],
      })
    ).rejects.toThrow(
      /Local function "\.\/\.eas\/functions\/say-hi" declares "path: \.\/my-function", but there is no such directory at .*my-function\./
    );
  });

  it('throws when the module directory of a path function has no package.json', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'say-hi',
      'path: ./my-function'
    );
    await fs.mkdir(path.join(projectRoot, '.eas', 'functions', 'say-hi', 'my-function'), {
      recursive: true,
    });

    await expect(
      buildCompositeFunctionCatalogAsync(projectRoot, {
        steps: [{ uses: './.eas/functions/say-hi', id: 'greet' }],
      })
    ).rejects.toThrow(/does not contain a package.json file/);
  });

  it('loads a catalog mixing composite and single-step functions', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'setup',
      ['runs:', '  steps:', '    - uses: ./.eas/functions/say-hi'].join('\n')
    );
    const sayHiDir = path.join(projectRoot, '.eas', 'functions', 'say-hi');
    await fs.mkdir(sayHiDir, { recursive: true });
    await fs.writeFile(path.join(sayHiDir, 'function.yml'), 'command: echo hi', 'utf-8');

    const catalog = await buildCompositeFunctionCatalogAsync(projectRoot, {
      steps: [{ uses: './.eas/functions/setup', id: 'setup' }],
    });

    expect(Object.keys(catalog).sort()).toEqual([
      './.eas/functions/say-hi',
      './.eas/functions/setup',
    ]);
    expect(isLegacyFunctionConfig(catalog['./.eas/functions/say-hi'])).toBe(true);
    expect(isLegacyFunctionConfig(catalog['./.eas/functions/setup'])).toBe(false);
  });

  it('throws a clear error for a function config mixing both shapes', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'broken',
      ['command: echo hi', 'runs:', '  steps:', '    - run: echo hi'].join('\n')
    );

    await expect(
      buildCompositeFunctionCatalogAsync(projectRoot, {
        steps: [{ uses: './.eas/functions/broken', id: 'broken' }],
      })
    ).rejects.toThrow(
      'Invalid local function "./.eas/functions/broken": ✖ A local function must declare either "runs.steps" (a composite function) or "command"/"path" (a single-step function), not both.'
    );
  });

  it('throws a clear error for a malformed referenced composite function config', async () => {
    const projectRoot = await makeProjectWithCompositeFunctionAsync(
      'broken',
      ['name: Broken', 'runs:', '  steps: []'].join('\n')
    );
    await expect(
      buildCompositeFunctionCatalogAsync(projectRoot, {
        steps: [{ uses: './.eas/functions/broken', id: 'broken' }],
      })
    ).rejects.toThrow(/must declare at least one step under "runs.steps"/);
  });
});
