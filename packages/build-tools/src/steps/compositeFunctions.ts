/**
 * Loads local function.yml files from the project and builds the catalog consumed by
 * {@link StepsConfigParser}. Keeps filesystem I/O in build-tools; expansion logic lives in @expo/steps.
 */
import { bunyan } from '@expo/logger';
import {
  CompositeFunctionCatalog,
  Hooks,
  LocalFunctionConfig,
  LocalFunctionConfigZ,
  Step,
  isLegacyFunctionConfig,
  parseHookKey,
} from '@expo/eas-build-job';
import {
  buildCompositeFunctionCatalogFromStepsAsync,
  resolveLegacyFunctionModulePath,
  resolveLocalCompositeFunctionPath,
} from '@expo/steps';
import fs from 'fs/promises';
import path from 'path';
import YAML from 'yaml';
import { ZodError, z } from 'zod';

async function loadLocalCompositeFunctionConfigAsync(
  projectRoot: string,
  compositeFunctionPath: string,
  { logger }: { logger?: bunyan } = {}
): Promise<LocalFunctionConfig> {
  const resolvedPath = resolveLocalCompositeFunctionPath(projectRoot, compositeFunctionPath);

  for (const ext of ['yml', 'yaml'] as const) {
    const absolutePath = path.join(resolvedPath, `function.${ext}`);
    let rawContents: string;
    try {
      rawContents = await fs.readFile(absolutePath, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        continue;
      }
      throw new Error(
        `Failed to read local composite function "${compositeFunctionPath}" from ${absolutePath}`,
        {
          cause: err as Error,
        }
      );
    }
    let parsed: unknown;
    try {
      parsed = YAML.parse(rawContents);
    } catch (err) {
      throw new Error(
        `Failed to parse local composite function "${compositeFunctionPath}" YAML at ${absolutePath}`,
        {
          cause: err as Error,
        }
      );
    }
    let config: LocalFunctionConfig;
    try {
      config = LocalFunctionConfigZ.parse(parsed);
    } catch (err) {
      if (err instanceof ZodError) {
        throw new Error(
          `Invalid local function "${compositeFunctionPath}": ${z.prettifyError(err)}`
        );
      }
      throw err;
    }
    // The catalog is consumed by the steps parser, which expects an absolute module path.
    if (isLegacyFunctionConfig(config) && config.path !== undefined) {
      config.path = await resolveFunctionModulePathAsync({
        projectRoot,
        functionPath: compositeFunctionPath,
        modulePath: config.path,
      });
    }
    logger?.debug(
      `Loaded local composite function "${compositeFunctionPath}" from ${path.relative(projectRoot, absolutePath)}`
    );
    return config;
  }

  throw new Error(
    `Local composite function "${compositeFunctionPath}" was referenced by a step but no such composite function exists. A local composite function is resolved from a "function.yml" (or "function.yaml") file at the referenced path relative to the EAS project root (e.g. "uses: ${compositeFunctionPath}" resolves "${compositeFunctionPath}/function.yml"). The recommended convention is to keep composite functions under ".eas/functions/<name>".`
  );
}

/**
 * Single-step functions never join `workflow.buildFunctions`, so
 * `BuildWorkflowValidator.validateCustomFunctionModulesAsync` will not check their modules. This
 * is where a missing module has to be caught, before the job is parsed.
 */
async function resolveFunctionModulePathAsync({
  projectRoot,
  functionPath,
  modulePath,
}: {
  projectRoot: string;
  functionPath: string;
  modulePath: string;
}): Promise<string> {
  const resolvedModulePath = resolveLegacyFunctionModulePath({
    projectRoot,
    functionPath,
    modulePath,
  });
  if (!(await pathExistsAsync(resolvedModulePath))) {
    throw new Error(
      `Local function "${functionPath}" declares "path: ${modulePath}", but there is no such directory at ${resolvedModulePath}.`
    );
  }
  if (!(await pathExistsAsync(path.join(resolvedModulePath, 'package.json')))) {
    throw new Error(
      `Local function "${functionPath}" declares "path: ${modulePath}", but the module directory ${resolvedModulePath} does not contain a package.json file.`
    );
  }
  return resolvedModulePath;
}

async function pathExistsAsync(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

export async function buildCompositeFunctionCatalogAsync(
  projectRoot: string,
  { steps, hooks, logger }: { steps: readonly Step[]; hooks?: Hooks; logger?: bunyan }
): Promise<CompositeFunctionCatalog> {
  return buildCompositeFunctionCatalogFromStepsAsync({
    rootSteps: [...steps, ...hookCatalogRootSteps(hooks)],
    loadCompositeFunction: compositeFunctionPath =>
      loadLocalCompositeFunctionConfigAsync(projectRoot, compositeFunctionPath, { logger }),
  });
}

function hookCatalogRootSteps(hooks: Hooks | undefined): Step[] {
  if (!hooks) {
    return [];
  }
  return Object.entries(hooks).flatMap(([key, steps]) =>
    parseHookKey(key) !== null && Array.isArray(steps) ? steps : []
  );
}
