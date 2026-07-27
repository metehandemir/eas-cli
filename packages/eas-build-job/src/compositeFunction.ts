/**
 * Schema for local functions, reusable units of work referenced via `uses:` in EAS workflows
 * (`.eas/workflows/*.yml`) or inline job step definitions.
 *
 * This module defines the shape of a local function configuration file (`function.yml`). Such a
 * file declares either a composite function (a group of steps under `runs.steps`) or a
 * single-step function carrying a shell `command` or a `path` to a prebuilt JavaScript module,
 * the shape custom build functions use in `.eas/build/*.yml` configs. The two shapes are mutually
 * exclusive; `LocalFunctionConfigZ` accepts both and rejects mixtures.
 *
 * Callers that load local function files format validation errors from `LocalFunctionConfigZ`.
 * Local functions are not supported in `.eas/build/*.yml` custom build config files.
 */
import { z } from 'zod';

import { StepZ } from './step';

const CompositeFunctionInputValueTypeNameZ = z.enum(['string', 'boolean', 'number', 'json']);

const CompositeFunctionInputValueZ = z.union([
  z.string(),
  z.boolean(),
  z.number(),
  z.array(z.unknown()),
  z.record(z.string(), z.unknown()),
]);

const CompositeFunctionInputZ = z.union([
  z
    .string()
    .describe('Shorthand for an input name with default type "string" and no default value.'),
  z
    .object({
      name: z.string(),
      type: CompositeFunctionInputValueTypeNameZ.default('string'),
      default_value: CompositeFunctionInputValueZ.optional(),
      allowed_values: z.array(CompositeFunctionInputValueZ).optional(),
      required: z.boolean().optional(),
    })
    .strict(),
]);

const CompositeFunctionOutputZ = z
  .object({
    description: z.string().optional(),
    /**
     * @example
     * value: '${{ steps.read.outputs.version }}'
     */
    value: z.string().describe('Expression that resolves to the output value.'),
  })
  .strict();

export const CompositeFunctionConfigZ = z
  .object({
    /**
     * @example
     * name: Setup
     */
    name: z.string().optional().describe('Display name of the composite function.'),
    description: z.string().optional(),
    /**
     * @example
     * inputs:
     *   - greeting
     *   - name: platform
     *     type: string
     *     default_value: ios
     */
    inputs: z
      .array(CompositeFunctionInputZ)
      .optional()
      .describe('Inputs accepted by the composite function.'),
    /**
     * @example
     * outputs:
     *   version:
     *     value: '${{ steps.read.outputs.version }}'
     */
    outputs: z
      .record(z.string(), CompositeFunctionOutputZ)
      .optional()
      .describe('Named outputs exposed by the composite function to its caller.'),
    runs: z.object({
      /**
       * @example
       * runs:
       *   steps:
       *     - id: read
       *       run: set-output version "1.0.0"
       */
      steps: z
        .array(StepZ)
        .min(1, {
          message: 'A composite function must declare at least one step under "runs.steps".',
        })
        .describe('Steps executed when the composite function is invoked.'),
    }),

    // Single-step function fields, declared so a composite config narrows against
    // `LegacyFunctionConfig` in TypeScript (the `StepZ` pattern). Runtime rejection already
    // comes from `.strict()`.
    command: z.never().optional(),
    path: z.never().optional(),
    shell: z.never().optional(),
    supported_platforms: z.never().optional(),
  })
  .strict();

/**
 * Structure of a local composite function configuration file (`function.yml`).
 *
 * @example
 * name: Setup
 * inputs:
 *   - greeting
 * outputs:
 *   version:
 *     value: '${{ steps.read.outputs.version }}'
 * runs:
 *   steps:
 *     - id: read
 *       run: set-output version "1.0.0"
 */
export type CompositeFunctionConfig = z.infer<typeof CompositeFunctionConfigZ>;

const LegacyFunctionOutputZ = z.union([
  z.string().describe('Shorthand for a required output name.'),
  z
    .object({
      name: z.string(),
      required: z.boolean().optional(),
    })
    .strict(),
]);

// Spelled out instead of imported from @expo/steps (`BuildRuntimePlatform`): this package is the
// dependency, not the dependent.
const LegacyFunctionPlatformZ = z.enum(['darwin', 'linux']);

const MIXED_SHAPES_ERROR =
  'A local function must declare either "runs.steps" (a composite function) or "command"/"path" (a single-step function), not both.';
const COMMAND_AND_PATH_ERROR =
  'A local function must declare either "command" (a shell script) or "path" (a JavaScript function module), not both.';
const NO_SHAPE_ERROR =
  'A local function must declare "runs.steps" (a composite function), "command" (a shell script) or "path" (a JavaScript function module).';

