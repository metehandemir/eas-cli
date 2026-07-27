import {
  CompositeFunctionCatalog,
  LocalFunctionConfig,
  Step,
  isLegacyFunctionConfig,
} from '@expo/eas-build-job';
import path from 'path';

import { BuildConfigError } from '../errors';

// Local functions referenced via `uses: ./path` or `uses: ../path` in EAS workflows.
// Not supported in `.eas/build/*.yml` custom build configs.

const JOB_CONTEXT_INTERPOLATION_REGEXP = /\$\{\{(.+?)\}\}/;

function doesLocalCompositeFunctionPathRequireInterpolation(uses: string): boolean {
  return JOB_CONTEXT_INTERPOLATION_REGEXP.test(uses);
}

export function parseLocalCompositeFunctionPath(uses: string): string {
  const trimmed = uses.trim();
  // The composite function catalog is built before the workflow runs, so a local composite function path must be
  // known statically.
  if (doesLocalCompositeFunctionPathRequireInterpolation(trimmed)) {
    throw new BuildConfigError(
      `Local composite function path "${trimmed}" must not contain interpolation ("\${{ ... }}"). The "uses" path for a local composite function must be a static, literal path.`
    );
  }
  if (trimmed.includes('\\')) {
    throw new BuildConfigError(
      `Local composite function path "${trimmed}" must not contain backslashes. Use forward slashes as path separators.`
    );
  }
  const normalized = path.posix.normalize(trimmed.replace(/\/+$/, ''));
  if (normalized === '..' || normalized.startsWith('../')) {
    return normalized;
  }
  return `./${normalized}`;
}

export function isLocalCompositeFunctionPath(uses: string): boolean {
  const trimmed = uses.trim();
  return trimmed.startsWith('./') || trimmed.startsWith('../');
}

export function getLocalCompositeFunctionCallWorkingDirectoryError(uses: string): string {
  return `"working_directory" is not supported on a step that calls a local function ("uses: ${uses.trim()}"). For a composite function, set "working_directory" on the steps inside it instead.`;
}

/** Loads only functions transitively referenced by `rootSteps`. Unreferenced files are ignored. */
export async function buildCompositeFunctionCatalogFromStepsAsync({
  rootSteps,
  loadCompositeFunction,
}: {
  rootSteps: readonly Step[];
  loadCompositeFunction: (compositeFunctionPath: string) => Promise<LocalFunctionConfig>;
}): Promise<CompositeFunctionCatalog> {
  const catalog: CompositeFunctionCatalog = {};

  const loadRecursiveAsync = async (compositeFunctionPath: string): Promise<void> => {
    if (compositeFunctionPath in catalog) {
      return;
    }

    const config = await loadCompositeFunction(compositeFunctionPath);
    catalog[compositeFunctionPath] = config;

    // Single-step functions are leaves: they have no steps that could reference other functions.
    if (isLegacyFunctionConfig(config)) {
      return;
    }
    for (const nestedPath of collectLocalCompositeFunctionPathsFromSteps(config.runs.steps)) {
      await loadRecursiveAsync(nestedPath);
    }
  };

  for (const compositeFunctionPath of collectLocalCompositeFunctionPathsFromSteps(rootSteps)) {
    await loadRecursiveAsync(compositeFunctionPath);
  }

  return catalog;
}

export function resolveLocalCompositeFunctionPath(
  projectRoot: string,
  compositeFunctionPath: string
): string {
  return path.resolve(projectRoot, compositeFunctionPath);
}

/**
 * Resolves the `path` of a single-step local function against the function's own directory, the
 * way a `.eas/build` config resolves it against the config file. Shared by every loader so the
 * two cannot drift.
 */
export function resolveLegacyFunctionModulePath({
  projectRoot,
  functionPath,
  modulePath,
}: {
  projectRoot: string;
  functionPath: string;
  modulePath: string;
}): string {
  if (path.isAbsolute(modulePath)) {
    return modulePath;
  }
  return path.resolve(resolveLocalCompositeFunctionPath(projectRoot, functionPath), modulePath);
}

function collectLocalCompositeFunctionPathsFromSteps(steps: readonly Step[]): Set<string> {
  const paths = new Set<string>();
  for (const step of steps) {
    if (step.uses !== undefined && isLocalCompositeFunctionPath(step.uses)) {
      if (step.working_directory !== undefined) {
        throw new BuildConfigError(getLocalCompositeFunctionCallWorkingDirectoryError(step.uses));
      }
      paths.add(parseLocalCompositeFunctionPath(step.uses));
    }
  }
  return paths;
}
