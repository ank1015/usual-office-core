// The engine's operations as a script gives them (`workbook.ops([...])`): checked against the
// engine's JSON Schema of an operation (packages/core/schema/op.schema.json, generated from the
// Rust types), so that a malformed one is refused saying which and why before the engine sees
// it; and that schema, one kind at a time, for help("op:…"). Moved here from the server's MCP.

import { Validator } from '@cfworker/json-schema';
import type { Op } from '@usual-office/core';
import opSchema from '@usual-office/core/schema/op.schema.json' with { type: 'json' };

type Schema = Record<string, unknown>;
const schema = opSchema as unknown as { oneOf: Schema[]; $defs: Record<string, Schema> };

/** Each kind of operation's own schema, by its `type`, to say what is wrong with one. */
const variants = new Map<string, Schema>();
for (const variant of schema.oneOf) {
  const type = (variant['properties'] as { type?: { const?: string; enum?: string[] } }).type;
  const name = type?.const ?? type?.enum?.[0];
  if (name !== undefined) variants.set(name, variant);
}

export const OPERATION_TYPES: readonly string[] = [...variants.keys()];

/** The first sentence of an operation's description, for help("ops"). */
export function operationSummary(type: string): string {
  const description = variants.get(type)?.['description'];
  if (typeof description !== 'string') return '';
  const flat = description.replaceAll(/\s+/g, ' ').trim();
  const end = flat.search(/\.(\s|$)/);
  return end === -1 ? flat : flat.slice(0, end + 1);
}

const validators = new Map<string, Validator>();

function validatorOf(type: string): Validator | undefined {
  const known = validators.get(type);
  if (known !== undefined) return known;
  const variant = variants.get(type);
  if (variant === undefined) return undefined;
  const validator = new Validator({ ...variant, $defs: schema.$defs } as never, '2020-12', false);
  validators.set(type, validator);
  return validator;
}

/** The operation, or why it is not one. */
export function checkOperation(value: unknown): { op: Op } | { problem: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { problem: 'an operation is an object with a "type"' };
  }
  const type = (value as { type?: unknown }).type;
  if (typeof type !== 'string') return { problem: 'it has no "type"' };
  const validator = validatorOf(type);
  if (validator === undefined) {
    return { problem: `there is no operation "${type}" (help("ops") lists them)` };
  }
  const result = validator.validate(value);
  if (result.valid) return { op: value as Op };
  // The deepest errors say what is wrong; the others only that something under them is.
  const said = result.errors
    .filter(
      (error) =>
        !/^(A subschema had errors|Property .* does not match schema|Items did not match schema)/.test(
          error.error,
        ),
    )
    .slice(0, 3)
    .map((error) => `${error.instanceLocation.replace(/^#/, '') || '/'}: ${error.error}`);
  const why = said.length > 0 ? said : result.errors.slice(0, 1).map((error) => error.error);
  return {
    problem: `"${type}" is not right (${why.join('; ')}); help("op:${type}") gives its fields`,
  };
}

/** The JSON Schema of one kind of operation, with only the definitions it uses. */
export function operationSchema(type: string): Schema | undefined {
  const variant = variants.get(type);
  if (variant === undefined) return undefined;
  const used = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === '$ref' && typeof value === 'string' && value.startsWith('#/$defs/')) {
          const name = value.slice('#/$defs/'.length);
          if (!used.has(name)) {
            used.add(name);
            visit(schema.$defs[name]);
          }
        } else visit(value);
      }
    }
  };
  visit(variant);
  const $defs = Object.fromEntries([...used].toSorted().map((name) => [name, schema.$defs[name]]));
  return used.size === 0 ? variant : { ...variant, $defs };
}