/**
 * The single-step function shape: the body of a custom build function from a `.eas/build/*.yml`
 * config, usable as a `function.yml` verbatim.
 */
export const LegacyFunctionConfigZ = z
  .object({
    /**
     * @example
     * name: Say hi
     */
    name: z.string().optional().describe('Display name of the function.'),
    description: z.string().optional(),
    /**
     * @example
     * inputs:
     *   - greeting
     *   - name: platform
     *     type: string
     *     default_value: ios
     */
    inputs: z
      .array(CompositeFunctionInputZ)
      .optional()
      .describe('Inputs accepted by the function. Required unless declared otherwise.'),
    /**
     * @example
     * outputs:
     *   - name: version
     *   - name: sha
     *     required: false
     */
    outputs: z
      .array(LegacyFunctionOutputZ)
      .optional()
      .describe('Outputs the function sets. Required unless declared otherwise.'),
    /**
     * @example
     * command: echo "Hi, ${ inputs.name }!"
     */
    command: z.string().optional().describe('Shell script executed when the function is invoked.'),
    /**
     * @example
     * path: ./my-function
     */
    path: z
      .string()
      .optional()
      .describe(
        'Directory with a prebuilt JavaScript module and its package.json, resolved relative to the function file.'
      ),
    shell: z.string().optional().describe('Shell to run "command" with.'),
    supported_platforms: z
      .array(LegacyFunctionPlatformZ)
      .optional()
      .describe('Runtime platforms the function can run on.'),

    // See the note on `CompositeFunctionConfigZ.command`.
    runs: z.never().optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    if (config.command !== undefined && config.path !== undefined) {
      ctx.addIssue({ code: 'custom', message: COMMAND_AND_PATH_ERROR });
      return;
    }
    if (config.command === undefined && config.path === undefined) {
      ctx.addIssue({ code: 'custom', message: NO_SHAPE_ERROR });
    }
  });

/**
 * Structure of a single-step local function configuration file (`function.yml`).
 *
 * @example
 * name: Say hi
 * inputs:
 *   - name
 * command: echo "Hi, ${ inputs.name }!"
 */
export type LegacyFunctionConfig = z.infer<typeof LegacyFunctionConfigZ>;

// YAML never produces `undefined`, but an explicitly-undefined field in a hand-built object must
// read as absent so it routes the same way a missing field does.
function declaresField(config: Record<string, unknown>, field: string): boolean {
  return field in config && config[field] !== undefined;
}

/**
 * Both shapes of a local function configuration file, dispatched on which one the file declares.
 *
 * Sniffing the shape rather than unioning the two schemas keeps the errors precise: a bare union
 * of strict objects reports every branch's failures for one typo.
 */
export const LocalFunctionConfigZ = z.unknown().transform((value, ctx) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    ctx.addIssue({
      code: 'custom',
      message: 'A local function configuration file must contain a mapping of function fields.',
    });
    return z.NEVER;
  }

  const declared = value as Record<string, unknown>;
  const declaresRuns = declaresField(declared, 'runs');
  const declaresCommand = declaresField(declared, 'command');
  const declaresPath = declaresField(declared, 'path');

  if (declaresRuns && (declaresCommand || declaresPath)) {
    ctx.addIssue({ code: 'custom', message: MIXED_SHAPES_ERROR });
    return z.NEVER;
  }
  if (declaresCommand && declaresPath) {
    ctx.addIssue({ code: 'custom', message: COMMAND_AND_PATH_ERROR });
    return z.NEVER;
  }
  if (!declaresRuns && !declaresCommand && !declaresPath) {
    ctx.addIssue({ code: 'custom', message: NO_SHAPE_ERROR });
    return z.NEVER;
  }

  const result = declaresRuns
    ? CompositeFunctionConfigZ.safeParse(value)
    : LegacyFunctionConfigZ.safeParse(value);
  if (!result.success) {
    // Re-emitted with their paths intact so `z.prettifyError` still points at the offending field.
    // The cast only adds the index signature `addIssue` accepts on raw issues.
    for (const issue of result.error.issues) {
      ctx.addIssue(issue as z.core.$ZodSuperRefineIssue);
    }
    return z.NEVER;
  }
  return result.data;
});

/** A local function configuration file: either shape. */
export type LocalFunctionConfig = CompositeFunctionConfig | LegacyFunctionConfig;

export function isLegacyFunctionConfig(
  config: LocalFunctionConfig
): config is LegacyFunctionConfig {
  return config.runs === undefined;
}

/** Local functions of either shape, keyed by their normalized `uses:` path. */
export type CompositeFunctionCatalog = Record<string, LocalFunctionConfig>;
