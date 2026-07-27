import {
  LocalFunctionConfig,
  LocalFunctionConfigZ,
  isLegacyFunctionConfig,
} from '@expo/eas-build-job';
import {
  buildCompositeFunctionCatalogFromStepsAsync,
  resolveLegacyFunctionModulePath,
  resolveLocalCompositeFunctionPath,
} from '@expo/steps';
import { promises as fs } from 'fs';
import path from 'path';
import * as YAML from 'yaml';
import { z } from 'zod';

import Log from '../../log';

const COMPOSITE_FUNCTION_FILE_EXTENSIONS = ['yml', 'yaml'] as const;

export async function validateWorkflowLocalCompositeFunctionsAsync(
  parsedYaml: any,
  projectDir: string
): Promise<void> {
  await buildCompositeFunctionCatalogFromStepsAsync({
    rootSteps: stepsFromWorkflow(parsedYaml),
    loadCompositeFunction: compositeFunctionPath =>
      loadLocalCompositeFunctionConfigAsync(projectDir, compositeFunctionPath),
  });
}

async function loadLocalCompositeFunctionConfigAsync(
  projectDir: string,
  compositeFunctionPath: string
): Promise<LocalFunctionConfig> {
  const resolvedPath = resolveLocalCompositeFunctionPath(projectDir, compositeFunctionPath);

  for (const ext of COMPOSITE_FUNCTION_FILE_EXTENSIONS) {
    const config = await readCompositeFunctionConfigFileAsync(
      compositeFunctionPath,
      path.join(resolvedPath, `function.${ext}`)
    );
    if (config) {
      if (isLegacyFunctionConfig(config) && config.path !== undefined) {
        await validateFunctionModulePathAsync(projectDir, compositeFunctionPath, config.path);
      }
      Log.debug(`Validated local composite function "${compositeFunctionPath}"`);
      return config;
    }
  }

  throw new Error(
    `Local composite function "${compositeFunctionPath}" was referenced by a step but no such composite function exists. A local composite function is resolved from a "function.yml" (or "function.yaml") file at the referenced path relative to the EAS project root (e.g. "uses: ${compositeFunctionPath}" resolves "${compositeFunctionPath}/function.yml"). The recommended convention is to keep composite functions under ".eas/functions/<name>".`
  );
}

/** A `path` function ships a prebuilt JavaScript module; a missing one must not reach the build. */
async function validateFunctionModulePathAsync(
  projectDir: string,
  functionPath: string,
  modulePath: string
): Promise<void> {
  const resolvedModulePath = resolveLegacyFunctionModulePath({
    projectRoot: projectDir,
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
}

async function pathExistsAsync(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

async function readCompositeFunctionConfigFileAsync(
  compositeFunctionPath: string,
  absolutePath: string
): Promise<LocalFunctionConfig | null> {
  let rawContents: string;
  try {
    rawContents = await fs.readFile(absolutePath, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null;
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

  const result = LocalFunctionConfigZ.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Invalid local function "${compositeFunctionPath}": ${z.prettifyError(result.error)}`
    );
  }

  return result.data;
}

function stepsFromWorkflow(parsedYaml: any): any[] {
  const jobs = parsedYaml?.jobs;
  if (!jobs || typeof jobs !== 'object') {
    return [];
  }
  return Object.values(jobs).flatMap((job: any) => [
    ...(Array.isArray(job?.steps) ? job.steps : []),
    ...hookStepsFromJob(job),
  ]);
}

// All hook keys, not only ones this CLI registers: file existence cannot version-skew false-fail.
function hookStepsFromJob(job: any): any[] {
  const hooks = job?.hooks;
  if (!hooks || typeof hooks !== 'object') {
    return [];
  }
  return Object.values(hooks).flatMap((steps: any) => (Array.isArray(steps) ? steps : []));
}
