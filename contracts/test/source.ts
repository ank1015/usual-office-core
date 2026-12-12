// The TypeScript a contract describes, as the compiler reads it (`typescript/unstable/sync`):
// the members of a type, whether each is optional, and the interface that declares it. The
// files are read as `tsc -p .` reads them, with the repository's tsconfig.json. A contract's
// own code blocks can be read too, as files beside it that exist only for the compiler.

import { join } from 'node:path';

import type { Identifier, Node, ObjectLiteralExpression } from 'typescript/unstable/ast';
import {
  isCallExpression,
  isIdentifier,
  isInterfaceDeclaration,
  isObjectLiteralExpression,
  isPropertyAssignment,
  isTypeAliasDeclaration,
  isVariableStatement,
} from 'typescript/unstable/ast/is';
import {
  API,
  type Checker,
  type InterfaceType,
  type LiteralType,
  type Project,
  SignatureKind,
  SymbolFlags,
  type Symbol as TsSymbol,
  type Type,
  TypeFlags,
  type TypeReference,
  type UnionOrIntersectionType,
} from 'typescript/unstable/sync';

export const root = join(import.meta.dirname, '../..');

/** A type as the contracts compare it. */
export type Shape =
  | { kind: 'string' | 'number' | 'boolean' | 'undefined' | 'null' | 'function' | 'other' }
  | { kind: 'literal'; value: string | number | boolean }
  | { kind: 'array'; of: Shape }
  | { kind: 'object'; members: Members }
  | { kind: 'union'; of: Shape[] };

export type Member = {
  /** Marked `?`. */
  optional: boolean;
  /** The interface that declares it, when one does. */
  from: string | undefined;
  /** Its type, read when asked. */
  shape(): Shape;
};

export type Members = Map<string, Member>;

/** `files` (relative to the repository), and `virtual` files that exist only for the compiler. */
export function openSources(
  files: readonly string[],
  virtual: Record<string, string> = {},
): Sources {
  return new Sources(files, virtual);
}

export class Sources implements Disposable {
  readonly #api: API;
  readonly #project: Project;
  readonly #checker: Checker;

