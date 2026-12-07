type Schema = Record<string, unknown>;
const object = (value: unknown): value is Schema => value !== null && typeof value === "object" && !Array.isArray(value);

function dereference(schema: Schema, root: Schema): Schema {
  const seen = new Set<string>();
  while (typeof schema.$ref === "string" && schema.$ref.startsWith("#/") && !seen.has(schema.$ref)) {
    seen.add(schema.$ref);
    let resolved: unknown = root;
    for (const part of schema.$ref.slice(2).split("/"))
      resolved = object(resolved) ? resolved[part.replace(/~1/g, "/").replace(/~0/g, "~")] : undefined;
    if (!object(resolved)) break;
    schema = { ...resolved, ...Object.fromEntries(Object.entries(schema).filter(([key]) => key !== "$ref")) };
  }
  return schema;
}

/** Structural branch selection; the original Zod schema still validates all constraints. */
function matches(value: unknown, raw: unknown, root: Schema): boolean {
  if (typeof raw === "boolean") return raw;
  if (!object(raw)) return true;
  const schema = dereference(raw, root);
  if ("const" in schema && value !== schema.const) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  const branches = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(branches) && !branches.some(branch => matches(value, branch, root))) return false;
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length && !types.some(type => type === "null" ? value === null
    : type === "object" ? object(value) : type === "array" ? Array.isArray(value)
    : type === "integer" ? Number.isInteger(value) : typeof value === type)) return false;
  if (object(value) && object(schema.properties)) {
    if (Array.isArray(schema.required) && schema.required.some(key => typeof key === "string" && !Object.hasOwn(value, key))) return false;
    for (const [key, child] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) { if (schema.additionalProperties === false) return false; }
      else if (!matches(child, schema.properties[key], root)) return false;
    }
  }
  if (Array.isArray(value) && schema.items && !value.every(item => matches(item, schema.items, root))) return false;
  return true;
}

/** OpenAI strict output requires closed objects and every property in required. */
function convertSchema(value: unknown, requireAll: boolean): unknown {
  if (!object(value)) return value;
  const converted: Schema = { ...value };
  delete converted.$schema;
  for (const key of ["$defs", "definitions", "patternProperties"])
    if (object(value[key])) converted[key] = Object.fromEntries(Object.entries(value[key]).map(([name, child]) => [name, convertSchema(child, requireAll)]));
  for (const key of ["items", "additionalProperties", "not", "if", "then", "else"])
    if (object(value[key])) converted[key] = convertSchema(value[key], requireAll);
  for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"])
    if (Array.isArray(value[key])) {
      converted[key === "oneOf" ? "anyOf" : key] = value[key].map(child => convertSchema(child, requireAll));
      if (key === "oneOf") delete converted.oneOf;
    }
  if (object(value.properties)) {
    const required = new Set(Array.isArray(value.required) ? value.required : []);
    converted.properties = Object.fromEntries(Object.entries(value.properties).map(([key, child]) => {
      const schema = convertSchema(child, requireAll);
      const nullable = object(schema) && (schema.type === "null" || (Array.isArray(schema.type) && schema.type.includes("null"))
        || (Array.isArray(schema.anyOf) && schema.anyOf.some(branch => object(branch) && branch.type === "null")));
      return [key, !requireAll || required.has(key) || nullable ? schema : { anyOf: [schema, { type: "null" }] }];
    }));
    converted.required = requireAll ? Object.keys(value.properties) : [...required];
    converted.additionalProperties = false;
  }
  return converted;
}

export const strictOutputSchema = (value: unknown): unknown => convertSchema(value, true);

/** Host tools validate the original required fields after wire placeholders are decoded. */
export const toolRuntimeSchema = (value: unknown): unknown => convertSchema(value, false);

/** Undo only nullable placeholders introduced for omitted optional properties. */
export function decodeStructuredOutput(value: unknown, schema: Schema): unknown {
  function decode(input: unknown, raw: unknown): unknown {
    if (!object(raw)) return input;
    const node = dereference(raw, schema);
    const branches = node.anyOf ?? node.oneOf;
    if (Array.isArray(branches)) {
      for (const branch of branches) {
        const candidate = decode(input, branch);
        if (matches(candidate, branch, schema)) return candidate;
      }
    }
    if (Array.isArray(input) && node.items) return input.map(item => decode(item, node.items));
    if (object(input) && object(node.properties)) {
      const properties = node.properties, required = new Set(Array.isArray(node.required) ? node.required : []);
      return Object.fromEntries(Object.entries(input).flatMap(([key, child]) => {
        if (!Object.hasOwn(properties, key)) return [[key, child]];
        if (child === null && !required.has(key) && !matches(null, properties[key], schema)) return [];
        return [[key, decode(child, properties[key])]];
      }));
    }
    return input;
  }
  return decode(value, schema);
}