  constructor(files: readonly string[], virtual: Record<string, string>) {
    // A project of these files alone, with the repository's options: a tsconfig only the
    // compiler sees.
    const config = join(root, 'tsconfig.contracts.json');
    const extra = new Map(Object.entries(virtual).map(([file, text]) => [join(root, file), text]));
    extra.set(
      config,
      JSON.stringify({
        extends: './tsconfig.json',
        include: [],
        files: [...files, ...extra.keys()],
      }),
    );
    this.#api = new API({
      cwd: root,
      fs: {
        readFile: (file) => extra.get(file),
        fileExists: (file) => (extra.has(file) ? true : undefined),
      },
    });
    const project = this.#api.updateSnapshot({ openProjects: [config] }).getProject(config);
    if (!project) throw new Error('The compiler opened no project for the contracts.');
    this.#project = project;
    this.#checker = project.checker;
  }

  /** The type declared as `name` at the top of `file` (an interface, a type or a const). */
  type(file: string, name: string): Type {
    const source = this.#source(file);
    const names: Identifier[] = [];
    for (const statement of source.statements) {
      if (isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (isIdentifier(declaration.name)) names.push(declaration.name);
        }
      } else if (isInterfaceDeclaration(statement) || isTypeAliasDeclaration(statement)) {
        names.push(statement.name);
      }
    }
    const named = names.find((identifier) => identifier.text === name);
    const symbol = named && this.#checker.getSymbolAtLocation(named);
    if (!symbol) throw new Error(`${file} declares no ${name}.`);
    return symbol.flags & (SymbolFlags.Interface | SymbolFlags.TypeAlias)
      ? this.#checker.getDeclaredTypeOfSymbol(symbol)
      : (this.#checker.getTypeOfSymbol(symbol) ?? this.#checker.getUnknownType());
  }

  /** The interfaces `file` declares at its top, by name. */
  interfaces(file: string): string[] {
    const source = this.#source(file);
    return source.statements.flatMap((s) => (isInterfaceDeclaration(s) ? [s.name.text] : []));
  }

  /** The members of `name` in `file`, by name. */
  members(file: string, name: string): Members {
    return this.#members(this.type(file, name));
  }

  /** The names of the interfaces `name` extends. */
  bases(file: string, name: string): string[] {
    const type = this.type(file, name) as InterfaceType;
    return this.#checker.getBaseTypes(type).map((base) => this.#checker.typeToString(base));
  }

  /** The type `name` in `file`, read as a shape. */
  shape(file: string, name: string): Shape {
    return this.#shape(this.type(file, name));
  }

  /** The literals of a union of them (`'a' | 'b'`), or of a const tuple of them. */
  literals(file: string, name: string): (string | number | boolean)[] {
    const shape = this.shape(file, name);
    const of =
      shape.kind === 'union' ? shape.of : shape.kind === 'array' ? flat(shape.of) : [shape];
    return of.map((s) => {
      if (s.kind !== 'literal') throw new Error(`${name} in ${file} is not a union of literals.`);
      return s.value;
    });
  }

  /** The object given to the first call of `callee` in `file`: its keys, and the objects they
   * are given. For a code block's example (`defineExtension({ … })`). */
  argument(file: string, callee: string): Keys {
    let found: ObjectLiteralExpression | undefined;
    const visit = (node: Node): void => {
      if (found) return;
      if (isCallExpression(node) && isIdentifier(node.expression)) {
        const [first] = node.arguments;
        if (node.expression.text === callee && first && isObjectLiteralExpression(first)) {
          found = first;
          return;
        }
      }
      node.forEachChild(visit);
    };
    this.#source(file).forEachChild(visit);
    if (!found) throw new Error(`${file} gives no object to ${callee}.`);
    return keysOf(found);
  }

  #source(file: string) {
    const source = this.#project.program.getSourceFile(join(root, file));
    if (!source) throw new Error(`The compiler has no ${file}.`);
    return source;
  }

  #members(type: Type): Members {
    const members: Members = new Map();
    for (const symbol of this.#checker.getPropertiesOfType(type)) {
      const declaration = symbol.declarations[0]?.resolve();
      const parent = declaration?.parent as { name?: { text?: string } } | undefined;
      members.set(memberName(symbol), {
        optional: (symbol.flags & SymbolFlags.Optional) !== 0,
        from: parent?.name?.text,
        shape: () => {
          const of = this.#checker.getTypeOfSymbol(symbol);
          return of ? this.#shape(of) : { kind: 'other' };
        },
      });
    }
    return members;
  }

  #shape(type: Type): Shape {
    const checker = this.#checker;
    const { flags } = type;
    if (flags & TypeFlags.Union) {
      const of = (type as UnionOrIntersectionType).getTypes().map((t) => this.#shape(t));
      // `boolean` is `true | false`.
      const booleans = of.filter((s) => s.kind === 'literal' && typeof s.value === 'boolean');
      if (booleans.length === 2) {
        return union([{ kind: 'boolean' }, ...of.filter((s) => !booleans.includes(s))]);
      }
      return union(of);
    }
    const { value } = type as LiteralType;
    if (flags & TypeFlags.StringLiteral) return { kind: 'literal', value: String(value) };
    if (flags & TypeFlags.NumberLiteral) return { kind: 'literal', value: Number(value) };
    if (flags & TypeFlags.BooleanLiteral) {
      return { kind: 'literal', value: checker.typeToString(type) === 'true' };
    }
    if (flags & TypeFlags.String) return { kind: 'string' };
    if (flags & TypeFlags.Number) return { kind: 'number' };
    if (flags & TypeFlags.Boolean) return { kind: 'boolean' };
    if (flags & TypeFlags.Undefined) return { kind: 'undefined' };
    if (flags & TypeFlags.Null) return { kind: 'null' };
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const of = checker.getTypeArguments(type as TypeReference).map((t) => this.#shape(t));
      return { kind: 'array', of: union(of) };
    }
    if (checker.getSignaturesOfType(type, SignatureKind.Call).length > 0) {
      return { kind: 'function' };
    }
    if (flags & (TypeFlags.Object | TypeFlags.Intersection)) {
      return { kind: 'object', members: this.#members(type) };
    }
    return { kind: 'other' };
  }

  [Symbol.dispose]() {
    this.#api.close();
  }
}

/** An object literal's keys, and the object literals they are given. */
export type Keys = Map<string, Keys | undefined>;

function keysOf(object: ObjectLiteralExpression): Keys {
  const keys: Keys = new Map();
  for (const property of object.properties) {
    if (!isPropertyAssignment(property) || !isIdentifier(property.name)) continue;
    const value = property.initializer;
    keys.set(property.name.text, isObjectLiteralExpression(value) ? keysOf(value) : undefined);
  }
  return keys;
}

/** A member's name as code writes it: `[Symbol.asyncDispose]` for a well-known symbol. */
function memberName(symbol: TsSymbol): string {
  const known = /^__@(\w+)@\d+$/.exec(symbol.name);
  return known ? `[Symbol.${known[1]}]` : symbol.name;
}

function union(of: Shape[]): Shape {
  return of.length === 1 && of[0] ? of[0] : { kind: 'union', of };
}

function flat(shape: Shape): Shape[] {
  return shape.kind === 'union' ? shape.of : [shape];
}

/** A union's members that are objects, each one's members. */
export function variants(shape: Shape): Members[] {
  return flat(shape).flatMap((s) => (s.kind === 'object' ? [s.members] : []));
}

/** Whether a member may be left out: marked `?`, or its type takes `undefined` (JSON drops it). */
export function mayBeAbsent(member: Member): boolean {
  if (member.optional) return true;
  const shape = member.shape();
  return flat(shape).some((s) => s.kind === 'undefined');
}
