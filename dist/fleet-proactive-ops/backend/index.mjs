import { createRequire as __fleetCreateRequire } from "node:module"; const require = __fleetCreateRequire(import.meta.url);

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/define.js
function defineExtension(extension) {
  return extension;
}
function defineTool(tool) {
  return tool;
}
function section(key, render, options) {
  return options?.tag === void 0 ? { key, render } : { key, render, tag: options.tag };
}
function hook(task, handlers) {
  return { task: task.definition.name, handlers };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/builders.js
function str(options = {}) {
  return { type: "string", ...options };
}
function num(options = {}) {
  return { type: "number", ...options };
}
function int(options = {}) {
  return { type: "integer", ...options };
}
function bool(options = {}) {
  return { type: "boolean", ...options };
}
function lit(value, options = {}) {
  return { const: value, ...options };
}
function oneOf(values, options = {}) {
  return { enum: values, ...options };
}
function union(schemas, options = {}) {
  return { anyOf: schemas, ...options };
}
function arr(items, options = {}) {
  return { type: "array", items, ...options };
}
var Optional = class {
  schema;
  constructor(schema) {
    this.schema = schema;
  }
};
function opt(schema) {
  return new Optional(schema);
}
function obj(properties, options = {}) {
  const { open, ...annotations } = options;
  const props = {};
  const required = [];
  for (const [name, property] of Object.entries(properties)) {
    if (property instanceof Optional)
      props[name] = property.schema;
    else {
      props[name] = property;
      required.push(name);
    }
  }
  return {
    type: "object",
    properties: props,
    ...required.length > 0 ? { required } : {},
    ...open === true ? {} : { additionalProperties: false },
    ...annotations
  };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/checks.js
var ALWAYS = () => true;
var NEVER = () => false;
var IS_STRING = (v) => typeof v === "string";
var IS_NUMBER = (v) => Number.isFinite(v);
var IS_INTEGER = (v) => Number.isInteger(v);
var IS_BOOLEAN = (v) => typeof v === "boolean";
var IS_NULL = (v) => v === null;
var IS_ARRAY = (v) => Array.isArray(v);
var IS_BYTES = (v) => v instanceof Uint8Array;
var IS_BIGINT = (v) => typeof v === "bigint";
var IS_UNDEFINED = (v) => v === void 0;
var IS_OBJECT = (v) => isObject(v);
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Uint8Array);
}
var TYPE_CHECKS = /* @__PURE__ */ new Map([
  ["string", IS_STRING],
  ["number", IS_NUMBER],
  ["integer", IS_INTEGER],
  ["boolean", IS_BOOLEAN],
  ["null", IS_NULL],
  ["array", IS_ARRAY],
  ["object", IS_OBJECT],
  ["bytes", IS_BYTES],
  ["bigint", IS_BIGINT],
  ["undefined", IS_UNDEFINED]
]);
var leaves = new WeakMap([
  [IS_STRING, [1, void 0]],
  [IS_NUMBER, [2, void 0]],
  [IS_INTEGER, [3, void 0]],
  [IS_BOOLEAN, [4, void 0]],
  [IS_NULL, [5, void 0]],
  [ALWAYS, [6, void 0]]
]);
function leafOf(check) {
  return leaves.get(check);
}
function leaf(code, arg, check) {
  leaves.set(check, [code, arg]);
  return check;
}
var Bounds = class {
  min;
  max;
  xmin;
  xmax;
  constructor(min, max, xmin, xmax) {
    this.min = min;
    this.max = max;
    this.xmin = xmin;
    this.xmax = xmax;
  }
};
function leafOk(code, x, arg) {
  switch (code) {
    case 1:
      return typeof x === "string";
    case 2:
      return Number.isFinite(x);
    case 3:
      return Number.isInteger(x);
    case 4:
      return typeof x === "boolean";
    case 5:
      return x === null;
    case 7:
      return x === arg;
    case 8: {
      const list = arg;
      for (let i = 0; i < list.length; i++)
        if (list[i] === x)
          return true;
      return false;
    }
    case 9:
      return (typeBits(x) & arg) !== 0;
    case 10:
      return Number.isInteger(x) && inBounds(x, arg);
    case 11:
      return Number.isFinite(x) && inBounds(x, arg);
    case 12:
      return typeof x === "string" && lengthOk(x, arg.min, arg.max);
    case 13:
      return typeof x === "string" && arg.test(x);
    default:
      return true;
  }
}
function inBounds(x, b) {
  return x >= b.min && x <= b.max && x > b.xmin && x < b.xmax;
}
var GUARD_NONE = 0;
var GUARD_STRICT = 1;
var GUARD_LOOSE = 2;
var CODE = 15;
var REQUIRED = 16;
var INHERITED = 32;
function and(parts) {
  switch (parts.length) {
    case 0:
      return ALWAYS;
    case 1:
      return parts[0];
    case 2: {
      const [a, b] = parts;
      return (v) => a(v) && b(v);
    }
    case 3: {
      const [a, b, c] = parts;
      return (v) => a(v) && b(v) && c(v);
    }
    default:
      return (v) => {
        for (let i = 0; i < parts.length; i++)
          if (!parts[i](v))
            return false;
        return true;
      };
  }
}
function indirect(slot) {
  return (v) => slot.check(v);
}
function scopedCheck(scope, uri, check) {
  return (v) => {
    scope.push(uri);
    const ok = check(v);
    scope.pop();
    return ok;
  };
}
function typeCheck(types) {
  if (types.length === 1)
    return (typeof types[0] === "string" ? TYPE_CHECKS.get(types[0]) : void 0) ?? NEVER;
  return maskCheck(typeMask(types));
}
var TYPE_BITS = /* @__PURE__ */ new Map([
  ["string", 1],
  ["number", 2],
  ["integer", 4],
  ["boolean", 8],
  ["null", 16],
  ["array", 32],
  ["object", 64],
  ["bytes", 128],
  ["bigint", 256],
  ["undefined", 512]
]);
function typeMask(types) {
  let mask = 0;
  for (const t of types)
    if (typeof t === "string")
      mask |= TYPE_BITS.get(t) ?? 0;
  return mask;
}
function typeBits(v) {
  switch (typeof v) {
    case "string":
      return 1;
    case "number":
      return Number.isInteger(v) ? 6 : Number.isFinite(v) ? 2 : 0;
    case "boolean":
      return 8;
    case "object":
      return v === null ? 16 : Array.isArray(v) ? 32 : v instanceof Uint8Array ? 128 : 64;
    case "bigint":
      return 256;
    case "undefined":
      return 512;
    default:
      return 0;
  }
}
function maskCheck(mask) {
  return leaf(9, mask, (v) => (typeBits(v) & mask) !== 0);
}
function maskedAnyCheck(mask, checks) {
  if (checks.length === 0)
    return maskCheck(mask);
  const rest = checks.length === 1 ? checks[0] : anyCheck(checks);
  return (v) => (typeBits(v) & mask) !== 0 || rest(v);
}
function bytesCheck(min, max) {
  return (v) => v instanceof Uint8Array && v.length >= min && v.length <= max;
}
function codePoints(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++, n++) {
    const c = s.charCodeAt(i);
    if (c >= 55296 && c <= 56319 && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 56320 && next <= 57343)
        i++;
    }
  }
  return n;
}
function lengthOk(s, min, max) {
  const units = s.length;
  if (units < min)
    return false;
  if (units < 2 * min && codePoints(s) < min)
    return false;
  return units <= max || codePoints(s) <= max;
}
function stringCheck(strict, min, max, re, format) {
  if (re !== void 0 && min === 0 && max === Number.POSITIVE_INFINITY && format === void 0) {
    return strict ? leaf(13, re, (v) => typeof v === "string" && re.test(v)) : (v) => typeof v !== "string" || re.test(v);
  }
  if (re === void 0 && format === void 0) {
    return strict ? leaf(12, new Bounds(min, max, 0, 0), (v) => typeof v === "string" && lengthOk(v, min, max)) : (v) => typeof v !== "string" || lengthOk(v, min, max);
  }
  return (v) => {
    if (typeof v !== "string")
      return !strict;
    return lengthOk(v, min, max) && (re === void 0 || re.test(v)) && (format === void 0 || format(v));
  };
}
function numberCheck(mode, min, max, xmin, xmax, multipleOf) {
  const check = (v) => {
    if (typeof v !== "number" && typeof v !== "bigint")
      return mode === 0;
    if (mode === 3 ? typeof v !== "bigint" : mode !== 0 && !Number.isFinite(v))
      return false;
    if (mode === 2 && !Number.isInteger(v))
      return false;
    return v >= min && v <= max && v > xmin && v < xmax && (multipleOf === void 0 || isMultiple(v, multipleOf));
  };
  const plain = typeof min === "number" && typeof max === "number" && typeof xmin === "number" && typeof xmax === "number";
  if (mode === 0 || mode === 3 || multipleOf !== void 0 || !plain)
    return check;
  return leaf(mode === 2 ? 10 : 11, new Bounds(min, max, xmin, xmax), check);
}
function isMultiple(v, d) {
  if (typeof v === "bigint" || typeof d === "bigint") {
    if (typeof v === "number" && !Number.isInteger(v) || typeof d === "number" && !Number.isInteger(d))
      return false;
    const divisor = BigInt(d);
    return divisor !== 0n && BigInt(v) % divisor === 0n;
  }
  const q = v / d;
  if (Number.isInteger(q))
    return true;
  if (!Number.isFinite(q))
    return v % d === 0;
  const [vc, ve] = decimal(v);
  const [dc, de] = decimal(d);
  return ve >= de ? vc * 10n ** BigInt(ve - de) % dc === 0n : vc % (dc * 10n ** BigInt(de - ve)) === 0n;
}
function decimal(x) {
  const [mantissa, exponent = "0"] = Math.abs(x).toString().split("e");
  const point = mantissa.indexOf(".");
  const fraction = point < 0 ? 0 : mantissa.length - point - 1;
  return [BigInt(mantissa.replace(".", "")), Number(exponent) - fraction];
}
function guardObject(inner, strict) {
  return strict ? (v) => isObject(v) && inner(v) : (v) => !isObject(v) || inner(v);
}
function guardArray(inner, strict) {
  return strict ? (v) => Array.isArray(v) && inner(v) : (v) => !Array.isArray(v) || inner(v);
}
function declaredObject(entries2, requiredCount, closed, guard) {
  const n = entries2.length;
  return (v) => {
    if (guard !== GUARD_NONE && !isObject(v))
      return guard === GUARD_LOOSE;
    const o = v;
    let required = 0;
    let next = 0;
    for (const k in o) {
      let i = next;
      if (entries2[i] !== k) {
        i = 0;
        while (i < n && entries2[i] !== k)
          i += 3;
        if (i === n) {
          if (closed)
            return false;
          continue;
        }
      }
      next = i + 3;
      const x = o[k];
      const f = entries2[i + 2];
      if (x === void 0 && !(f & REQUIRED))
        continue;
      const c = f & CODE;
      if (c !== 0 ? !leafOk(c, x, entries2[i + 1]) : !entries2[i + 1](x))
        return false;
      if (f & REQUIRED)
        required++;
    }
    return required === requiredCount;
  };
}
function openObject(entries2, keys, extraRequired, patterns, additional, guard) {
  const known = patterns.length > 0 || additional !== void 0 ? new Set(keys) : void 0;
  return (v) => {
    if (guard !== GUARD_NONE && !isObject(v))
      return guard === GUARD_LOOSE;
    const o = v;
    for (let i = 0; i < entries2.length; i += 3) {
      const k = entries2[i];
      const x = o[k];
      const f = entries2[i + 2];
      if (x === void 0 && !(f & REQUIRED && Object.hasOwn(o, k)) || f & INHERITED && !Object.hasOwn(o, k)) {
        if (f & REQUIRED)
          return false;
        continue;
      }
      const c = f & CODE;
      if (c !== 0 ? !leafOk(c, x, entries2[i + 1]) : !entries2[i + 1](x))
        return false;
    }
    for (let i = 0; i < extraRequired.length; i++)
      if (!Object.hasOwn(o, extraRequired[i]))
        return false;
    if (known === void 0)
      return true;
    for (const k of Object.keys(o)) {
      let matched = known.has(k);
      for (let i = 0; i < patterns.length; i++) {
        if (patterns[i][0].test(k)) {
          matched = true;
          if (!patterns[i][1](o[k]))
            return false;
        }
      }
      if (!matched && additional !== void 0 && !additional(o[k]))
        return false;
    }
    return true;
  };
}
function propertyNamesCheck(check) {
  return (v) => {
    for (const k in v)
      if (!check(k))
        return false;
    return true;
  };
}
function propertyCountCheck(min, max) {
  return (v) => {
    let n = 0;
    for (const _ in v)
      n++;
    return n >= min && n <= max;
  };
}
function dependentRequiredCheck(entries2) {
  return (v) => {
    const o = v;
    for (const [k, list] of entries2)
      if (Object.hasOwn(o, k)) {
        for (const r of list)
          if (!Object.hasOwn(o, r))
            return false;
      }
    return true;
  };
}
function dependentSchemasCheck(entries2) {
  return (v) => {
    for (const [k, check] of entries2)
      if (Object.hasOwn(v, k) && !check(v))
        return false;
    return true;
  };
}
var NO_LEAF = [0, void 0];
function listCheck(guard, min, max, prefix, rest) {
  const n = prefix.length;
  const [code, arg] = (rest === void 0 ? void 0 : leafOf(rest)) ?? NO_LEAF;
  return (v) => {
    if (!Array.isArray(v))
      return guard === GUARD_LOOSE;
    const length = v.length;
    if (length < min || length > max)
      return false;
    const m = length < n ? length : n;
    for (let i = 0; i < m; i++)
      if (!prefix[i](v[i]))
        return false;
    if (rest === void 0)
      return true;
    if (code !== 0) {
      for (let i = n; i < length; i++)
        if (!leafOk(code, v[i], arg))
          return false;
      return true;
    }
    for (let i = n; i < length; i++)
      if (!rest(v[i]))
        return false;
    return true;
  };
}
function itemsCheck(prefix, rest) {
  return listCheck(GUARD_NONE, 0, Number.POSITIVE_INFINITY, prefix, rest);
}
function lengthCheck(min, max) {
  return (v) => v.length >= min && v.length <= max;
}
function containsCheck(check, min, max) {
  return (v) => {
    const list = v;
    let n = 0;
    for (let i = 0; i < list.length; i++)
      if (check(list[i]) && ++n > max)
        return false;
    return n >= min;
  };
}
function uniqueCheck(v) {
  const list = v;
  for (let i = 1; i < list.length; i++)
    for (let j = 0; j < i; j++)
      if (deepEqual(list[i], list[j]))
        return false;
  return true;
}
function enumCheck(values) {
  const primitives = values.filter((x) => typeof x !== "object" || x === null);
  if (primitives.length === values.length && primitives.length <= 8) {
    return leaf(8, primitives, (v) => {
      for (let i = 0; i < primitives.length; i++)
        if (primitives[i] === v)
          return true;
      return false;
    });
  }
  const set = new Set(primitives);
  const objects = values.filter((x) => typeof x === "object" && x !== null);
  return (v) => set.has(v) || typeof v === "object" && objects.some((o) => deepEqual(v, o));
}
function constCheck(value) {
  if (typeof value !== "object" || value === null)
    return leaf(7, value, (v) => v === value);
  return (v) => deepEqual(v, value);
}
function anyCheck(checks) {
  return (v) => {
    for (let i = 0; i < checks.length; i++)
      if (checks[i](v))
        return true;
    return false;
  };
}
function oneCheck(checks) {
  return (v) => {
    let n = 0;
    for (let i = 0; i < checks.length; i++)
      if (checks[i](v) && ++n > 1)
        return false;
    return n === 1;
  };
}
function notCheck(check) {
  return (v) => !check(v);
}
function ifCheck(cond, then, otherwise) {
  return (v) => cond(v) ? then(v) : otherwise(v);
}
function taggedCheck(key, tags, checks) {
  return (v) => {
    if (!isObject(v))
      return false;
    const tag = v[key];
    for (let i = 0; i < tags.length; i++)
      if (tags[i] === tag)
        return checks[i](v);
    return false;
  };
}
function deepEqual(a, b) {
  if (a === b)
    return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null)
    return false;
  const array = Array.isArray(a);
  if (array !== Array.isArray(b))
    return false;
  if (array) {
    const x2 = a;
    const y2 = b;
    if (x2.length !== y2.length)
      return false;
    for (let i = 0; i < x2.length; i++)
      if (!deepEqual(x2[i], y2[i]))
        return false;
    return true;
  }
  const x = a;
  const y = b;
  const keys = Object.keys(x);
  if (keys.length !== Object.keys(y).length)
    return false;
  for (const k of keys)
    if (!Object.hasOwn(y, k) || !deepEqual(x[k], y[k]))
      return false;
  return true;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/resolver.js
var DEFAULT_BASE = "https://json-schema.invalid/root.json";
var Resolver = class {
  draft;
  /** The base URI the root schema is walked from; walkers apply the root's own `$id` through `baseFor`. */
  rootBase = DEFAULT_BASE;
  /** Schema object to the base URI it was indexed under. */
  baseOf = /* @__PURE__ */ new Map();
  /** URI (with a `#name` fragment) of every `$dynamicAnchor`, to its schema. */
  dynamicAnchors = /* @__PURE__ */ new Map();
  root;
  options;
  registry = /* @__PURE__ */ new Map();
  rejectUnresolved;
  /** The references that named nothing and resolved to `false` (with `unresolvedRefs: "reject"`). */
  unresolved = /* @__PURE__ */ new Set();
  resources = /* @__PURE__ */ new Map();
  anchors = /* @__PURE__ */ new Map();
  indexed = false;
  constructor(root, options) {
    this.draft = options.draft === "7" ? "7" : "2020-12";
    this.root = root;
    this.options = options;
    this.rejectUnresolved = options.unresolvedRefs === "reject";
  }
  /**
   * The base URI of `node`, whose parent has `base`: its `$id` changes it, unless draft 7 makes the `$id` inert. Once
   * the schema is indexed, the indexed base (a resolved reference target already has its own).
   */
  baseFor(node, base) {
    let indexed = this.baseOf.get(node);
    if (indexed !== void 0)
      return indexed;
    const id = node.$id;
    if (typeof id !== "string")
      return base;
    if (!this.indexed) {
      this.ensureIndexed();
      indexed = this.baseOf.get(node);
      if (indexed !== void 0)
        return indexed;
    }
    if (this.draft === "7" && (typeof node.$ref === "string" || id.startsWith("#")))
      return base;
    return documentOf(resolveUri(id, base));
  }
  /** Indexes the root schema and the registered documents' URIs (once). */
  ensureIndexed() {
    if (this.indexed)
      return;
    this.indexed = true;
    for (const [uri, schema] of Object.entries(this.options.schemas ?? {})) {
      this.registry.set(documentOf(resolveUri(uri, DEFAULT_BASE)), schema);
    }
    this.resources.set(DEFAULT_BASE, this.root);
    this.index(this.root, DEFAULT_BASE);
  }
  /**
   * The schema a reference names, with the base URI it compiles under. Throws if it names nothing, or, with
   * `unresolvedRefs: "reject"`, resolves to `false`, the schema no value passes.
   */
  resolve(ref, base) {
    this.ensureIndexed();
    if (!this.rejectUnresolved)
      return this.find(ref, base);
    try {
      return this.find(ref, base);
    } catch {
      this.unresolved.add(resolveUri(ref, base));
      return { node: false, base };
    }
  }
  /** Whether `ref`, from `base`, named nothing and resolved to `false`. */
  isUnresolved(ref, base) {
    return this.unresolved.has(resolveUri(ref, base));
  }
  find(ref, base) {
    const uri = resolveUri(ref, base);
    const doc = documentOf(uri);
    const fragment = uri.length > doc.length ? decodeURIComponent(uri.slice(doc.length + 1)) : "";
    const root = this.resources.has(doc) ? this.resources.get(doc) : this.load(doc);
    if (root === void 0)
      throw new Error(`Unresolved $ref ${ref} (no schema registered for ${doc})`);
    if (fragment === "")
      return { node: root, base: doc };
    if (fragment.startsWith("/"))
      return this.pointer(root, doc, fragment);
    const target = this.anchors.get(`${doc}#${fragment}`);
    if (target === void 0)
      throw new Error(`Unresolved $ref ${ref} (no anchor ${fragment} in ${doc})`);
    return { node: target, base: this.baseOf.get(target) ?? doc };
  }
  /** Whether `node` is the root of the schema resource at `base`. */
  isResource(node, base) {
    this.ensureIndexed();
    return this.resources.get(base) === node;
  }
  // Walks only keywords that hold subschemas: an `$id` inside `enum`, `const` or an unknown keyword names nothing.
  index(node, base) {
    if (!isSchemaObject(node) || this.baseOf.has(node))
      return;
    let b = base;
    const refOnly = this.draft === "7" && typeof node.$ref === "string";
    if (!refOnly && typeof node.$id === "string") {
      if (this.draft === "7" && node.$id.startsWith("#"))
        this.anchors.set(documentOf(b) + node.$id, node);
      else {
        const uri = resolveUri(node.$id, b);
        b = documentOf(uri);
        this.resources.set(b, node);
        if (uri.length > b.length + 1)
          this.anchors.set(uri, node);
      }
    }
    this.baseOf.set(node, b);
    if (refOnly)
      return;
    if (this.draft !== "7") {
      if (typeof node.$anchor === "string")
        this.anchors.set(`${b}#${node.$anchor}`, node);
      if (typeof node.$dynamicAnchor === "string") {
        this.anchors.set(`${b}#${node.$dynamicAnchor}`, node);
        this.dynamicAnchors.set(`${b}#${node.$dynamicAnchor}`, node);
      }
    }
    for (const key of SCHEMA_KEYWORDS)
      this.index(node[key], b);
    for (const key of MAP_KEYWORDS) {
      const map2 = node[key];
      if (isSchemaObject(map2))
        for (const k of Object.keys(map2))
          this.index(map2[k], b);
    }
    for (const key of ARRAY_KEYWORDS) {
      const list = node[key];
      if (Array.isArray(list))
        for (const s of list)
          this.index(s, b);
    }
  }
  load(doc) {
    const schema = this.registry.get(doc);
    if (schema === void 0)
      return void 0;
    this.resources.set(doc, schema);
    this.index(schema, doc);
    return schema;
  }
  pointer(root, base, fragment) {
    let node = root;
    let b = base;
    for (const raw of fragment.split("/").slice(1)) {
      const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
      node = typeof node === "object" && node !== null && Object.hasOwn(node, key) ? node[key] : void 0;
      if (node === void 0)
        throw new Error(`Unresolved $ref #${fragment} in ${base}`);
      if (typeof node === "object" && node !== null)
        b = this.baseOf.get(node) ?? b;
    }
    return { node, base: b };
  }
};
var SCHEMA_KEYWORDS = [
  "additionalProperties",
  "propertyNames",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "unevaluatedProperties",
  "unevaluatedItems",
  "additionalItems",
  "contentSchema",
  "items"
];
var MAP_KEYWORDS = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas", "dependencies"];
var ARRAY_KEYWORDS = ["allOf", "anyOf", "oneOf", "prefixItems", "items"];
function isSchemaObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function resolveUri(ref, base) {
  try {
    return new URL(ref, base).href;
  } catch {
    return ref.startsWith("#") ? documentOf(base) + ref : ref;
  }
}
function documentOf(uri) {
  const hash = uri.indexOf("#");
  return hash < 0 ? uri : uri.slice(0, hash);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/shared.js
function sharedRegex(source) {
  const hit = regexes.get(source)?.deref();
  if (hit !== void 0)
    return hit;
  let re;
  try {
    re = new RegExp(source, "u");
  } catch {
    re = new RegExp(source);
  }
  regexes.set(source, new WeakRef(re));
  regexCleanup.register(re, source);
  return re;
}
var regexes = /* @__PURE__ */ new Map();
var regexCleanup = new FinalizationRegistry((source) => {
  if (regexes.get(source)?.deref() === void 0)
    regexes.delete(source);
});

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/coerce.js
var Coercer = class {
  c;
  schema;
  /**
   * The (schema node, value) pairs pass 2 is converting through a re-entry point, as a stack. Conversion can enter
   * a node again with the same value only through a `$ref` or by wrapping a single value into an array (also for
   * schemas that cycle through shared JS objects): a recursive schema that meets a value no branch accepts would
   * convert it without end. A pair already on the stack (primitives by value, objects by reference) leaves the value
   * unchanged. Only those two points push, so schemas without references or wraps pay nothing.
   */
  entered = [];
  /** How often a re-entry was cut short in this coerce() call; results computed across one are not memoized. */
  cuts = 0;
  /**
   * Results of `$ref` targets by (node, value) within one coerce() call: a recursive union whose branches all
   * convert the same children (and all fail) would convert them once per branch, exponentially in the depth.
   */
  memo = void 0;
  constructor(compiler2, schema) {
    this.c = compiler2;
    this.schema = schema;
  }
  /** `value` coerced: a copy along the changed paths only, or `value` itself when nothing changes. */
  coerce(value) {
    const base = this.c.r.rootBase;
    const withoutNulls = this.dropOptionalNulls(value, this.schema, base);
    return this.coerceTypes(this.convertOnly(withoutNulls), this.schema, base);
  }
  /** Pass 2 alone, as TypeBox's `Value.Convert` (the TypeBox conformance tests run it). */
  convertOnly(value) {
    try {
      return this.convert(this.schema, this.c.r.rootBase, value);
    } finally {
      this.memo = void 0;
      this.cuts = 0;
    }
  }
  /** `node` converted for `value` at a re-entry point: unchanged when that pair is already being converted. */
  reenter(node, base, value, memoize) {
    const entered = this.entered;
    for (let i = 0; i < entered.length; i += 2) {
      if (entered[i] === node && Object.is(entered[i + 1], value)) {
        this.cuts++;
        return value;
      }
    }
    const memo = memoize ? this.memo?.get(node) : void 0;
    if (memo?.has(value))
      return memo.get(value);
    const cuts = this.cuts;
    entered.push(node, value);
    let result;
    try {
      result = this.convert(node, base, value);
    } finally {
      entered.length -= 2;
    }
    if (memoize && this.cuts === cuts) {
      this.memo ??= /* @__PURE__ */ new Map();
      let values = this.memo.get(node);
      if (values === void 0) {
        values = /* @__PURE__ */ new Map();
        this.memo.set(node, values);
      }
      values.set(value, result);
    }
    return result;
  }
  /** Whether `value` passes the schema `node`; undefined when `node` cannot be compiled. */
  passes(node, base, value) {
    try {
      return this.c.check(node, this.baseOf(node, base))(value);
    } catch {
      return void 0;
    }
  }
  baseOf(node, base) {
    return isSchemaObject(node) ? this.c.r.baseFor(node, base) : base;
  }
  // ---------------------------------------------------------------------------------------------------------------
  // Pass 1: optional nulls
  // ---------------------------------------------------------------------------------------------------------------
  dropOptionalNulls(value, schema, base) {
    if (!isSchemaObject(schema))
      return value;
    const b = this.baseOf(schema, base);
    if (Array.isArray(value)) {
      return mapItems(value, (item, i) => {
        const itemSchema = itemSchemaAt(schema, i);
        return itemSchema === void 0 ? item : this.dropOptionalNulls(item, itemSchema, b);
      });
    }
    if (!isPlainObject(value))
      return value;
    const properties = isSchemaObject(schema.properties) ? schema.properties : {};
    const patterns = isSchemaObject(schema.patternProperties) ? Object.entries(schema.patternProperties).map(([pattern, item]) => [sharedRegex(pattern), item]) : [];
    const additional = isSchemaObject(schema.additionalProperties) ? schema.additionalProperties : void 0;
    if (patterns.length === 0 && additional === void 0 && !isSchemaObject(schema.properties))
      return value;
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    let out;
    const set = (key, next) => {
      if (next === (out ?? value)[key])
        return;
      out ??= { ...value };
      out[key] = next;
    };
    for (const [key, property] of Object.entries(properties)) {
      if (!Object.hasOwn(value, key))
        continue;
      const isRef = isSchemaObject(property) && typeof property.$ref === "string";
      if (value[key] === null && !required.has(key) && !isRef && this.passes(property, b, null) === false) {
        out ??= { ...value };
        delete out[key];
        continue;
      }
      set(key, this.dropOptionalNulls(value[key], property, b));
    }
    if (patterns.length > 0 || additional !== void 0) {
      for (const key of Object.keys(value)) {
        let matched = Object.hasOwn(properties, key);
        for (const [pattern, item] of patterns) {
          if (!pattern.test(key))
            continue;
          matched = true;
          set(key, this.dropOptionalNulls((out ?? value)[key], item, b));
        }
        if (!matched && additional !== void 0)
          set(key, this.dropOptionalNulls(value[key], additional, b));
      }
    }
    return out ?? value;
  }
  // ---------------------------------------------------------------------------------------------------------------
  // Pass 2: TypeBox's conversion rules
  // ---------------------------------------------------------------------------------------------------------------
  convert(node, base, value) {
    if (!isSchemaObject(node))
      return value;
    const b = this.baseOf(node, base);
    if (typeof node.$ref === "string") {
      let target;
      try {
        target = this.c.r.resolve(node.$ref, b);
      } catch {
        return value;
      }
      return isSchemaObject(target.node) ? this.reenter(target.node, target.base, value, true) : value;
    }
    return this.convertNode(node, b, value);
  }
  /** One schema node's conversion: its first keyword among `const`, `enum`, the unions, `allOf` and `type`. */
  convertNode(node, b, value) {
    if (Object.hasOwn(node, "const"))
      return convertLiteral(node.const, value);
    if (Array.isArray(node.enum))
      return this.convertEnum(node, node.enum, b, value);
    if (Array.isArray(node.anyOf))
      return this.convertUnion(node, node.anyOf, b, value);
    if (Array.isArray(node.oneOf))
      return this.convertUnion(node, node.oneOf, b, value);
    if (Array.isArray(node.allOf)) {
      let next = value;
      for (const member of node.allOf)
        next = this.convert(member, b, next);
      return this.convertMembers(node, b, next);
    }
    switch (node.type) {
      case "string":
        return orValue(tryString(value), value);
      case "number":
        return orValue(tryNumber(value), value);
      case "integer": {
        const result = tryNumber(value);
        return result === void 0 ? value : Math.trunc(result.value);
      }
      case "boolean":
        return orValue(tryBoolean(value), value);
      case "null":
        return orValue(tryNull(value), value);
      case "bigint":
        return orValue(tryBigInt(value), value);
      case "undefined":
        return orValue(tryUndefined(value), value);
      case "array":
        return this.convertArray(node, b, value);
      case "object":
        return this.convertObject(node, b, value);
      case void 0:
        if (node.properties !== void 0 || node.patternProperties !== void 0) {
          return this.convertObject(node, b, value);
        }
        if (node.items !== void 0 || node.prefixItems !== void 0)
          return this.convertArray(node, b, value);
        return value;
      default:
        return value;
    }
  }
  /** An enum is a union of its values: a member stays, else the first value the input converts to. */
  convertEnum(node, values, base, value) {
    if (values.some((member) => member === value))
      return value;
    for (const member of values) {
      const candidate = convertLiteral(member, value);
      if (candidate !== value && this.passes(node, base, candidate) === true)
        return candidate;
    }
    return value;
  }
  /**
   * A value one branch accepts stays; else the first branch's conversion that the whole union accepts. Branches are
   * converted in order and only until one is accepted, so a later recursive branch is not entered needlessly. A node
   * that also declares members (plain JSON Schema; TypeBox's never do) converts them into each candidate before it is
   * checked, so a branch is not discarded for a sibling property that is converted after it.
   */
  convertUnion(node, branches, base, value) {
    if (branches.some((branch) => this.passes(branch, base, value) === true))
      return this.convertMembers(node, base, value);
    for (const branch of branches) {
      const candidate = this.convertMembers(node, base, this.convert(branch, base, value));
      if (this.passes(node, base, candidate) === true)
        return candidate;
    }
    return this.convertMembers(node, base, value);
  }
  /** The object members of a union or intersection node, when it declares any. */
  convertMembers(node, base, value) {
    const declares = node.properties !== void 0 || node.patternProperties !== void 0 || node.additionalProperties !== void 0;
    return declares ? this.convertObject(node, base, value) : value;
  }
  convertArray(node, base, value) {
    const prefix = Array.isArray(node.items) ? node.items : Array.isArray(node.prefixItems) ? node.prefixItems : void 0;
    if (prefix !== void 0) {
      if (!Array.isArray(value))
        return value;
      const rest = Array.isArray(node.items) ? void 0 : node.items;
      return mapItems(value, (item2, i) => {
        const schema = i < prefix.length ? prefix[i] : rest;
        return schema === void 0 ? item2 : this.convert(schema, base, item2);
      });
    }
    if (Array.isArray(value)) {
      return node.items === void 0 ? value : mapItems(value, (item2) => this.convert(node.items, base, item2));
    }
    const item = node.items;
    return [isSchemaObject(item) ? this.reenter(item, base, value, false) : value];
  }
  convertObject(node, base, value) {
    if (!isPlainObject(value))
      return value;
    const properties = isSchemaObject(node.properties) ? node.properties : {};
    const patterns = isSchemaObject(node.patternProperties) ? Object.entries(node.patternProperties).map(([pattern, schema]) => [sharedRegex(pattern), schema]) : [];
    const additional = isSchemaObject(node.additionalProperties) ? node.additionalProperties : void 0;
    let out;
    for (const key of Object.keys(value)) {
      if (value[key] === void 0)
        continue;
      let next = value[key];
      let matched = Object.hasOwn(properties, key);
      if (matched)
        next = this.convert(properties[key], base, next);
      for (const [pattern, schema] of patterns) {
        if (!pattern.test(key))
          continue;
        matched = true;
        next = this.convert(schema, base, next);
      }
      if (!matched && additional !== void 0)
        next = this.convert(additional, base, next);
      if (next !== value[key]) {
        out ??= { ...value };
        out[key] = next;
      }
    }
    return out ?? value;
  }
  // ---------------------------------------------------------------------------------------------------------------
  // Pass 3: primitive coercion by type
  // ---------------------------------------------------------------------------------------------------------------
  coerceTypes(value, schema, base) {
    if (!isSchemaObject(schema))
      return value;
    const b = this.baseOf(schema, base);
    let next = value;
    if (Array.isArray(schema.allOf))
      for (const member of schema.allOf)
        next = this.coerceTypes(next, member, b);
    if (Array.isArray(schema.anyOf))
      next = this.coerceUnion(next, schema.anyOf, b);
    if (Array.isArray(schema.oneOf))
      next = this.coerceUnion(next, schema.oneOf, b);
    const types = typesOf(schema);
    const matchesUnionMember = types.length > 1 && types.some((type) => matchesType(next, type));
    if (types.length > 0 && !matchesUnionMember) {
      for (const type of types) {
        const candidate = coercePrimitive(next, type);
        if (candidate !== next) {
          next = candidate;
          break;
        }
      }
    }
    if (types.includes("object") && isPlainObject(next))
      next = this.coerceProperties(next, schema, b);
    if (types.includes("array") && Array.isArray(next))
      next = this.coerceItems(next, schema, b);
    return next;
  }
  coerceUnion(value, branches, base) {
    for (const branch of branches)
      if (this.passes(branch, base, value) === true)
        return value;
    for (const branch of branches) {
      const coerced = this.coerceTypes(value, branch, base);
      if (this.passes(branch, base, coerced) === true)
        return coerced;
    }
    return value;
  }
  coerceProperties(value, schema, base) {
    const properties = isSchemaObject(schema.properties) ? schema.properties : {};
    const patterns = isSchemaObject(schema.patternProperties) ? Object.entries(schema.patternProperties).map(([pattern, item]) => [sharedRegex(pattern), item]) : [];
    const additional = isSchemaObject(schema.additionalProperties) ? schema.additionalProperties : void 0;
    let out;
    const set = (key, next) => {
      if (next === (out ?? value)[key])
        return;
      out ??= { ...value };
      out[key] = next;
    };
    for (const [key, property] of Object.entries(properties)) {
      if (key in value)
        set(key, this.coerceTypes(value[key], property, base));
    }
    for (const key of Object.keys(value)) {
      let matched = Object.hasOwn(properties, key);
      for (const [pattern, item] of patterns) {
        if (!pattern.test(key))
          continue;
        matched = true;
        set(key, this.coerceTypes((out ?? value)[key], item, base));
      }
      if (!matched && additional !== void 0)
        set(key, this.coerceTypes(value[key], additional, base));
    }
    return out ?? value;
  }
  coerceItems(value, schema, base) {
    return mapItems(value, (item, i) => {
      const itemSchema = itemSchemaAt(schema, i);
      return isSchemaObject(itemSchema) ? this.coerceTypes(item, itemSchema, base) : item;
    });
  }
};
function itemSchemaAt(schema, index) {
  if (Array.isArray(schema.items))
    return schema.items[index];
  if (Array.isArray(schema.prefixItems) && index < schema.prefixItems.length)
    return schema.prefixItems[index];
  return schema.items;
}
function mapItems(items, map2) {
  let out;
  for (let i = 0; i < items.length; i++) {
    const next = map2(items[i], i);
    if (next === items[i])
      continue;
    out ??= items.slice();
    out[i] = next;
  }
  return out ?? items;
}
function orValue(result, value) {
  return result === void 0 ? value : result.value;
}
function convertLiteral(literal, value) {
  if (literal === value)
    return value;
  const result = typeof literal === "string" ? tryString(value) : typeof literal === "number" ? tryNumber(value) : typeof literal === "boolean" ? tryBoolean(value) : typeof literal === "bigint" ? tryBigInt(value) : void 0;
  return result !== void 0 && result.value === literal ? result.value : value;
}
function tryString(value) {
  if (typeof value === "bigint" || typeof value === "boolean" || isFiniteNumber(value))
    return { value: String(value) };
  if (value === null)
    return { value: "null" };
  if (typeof value === "string")
    return { value };
  if (value === void 0)
    return { value: "" };
  return void 0;
}
var MAX_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
var MIN_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
function tryNumber(value) {
  if (typeof value === "bigint")
    return value <= MAX_BIGINT && value >= MIN_BIGINT ? { value: Number(value) } : void 0;
  if (typeof value === "boolean")
    return { value: value ? 1 : 0 };
  if (isFiniteNumber(value))
    return { value };
  if (value === null || value === void 0)
    return { value: 0 };
  if (typeof value !== "string")
    return void 0;
  const coerced = +value;
  if (Number.isFinite(coerced))
    return { value: coerced };
  const lowercase = value.toLowerCase();
  if (lowercase === "false")
    return { value: 0 };
  if (lowercase === "true")
    return { value: 1 };
  const big = bigIntOfString(value);
  return big !== void 0 && big <= MAX_BIGINT && big >= MIN_BIGINT ? { value: Number(big) } : void 0;
}
function bigIntOfString(value) {
  if (/^-?(0|[1-9]\d*)n$/.test(value))
    return BigInt(value.slice(0, -1));
  if (/^-?(0|[1-9]\d*)\.\d+$/.test(value))
    return BigInt(value.split(".")[0]);
  if (/^-?(0|[1-9]\d*)$/.test(value))
    return BigInt(value);
  return void 0;
}
function tryBigInt(value) {
  if (typeof value === "bigint")
    return { value };
  if (typeof value === "boolean")
    return { value: value ? 1n : 0n };
  if (isFiniteNumber(value))
    return { value: BigInt(Math.trunc(value)) };
  if (value === null || value === void 0)
    return { value: 0n };
  if (typeof value !== "string")
    return void 0;
  const big = bigIntOfString(value);
  if (big !== void 0)
    return { value: big };
  const lowercase = value.toLowerCase();
  return lowercase === "false" ? { value: 0n } : lowercase === "true" ? { value: 1n } : void 0;
}
function tryUndefined(value) {
  if (value === void 0 || value === null || value === 0n || value === false || value === 0)
    return { value: void 0 };
  if (typeof value !== "string")
    return void 0;
  const lowercase = value.toLowerCase();
  return lowercase === "undefined" || lowercase === "null" || value === "" || value === "0" ? { value: void 0 } : void 0;
}
function tryBoolean(value) {
  if (typeof value === "bigint")
    return value === 0n ? { value: false } : value === 1n ? { value: true } : void 0;
  if (typeof value === "boolean")
    return { value };
  if (isFiniteNumber(value))
    return value === 0 ? { value: false } : value === 1 ? { value: true } : void 0;
  if (value === null || value === void 0)
    return { value: false };
  if (typeof value !== "string")
    return void 0;
  const lowercase = value.toLowerCase();
  if (lowercase === "false" || value === "0")
    return { value: false };
  if (lowercase === "true" || value === "1")
    return { value: true };
  return void 0;
}
function tryNull(value) {
  if (typeof value === "bigint")
    return value === 0n ? { value: null } : void 0;
  if (typeof value === "boolean")
    return value === false ? { value: null } : void 0;
  if (isFiniteNumber(value))
    return value === 0 ? { value: null } : void 0;
  if (value === null || value === void 0)
    return { value: null };
  if (typeof value !== "string")
    return void 0;
  const lowercase = value.toLowerCase();
  return lowercase === "undefined" || lowercase === "null" || value === "" || value === "0" ? { value: null } : void 0;
}
function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}
function typesOf(schema) {
  if (typeof schema.type === "string")
    return [schema.type];
  if (Array.isArray(schema.type))
    return schema.type.filter((type) => typeof type === "string");
  return [];
}
function matchesType(value, type) {
  switch (type) {
    case "number":
      return Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "null":
      return value === null;
    case "bigint":
      return typeof value === "bigint";
    case "undefined":
      return value === void 0;
    case "array":
      return Array.isArray(value);
    case "object":
      return isPlainObject(value);
    default:
      return false;
  }
}
function coercePrimitive(value, type) {
  switch (type) {
    case "number":
    case "integer": {
      if (value === null)
        return 0;
      if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (type === "number" ? Number.isFinite(parsed) : Number.isInteger(parsed))
          return parsed;
      }
      if (typeof value === "boolean")
        return value ? 1 : 0;
      return value;
    }
    case "boolean":
      if (value === null)
        return false;
      if (value === "true" || value === 1)
        return true;
      if (value === "false" || value === 0)
        return false;
      return value;
    case "string":
      if (value === null)
        return "";
      if (typeof value === "number" || typeof value === "boolean")
        return String(value);
      return value;
    case "null":
      return value === "" || value === 0 || value === false ? null : value;
    default:
      return value;
  }
}
function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/annotations.js
function newAnnotations() {
  return { props: null, allProps: false, items: 0, allItems: false, indexes: null };
}
function merge(a, b) {
  if (b.props !== null)
    for (const k of b.props)
      addProp(a, k);
  a.allProps ||= b.allProps;
  if (b.items > a.items)
    a.items = b.items;
  a.allItems ||= b.allItems;
  if (b.indexes !== null)
    for (const i of b.indexes)
      addIndex(a, i);
}
function addProp(a, key) {
  if (a.props === null)
    a.props = /* @__PURE__ */ new Set();
  a.props.add(key);
}
function addIndex(a, index) {
  if (a.indexes === null)
    a.indexes = /* @__PURE__ */ new Set();
  a.indexes.add(index);
}
var ANNOTATING_TRUE = () => true;
var ANNOTATING_FALSE = () => false;
function indirectAnnotating(slot) {
  return (v, a) => slot.check(v, a);
}
function ignoreAnnotations(check) {
  return (v) => check(v);
}
function withFreshAnnotations(check) {
  return (v) => check(v, newAnnotations());
}
function scopedAnnotating(scope, uri, check) {
  return (v, a) => {
    scope.push(uri);
    const ok = check(v, a);
    scope.pop();
    return ok;
  };
}
function isolateAnnotations(check) {
  return (v, a) => {
    const b = newAnnotations();
    if (!check(v, b))
      return false;
    merge(a, b);
    return true;
  };
}
function annotateAll(plain, parts) {
  return (v, a) => {
    if (!plain(v))
      return false;
    for (let i = 0; i < parts.length; i++)
      if (!parts[i](v, a))
        return false;
    return true;
  };
}
function annotateObject(props, patterns, additional) {
  const declared = new Set(props.map(([k]) => k));
  return (v, a) => {
    if (!isObject(v))
      return true;
    const seen = [];
    for (const [k, check] of props) {
      if (!Object.hasOwn(v, k))
        continue;
      if (!check(v[k]))
        return false;
      seen.push(k);
    }
    for (const k of Object.keys(v)) {
      let matched = declared.has(k);
      for (const [re, check] of patterns) {
        if (re.test(k)) {
          if (!check(v[k]))
            return false;
          matched = true;
          seen.push(k);
        }
      }
      if (!matched && additional !== void 0) {
        if (!additional(v[k]))
          return false;
        seen.push(k);
      }
    }
    for (const k of seen)
      addProp(a, k);
    return true;
  };
}
function annotateArray(prefix, rest, contains, minContains, maxContains) {
  return (v, a) => {
    if (!Array.isArray(v))
      return true;
    const m = Math.min(v.length, prefix.length);
    for (let i = 0; i < m; i++)
      if (!prefix[i](v[i]))
        return false;
    if (rest !== void 0) {
      for (let i = prefix.length; i < v.length; i++)
        if (!rest(v[i]))
          return false;
      a.allItems = true;
    }
    if (m > a.items)
      a.items = m;
    if (contains !== void 0) {
      let n = 0;
      for (let i = 0; i < v.length; i++) {
        if (contains(v[i])) {
          n++;
          addIndex(a, i);
        }
      }
      if (n < minContains || n > maxContains)
        return false;
    }
    return true;
  };
}
function annotateAny(branches, exactlyOne) {
  return (v, a) => {
    let n = 0;
    for (const branch of branches) {
      const b = newAnnotations();
      if (branch(v, b)) {
        n++;
        merge(a, b);
      }
    }
    return exactlyOne ? n === 1 : n > 0;
  };
}
function annotateIf(cond, then, otherwise) {
  return (v, a) => {
    const b = newAnnotations();
    if (cond(v, b)) {
      merge(a, b);
      return then === void 0 || then(v, a);
    }
    return otherwise === void 0 || otherwise(v, a);
  };
}
function annotateDependent(key, check) {
  return (v, a) => !isObject(v) || !Object.hasOwn(v, key) || check(v, a);
}
function unevaluatedProperties(check) {
  return (v, a) => {
    if (!isObject(v) || a.allProps)
      return true;
    for (const k of Object.keys(v))
      if (!(a.props?.has(k) ?? false) && !check(v[k]))
        return false;
    a.allProps = true;
    return true;
  };
}
function unevaluatedItems(check) {
  return (v, a) => {
    if (!Array.isArray(v) || a.allItems)
      return true;
    for (let i = a.items; i < v.length; i++)
      if (!(a.indexes?.has(i) ?? false) && !check(v[i]))
        return false;
    a.allItems = true;
    return true;
  };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/compiler.js
var RESTART = /* @__PURE__ */ Symbol("restart");
var Compiler = class {
  r;
  draft;
  formats;
  /** Whether checks track the dynamic scope (the schema has a bookended `$dynamicRef`). */
  dynamic;
  schema;
  scope;
  cache = /* @__PURE__ */ new Map();
  annotatingCache = /* @__PURE__ */ new Map();
  constructor(schema, options, dynamic) {
    this.schema = schema;
    this.r = new Resolver(schema, options);
    this.draft = this.r.draft;
    this.formats = options.formats;
    this.dynamic = dynamic;
    this.scope = [];
  }
  /** The check of the root schema. */
  root() {
    return this.check(this.schema, this.r.rootBase);
  }
  /** The check of a schema (cached by schema object; a recursive reference goes through an indirection). */
  check(node, base) {
    if (node === true)
      return ALWAYS;
    if (node === false)
      return NEVER;
    if (!isSchemaObject(node))
      throw new Error(`A schema must be an object or a boolean, got ${JSON.stringify(node)}`);
    const cached = this.cache.get(node);
    if (cached !== void 0)
      return cached;
    const bare = this.bareType(node);
    if (bare !== void 0)
      return bare;
    const slot = { check: void 0 };
    this.cache.set(node, indirect(slot));
    const check = this.build(node, this.r.baseFor(node, base));
    slot.check = check;
    this.cache.set(node, check);
    return check;
  }
  build(node, base) {
    if (this.draft === "7" && typeof node.$ref === "string")
      return this.ref(node.$ref, base);
    if (this.draft !== "7" && (node.unevaluatedProperties !== void 0 || node.unevaluatedItems !== void 0)) {
      return withFreshAnnotations(this.annotating(node, base));
    }
    const check = this.plain(node, base);
    return this.dynamic && this.r.isResource(node, base) ? scopedCheck(this.scope, base, check) : check;
  }
  /**
   * The module-level check of a schema that is only a `type` (with annotations), `ALWAYS` for one with no assertion
   * at all; undefined for every other schema. These are the most common subschemas and cost nothing to share.
   */
  bareType(node) {
    let type;
    for (const k in node) {
      if (k === "type")
        type = node.type;
      else if (!NEUTRAL_KEYWORDS.has(k))
        return void 0;
    }
    if (type === void 0)
      return ALWAYS;
    return typeof type === "string" ? TYPE_CHECKS.get(type) : void 0;
  }
  /** Every keyword of `node`, not tracking annotations. */
  plain(node, base) {
    const parts = [];
    const types = node.type === void 0 ? void 0 : Array.isArray(node.type) ? node.type : [node.type];
    const single = types?.length === 1 ? types[0] : void 0;
    let typeInGroup = false;
    if (single === "bytes") {
      parts.push(bytesCheck(number(node.minLength) ?? 0, number(node.maxLength) ?? Number.POSITIVE_INFINITY));
      typeInGroup = true;
    } else {
      const string = this.stringGroup(node, single === "string");
      if (string !== void 0)
        parts.push(string);
      const numeric = single === "number" || single === "integer" || single === "bigint";
      const mode = single === "number" ? 1 : single === "integer" ? 2 : single === "bigint" ? 3 : 0;
      const number2 = this.numberGroup(node, mode);
      if (number2 !== void 0)
        parts.push(number2);
      const object2 = this.objectGroup(node, base, single === "object");
      if (object2 !== void 0)
        parts.push(object2);
      const array = this.arrayGroup(node, base, single === "array");
      if (array !== void 0)
        parts.push(array);
      typeInGroup = single === "string" && string !== void 0 || numeric && number2 !== void 0 || single === "object" && object2 !== void 0 || single === "array" && array !== void 0;
    }
    if (types !== void 0 && !typeInGroup)
      parts.unshift(typeCheck(types));
    this.inPlace(node, base, parts);
    return and(parts);
  }
  // The keywords that apply to the value itself, whatever its type.
  inPlace(node, base, parts) {
    if (Array.isArray(node.enum))
      parts.push(enumCheck(node.enum));
    if (Object.hasOwn(node, "const"))
      parts.push(constCheck(node.const));
    if (Array.isArray(node.allOf))
      parts.push(and(node.allOf.map((s) => this.check(s, base))));
    if (Array.isArray(node.anyOf))
      parts.push(this.union(node.anyOf, base, false));
    if (Array.isArray(node.oneOf))
      parts.push(this.union(node.oneOf, base, true));
    if (node.not !== void 0)
      parts.push(notCheck(this.check(node.not, base)));
    if (node.if !== void 0 && (node.then !== void 0 || node.else !== void 0)) {
      const then = node.then === void 0 ? ALWAYS : this.check(node.then, base);
      const otherwise = node.else === void 0 ? ALWAYS : this.check(node.else, base);
      parts.push(ifCheck(this.check(node.if, base), then, otherwise));
    }
    if (typeof node.$ref === "string")
      parts.push(this.ref(node.$ref, base));
    if (this.draft !== "7" && typeof node.$dynamicRef === "string") {
      parts.push(this.dynamicRef(node.$dynamicRef, base));
    }
  }
  union(branches, base, exactlyOne) {
    const checks = () => branches.map((s) => this.check(s, base));
    return constUnion(branches, exactlyOne) ?? this.tagged(branches, base) ?? (exactlyOne ? oneCheck(checks()) : anyOf(checks()));
  }
  ref(ref, base) {
    const target = this.r.resolve(ref, base);
    const check = this.check(target.node, target.base);
    return this.dynamic && target.base !== base ? scopedCheck(this.scope, target.base, check) : check;
  }
  dynamicRef(ref, base) {
    const resolved = this.bookended(ref, base);
    if (resolved === void 0)
      return this.ref(ref, base);
    const { initial, name } = resolved;
    const fallback = this.check(initial.node, initial.base);
    const lookup = this.dynamicLookup(name, (node, b) => this.check(node, b));
    const scope = this.scope;
    return (v) => {
      for (let i = 0; i < scope.length; i++) {
        const check = lookup(scope[i]);
        if (check !== null)
          return check(v);
      }
      return fallback(v);
    };
  }
  /** The initial target and anchor name of a `$dynamicRef` that resolves dynamically, or undefined for a plain ref. */
  bookended(ref, base) {
    const initial = this.r.resolve(ref, base);
    const uri = resolveUri(ref, base);
    const name = uri.slice(documentOf(uri).length + 1);
    const anchored = isSchemaObject(initial.node) && initial.node.$dynamicAnchor === name;
    if (name === "" || name.startsWith("/") || !anchored)
      return void 0;
    if (!this.dynamic)
      throw RESTART;
    return { initial, name };
  }
  // Resolved at run time against the dynamic scope, so a schema with a bookended $dynamicRef keeps its compiler.
  dynamicLookup(name, compile2) {
    const found = /* @__PURE__ */ new Map();
    return (uri) => {
      const key = `${uri}#${name}`;
      let check = found.get(key);
      if (check === void 0) {
        const target = this.r.dynamicAnchors.get(key);
        check = target === void 0 ? null : compile2(target, this.r.baseOf.get(target) ?? uri);
        found.set(key, check);
      }
      return check;
    };
  }
  /** anyOf/oneOf whose branches are all objects with a distinct required const on one key: the tag picks the branch. */
  tagged(branches, base) {
    if (branches.length < 2)
      return void 0;
    const resolved = [];
    for (const branch of branches) {
      if (!isSchemaObject(branch))
        return void 0;
      const ref = typeof branch.$ref === "string" && Object.keys(branch).length === 1 ? branch.$ref : void 0;
      const node = ref === void 0 ? branch : this.r.resolve(ref, this.r.baseFor(branch, base)).node;
      if (!isSchemaObject(node))
        return void 0;
      resolved.push(node);
    }
    const first = resolved[0].properties;
    if (!isSchemaObject(first))
      return void 0;
    for (const key of Object.keys(first)) {
      const tags = resolved.map((s) => tagOf(s, key));
      if (tags.some((t) => t === void 0) || new Set(tags).size !== tags.length)
        continue;
      return taggedCheck(key, tags, branches.map((s) => this.check(s, base)));
    }
    return void 0;
  }
  stringGroup(node, strict) {
    const min = number(node.minLength) ?? 0;
    const max = number(node.maxLength) ?? Number.POSITIVE_INFINITY;
    const re = typeof node.pattern === "string" ? sharedRegex(node.pattern) : void 0;
    const format = this.formats !== void 0 && typeof node.format === "string" && Object.hasOwn(this.formats, node.format) ? this.formats[node.format] : void 0;
    if (min === 0 && max === Number.POSITIVE_INFINITY && re === void 0 && format === void 0)
      return void 0;
    return stringCheck(strict, min, max, re, format);
  }
  numberGroup(node, mode) {
    const min = bound(node.minimum);
    const max = bound(node.maximum);
    const xmin = bound(node.exclusiveMinimum);
    const xmax = bound(node.exclusiveMaximum);
    const multipleOf = bound(node.multipleOf);
    if ([min, max, xmin, xmax, multipleOf].every((x) => x === void 0))
      return void 0;
    const inf = Number.POSITIVE_INFINITY;
    return numberCheck(mode, min ?? -inf, max ?? inf, xmin ?? -inf, xmax ?? inf, multipleOf);
  }
  objectGroup(node, base, strict) {
    const onlyCore = OBJECT_EXTRAS.every((k) => node[k] === void 0);
    const core = this.objectCore(node, base, onlyCore ? strict ? GUARD_STRICT : GUARD_LOOSE : GUARD_NONE);
    if (core !== void 0 && onlyCore)
      return core;
    const parts = core === void 0 ? [] : [core];
    if (node.propertyNames !== void 0)
      parts.push(propertyNamesCheck(this.check(node.propertyNames, base)));
    const minProperties = number(node.minProperties);
    const maxProperties = number(node.maxProperties);
    if (minProperties !== void 0 || maxProperties !== void 0) {
      parts.push(propertyCountCheck(minProperties ?? 0, maxProperties ?? Number.POSITIVE_INFINITY));
    }
    const dependentRequired = [];
    const dependentSchemas = [];
    if (this.draft !== "7") {
      for (const [k, list] of entries(node.dependentRequired))
        if (Array.isArray(list))
          dependentRequired.push([k, list]);
      for (const [k, s] of entries(node.dependentSchemas))
        dependentSchemas.push([k, this.check(s, base)]);
    }
    for (const [k, d] of entries(node.dependencies)) {
      if (Array.isArray(d))
        dependentRequired.push([k, d]);
      else
        dependentSchemas.push([k, this.check(d, base)]);
    }
    if (dependentRequired.length > 0)
      parts.push(dependentRequiredCheck(dependentRequired));
    if (dependentSchemas.length > 0)
      parts.push(dependentSchemasCheck(dependentSchemas));
    if (parts.length === 0)
      return strict ? IS_OBJECT : void 0;
    return guardObject(and(parts), strict);
  }
  objectCore(node, base, guard) {
    const properties = isSchemaObject(node.properties) ? node.properties : {};
    const required = Array.isArray(node.required) ? node.required.filter((k) => typeof k === "string") : [];
    const patterns = isSchemaObject(node.patternProperties) ? node.patternProperties : {};
    const additional = node.additionalProperties;
    const keys = Object.keys(properties);
    const patternKeys = Object.keys(patterns);
    if (keys.length + required.length + patternKeys.length === 0 && (additional === void 0 || additional === true)) {
      return void 0;
    }
    const entries2 = [];
    for (const k of keys) {
      const check = this.check(properties[k], base);
      const leaf2 = leafOf(check);
      const flags = (leaf2?.[0] ?? 0) | (required.includes(k) ? REQUIRED : 0) | (k in Object.prototype ? INHERITED : 0);
      entries2.push(k, leaf2 === void 0 ? check : leaf2[1], flags);
    }
    const extraRequired = required.filter((k) => !Object.hasOwn(properties, k));
    const pats = patternKeys.map((p) => [sharedRegex(p), this.check(patterns[p], base)]);
    const extra = additional === void 0 || additional === true ? void 0 : this.check(additional, base);
    if (pats.length === 0 && extraRequired.length === 0 && (extra === void 0 || additional === false)) {
      const requiredCount = keys.filter((k) => required.includes(k)).length;
      return declaredObject(entries2, requiredCount, additional === false, guard);
    }
    return openObject(entries2, keys, extraRequired, pats, extra, guard);
  }
  arrayGroup(node, base, strict) {
    let prefix = [];
    let rest;
    if (Array.isArray(node.items)) {
      prefix = node.items;
      rest = node.additionalItems;
    } else {
      if (this.draft !== "7" && Array.isArray(node.prefixItems))
        prefix = node.prefixItems;
      rest = node.items;
    }
    const prefixChecks = prefix.map((s) => this.check(s, base));
    const restCheck = rest === void 0 || rest === true ? void 0 : this.check(rest, base);
    const minItems = number(node.minItems);
    const maxItems = number(node.maxItems);
    if (node.contains === void 0 && node.uniqueItems !== true && (prefixChecks.length > 0 || restCheck !== void 0)) {
      const guard = strict ? GUARD_STRICT : GUARD_LOOSE;
      return listCheck(guard, minItems ?? 0, maxItems ?? Number.POSITIVE_INFINITY, prefixChecks, restCheck);
    }
    const parts = [];
    if (prefixChecks.length > 0 || restCheck !== void 0)
      parts.push(itemsCheck(prefixChecks, restCheck));
    if (minItems !== void 0 || maxItems !== void 0) {
      parts.push(lengthCheck(minItems ?? 0, maxItems ?? Number.POSITIVE_INFINITY));
    }
    if (node.contains !== void 0) {
      const min = this.draft === "7" ? 1 : number(node.minContains) ?? 1;
      const max = this.draft === "7" ? Number.POSITIVE_INFINITY : number(node.maxContains) ?? Number.POSITIVE_INFINITY;
      parts.push(containsCheck(this.check(node.contains, base), min, max));
    }
    if (node.uniqueItems === true)
      parts.push(uniqueCheck);
    if (parts.length === 0)
      return strict ? IS_ARRAY : void 0;
    return guardArray(and(parts), strict);
  }
  /** The annotating check of a schema evaluated in place (only below `unevaluatedProperties`/`unevaluatedItems`). */
  annotating(node, base) {
    if (node === true)
      return ANNOTATING_TRUE;
    if (node === false)
      return ANNOTATING_FALSE;
    if (!isSchemaObject(node))
      throw new Error(`A schema must be an object or a boolean, got ${JSON.stringify(node)}`);
    const cached = this.annotatingCache.get(node);
    if (cached !== void 0)
      return cached;
    const slot = { check: void 0 };
    this.annotatingCache.set(node, indirectAnnotating(slot));
    const check = this.buildAnnotating(node, this.r.baseFor(node, base));
    slot.check = check;
    this.annotatingCache.set(node, check);
    return check;
  }
  buildAnnotating(node, base) {
    const rest = {};
    let annotates = false;
    for (const k of Object.keys(node)) {
      if (ANNOTATING.has(k))
        annotates = true;
      else
        rest[k] = node[k];
    }
    const plain = this.plain(rest, base);
    const parts = [];
    if (annotates)
      this.annotatingParts(node, base, parts);
    const all = parts.length === 0 ? ignoreAnnotations(plain) : annotateAll(plain, parts);
    const own = node.unevaluatedProperties !== void 0 || node.unevaluatedItems !== void 0 ? isolateAnnotations(all) : all;
    return this.dynamic && this.r.isResource(node, base) ? scopedAnnotating(this.scope, base, own) : own;
  }
  annotatingParts(node, base, parts) {
    if (node.properties !== void 0 || node.patternProperties !== void 0 || node.additionalProperties !== void 0) {
      const props = entries(node.properties).map(([k, s]) => [k, this.check(s, base)]);
      const pats = entries(node.patternProperties).map(([p, s]) => [sharedRegex(p), this.check(s, base)]);
      const extra = node.additionalProperties === void 0 ? void 0 : this.check(node.additionalProperties, base);
      parts.push(annotateObject(props, pats, extra));
    }
    if (node.prefixItems !== void 0 || node.items !== void 0 || node.contains !== void 0) {
      const prefix = Array.isArray(node.prefixItems) ? node.prefixItems : Array.isArray(node.items) ? node.items : [];
      const rest = Array.isArray(node.items) ? node.additionalItems : node.items;
      parts.push(annotateArray(prefix.map((s) => this.check(s, base)), rest === void 0 ? void 0 : this.check(rest, base), node.contains === void 0 ? void 0 : this.check(node.contains, base), number(node.minContains) ?? 1, number(node.maxContains) ?? Number.POSITIVE_INFINITY));
    }
    if (Array.isArray(node.allOf))
      for (const s of node.allOf)
        parts.push(this.annotating(s, base));
    if (Array.isArray(node.anyOf))
      parts.push(annotateAny(node.anyOf.map((s) => this.annotating(s, base)), false));
    if (Array.isArray(node.oneOf))
      parts.push(annotateAny(node.oneOf.map((s) => this.annotating(s, base)), true));
    if (node.if !== void 0) {
      const then = node.then === void 0 ? void 0 : this.annotating(node.then, base);
      const otherwise = node.else === void 0 ? void 0 : this.annotating(node.else, base);
      parts.push(annotateIf(this.annotating(node.if, base), then, otherwise));
    }
    if (typeof node.$ref === "string")
      parts.push(this.annotatingRef(node.$ref, base));
    if (typeof node.$dynamicRef === "string")
      parts.push(this.annotatingDynamicRef(node.$dynamicRef, base));
    for (const [k, s] of entries(node.dependentSchemas))
      parts.push(annotateDependent(k, this.annotating(s, base)));
    if (node.unevaluatedProperties !== void 0) {
      parts.push(unevaluatedProperties(this.check(node.unevaluatedProperties, base)));
    }
    if (node.unevaluatedItems !== void 0)
      parts.push(unevaluatedItems(this.check(node.unevaluatedItems, base)));
  }
  annotatingRef(ref, base) {
    const target = this.r.resolve(ref, base);
    const check = this.annotating(target.node, target.base);
    return this.dynamic && target.base !== base ? scopedAnnotating(this.scope, target.base, check) : check;
  }
  annotatingDynamicRef(ref, base) {
    const resolved = this.bookended(ref, base);
    if (resolved === void 0)
      return this.annotatingRef(ref, base);
    const { initial, name } = resolved;
    const fallback = this.annotating(initial.node, initial.base);
    const lookup = this.dynamicLookup(name, (node, b) => this.annotating(node, b));
    const scope = this.scope;
    return (v, a) => {
      for (let i = 0; i < scope.length; i++) {
        const check = lookup(scope[i]);
        if (check !== null)
          return check(v, a);
      }
      return fallback(v, a);
    };
  }
};
var NEUTRAL_KEYWORDS = /* @__PURE__ */ new Set([
  "$schema",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
  "readOnly",
  "writeOnly",
  "$defs",
  "definitions",
  "contentEncoding",
  "contentMediaType",
  "minContains",
  "maxContains",
  "$vocabulary"
]);
var OBJECT_EXTRAS = [
  "propertyNames",
  "minProperties",
  "maxProperties",
  "dependentRequired",
  "dependentSchemas",
  "dependencies"
];
var ANNOTATING = /* @__PURE__ */ new Set([
  "properties",
  "patternProperties",
  "additionalProperties",
  "prefixItems",
  "items",
  "additionalItems",
  "contains",
  "minContains",
  "maxContains",
  "allOf",
  "anyOf",
  "oneOf",
  "if",
  "then",
  "else",
  "$ref",
  "$dynamicRef",
  "dependentSchemas",
  "unevaluatedProperties",
  "unevaluatedItems"
]);
function constUnion(branches, exactlyOne) {
  const values = [];
  for (const branch of branches) {
    if (!isSchemaObject(branch) || !Object.hasOwn(branch, "const"))
      return void 0;
    for (const k of Object.keys(branch))
      if (k !== "const" && !NEUTRAL_KEYWORDS.has(k))
        return void 0;
    if (typeof branch.const === "object" && branch.const !== null)
      return void 0;
    if (exactlyOne && values.includes(branch.const))
      return void 0;
    values.push(branch.const);
  }
  return enumCheck(values);
}
function anyOf(checks) {
  const types = [];
  const rest = [];
  for (const check of checks) {
    const type = BARE_TYPES.get(check);
    if (type === void 0)
      rest.push(check);
    else
      types.push(type);
  }
  return types.length === 0 ? anyCheck(rest) : maskedAnyCheck(typeMask(types), rest);
}
var BARE_TYPES = new Map([...TYPE_CHECKS].map(([type, check]) => [check, type]));
function tagOf(branch, key) {
  const properties = branch.properties;
  if (branch.type !== "object" || !Array.isArray(branch.required) || !branch.required.includes(key))
    return void 0;
  const tag = isSchemaObject(properties) ? properties[key] : void 0;
  if (!isSchemaObject(tag) || !Object.hasOwn(tag, "const"))
    return void 0;
  return typeof tag.const === "object" && tag.const !== null ? void 0 : tag.const;
}
function bound(value) {
  return typeof value === "number" || typeof value === "bigint" ? value : void 0;
}
function number(value) {
  return typeof value === "number" ? value : void 0;
}
function entries(value) {
  return isSchemaObject(value) ? Object.entries(value) : [];
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/explain.js
var Explainer = class {
  c;
  schema;
  /**
   * The errors of `$ref` targets for object values, within one errors() call: a recursive union explains each branch
   * to pick the one to blame, and every branch would explain the same children again, exponentially in the depth.
   */
  memo = void 0;
  constructor(compiler2, schema) {
    this.c = compiler2;
    this.schema = schema;
    compiler2.root();
  }
  /** The errors of `value`, at least one (`value` failed the check). */
  errors(value) {
    const out = [];
    try {
      this.walk(this.schema, this.c.r.rootBase, value, "", out);
    } finally {
      this.memo = void 0;
    }
    if (out.length === 0)
      out.push({ path: "", keyword: "schema", message: "invalid" });
    return out;
  }
  ok(node, base, v) {
    return this.c.check(node, base)(v);
  }
  // For $dynamicRef schemas this check runs outside the original dynamic scope, so their errors are approximate.
  walk(node, base, v, path, out) {
    if (node === true)
      return;
    if (node === false) {
      out.push({ path, keyword: "false", message: "no value is allowed here" });
      return;
    }
    if (!isSchemaObject(node))
      return;
    const b = this.c.r.baseFor(node, base);
    if (this.ok(node, b, v))
      return;
    const start = out.length;
    const push = (keyword, message, at = path) => {
      out.push({ path: at, keyword, message });
    };
    if (this.c.draft === "7" && typeof node.$ref === "string") {
      this.walkRef(node.$ref, b, v, path, out);
      return;
    }
    if (node.type !== void 0) {
      const types = Array.isArray(node.type) ? node.type : [node.type];
      const checks = types.map((t) => (typeof t === "string" ? TYPE_CHECKS.get(t) : void 0) ?? NEVER);
      if (!checks.some((check) => check(v))) {
        push("type", `expected ${types.join(" or ")}, got ${typeName(v)}`);
        return;
      }
    }
    if (Array.isArray(node.enum) && !enumCheck(node.enum)(v))
      push("enum", `expected one of ${listValues(node.enum)}`);
    if (Object.hasOwn(node, "const") && !constCheck(node.const)(v))
      push("const", `expected ${JSON.stringify(node.const)}`);
    if (typeof v === "string" && node.type !== "bytes")
      this.walkString(node, v, push);
    if (v instanceof Uint8Array && node.type === "bytes")
      this.walkBytes(node, v, push);
    if (typeof v === "number" || typeof v === "bigint")
      this.walkNumber(node, v, push);
    if (isObject(v))
      this.walkObject(node, b, v, path, out, push);
    if (Array.isArray(v))
      this.walkArray(node, b, v, path, out, push);
    if (Array.isArray(node.allOf))
      for (const s of node.allOf)
        this.walk(s, b, v, path, out);
    if (Array.isArray(node.anyOf))
      this.walkUnion(node.anyOf, b, v, path, out, false);
    if (Array.isArray(node.oneOf))
      this.walkUnion(node.oneOf, b, v, path, out, true);
    if (node.not !== void 0 && this.ok(node.not, b, v))
      push("not", "must not match the schema in not");
    if (node.if !== void 0) {
      const branch = this.ok(node.if, b, v) ? node.then : node.else;
      if (branch !== void 0)
        this.walk(branch, b, v, path, out);
    }
    if (typeof node.$ref === "string")
      this.walkRef(node.$ref, b, v, path, out);
    if (out.length === start && (node.unevaluatedProperties !== void 0 || node.unevaluatedItems !== void 0)) {
      this.walkUnevaluated(node, b, v, path, out);
    }
    if (out.length === start && typeof node.$dynamicRef === "string") {
      push("$dynamicRef", "does not match the dynamically referenced schema");
    }
  }
  walkRef(ref, base, v, path, out) {
    const target = this.c.r.resolve(ref, base);
    if (target.node === false && this.c.r.isUnresolved(ref, base)) {
      out.push({ path, keyword: "$ref", message: `unresolved reference ${ref}` });
      return;
    }
    if (!isSchemaObject(target.node) || typeof v !== "object" || v === null) {
      this.walk(target.node, target.base, v, path, out);
      return;
    }
    this.memo ??= /* @__PURE__ */ new Map();
    let values = this.memo.get(target.node);
    const known = values?.get(v);
    if (known !== void 0 && known.path === path) {
      out.push(...known.errors);
      return;
    }
    const errors = [];
    this.walk(target.node, target.base, v, path, errors);
    if (values === void 0) {
      values = /* @__PURE__ */ new Map();
      this.memo.set(target.node, values);
    }
    values.set(v, { path, errors });
    out.push(...errors);
  }
  walkString(node, v, push) {
    const n = codePoints(v);
    if (typeof node.minLength === "number" && n < node.minLength) {
      push("minLength", `expected at least ${node.minLength} characters`);
    }
    if (typeof node.maxLength === "number" && n > node.maxLength) {
      push("maxLength", `expected at most ${node.maxLength} characters`);
    }
    if (typeof node.pattern === "string" && !sharedRegex(node.pattern).test(v)) {
      push("pattern", `expected to match ${node.pattern}`);
    }
    const formats2 = this.c.formats;
    const format = formats2 !== void 0 && typeof node.format === "string" && Object.hasOwn(formats2, node.format) ? formats2[node.format] : void 0;
    if (format !== void 0 && !format(v))
      push("format", `expected format ${node.format}`);
  }
  walkBytes(node, v, push) {
    if (typeof node.minLength === "number" && v.length < node.minLength) {
      push("minLength", `expected at least ${node.minLength} bytes`);
    }
    if (typeof node.maxLength === "number" && v.length > node.maxLength) {
      push("maxLength", `expected at most ${node.maxLength} bytes`);
    }
  }
  // Numbers and bigints alike: bounds of either kind compare with values of either kind.
  walkNumber(node, v, push) {
    const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf } = node;
    if (isBound(minimum) && v < minimum)
      push("minimum", `expected >= ${minimum}`);
    if (isBound(maximum) && v > maximum)
      push("maximum", `expected <= ${maximum}`);
    if (isBound(exclusiveMinimum) && v <= exclusiveMinimum)
      push("exclusiveMinimum", `expected > ${exclusiveMinimum}`);
    if (isBound(exclusiveMaximum) && v >= exclusiveMaximum)
      push("exclusiveMaximum", `expected < ${exclusiveMaximum}`);
    if (isBound(multipleOf) && !isMultiple(v, multipleOf))
      push("multipleOf", `expected a multiple of ${multipleOf}`);
  }
  walkObject(node, b, v, path, out, push) {
    const properties = isSchemaObject(node.properties) ? node.properties : {};
    const required = Array.isArray(node.required) ? node.required : [];
    for (const k of required) {
      if (typeof k !== "string")
        continue;
      const accepted = v[k] === void 0 && Object.hasOwn(properties, k) && this.ok(properties[k], b, void 0);
      if (!Object.hasOwn(v, k) || v[k] === void 0 && !accepted)
        push("required", "missing", pointer(path, k));
    }
    for (const k of Object.keys(properties)) {
      if (Object.hasOwn(v, k) && v[k] !== void 0)
        this.walk(properties[k], b, v[k], pointer(path, k), out);
    }
    const patterns = isSchemaObject(node.patternProperties) ? Object.entries(node.patternProperties) : [];
    for (const k of Object.keys(v)) {
      let matched = Object.hasOwn(properties, k);
      for (const [p, s] of patterns) {
        if (sharedRegex(p).test(k)) {
          matched = true;
          this.walk(s, b, v[k], pointer(path, k), out);
        }
      }
      if (!matched && node.additionalProperties !== void 0) {
        if (node.additionalProperties === false)
          push("additionalProperties", "unknown field", pointer(path, k));
        else
          this.walk(node.additionalProperties, b, v[k], pointer(path, k), out);
      }
      if (node.propertyNames !== void 0 && !this.ok(node.propertyNames, b, k)) {
        push("propertyNames", "invalid property name", pointer(path, k));
      }
    }
    const count = Object.keys(v).length;
    if (typeof node.minProperties === "number" && count < node.minProperties) {
      push("minProperties", `expected at least ${node.minProperties} properties`);
    }
    if (typeof node.maxProperties === "number" && count > node.maxProperties) {
      push("maxProperties", `expected at most ${node.maxProperties} properties`);
    }
    const dependencies = {
      ...this.c.draft === "7" || !isSchemaObject(node.dependentRequired) ? {} : node.dependentRequired,
      ...isSchemaObject(node.dependencies) ? node.dependencies : {}
    };
    for (const [k, d] of Object.entries(dependencies)) {
      if (!Object.hasOwn(v, k))
        continue;
      if (!Array.isArray(d))
        this.walk(d, b, v, path, out);
      else
        for (const r of d)
          if (!Object.hasOwn(v, r))
            push("dependentRequired", `required when ${k} is present`, pointer(path, r));
    }
    if (this.c.draft !== "7" && isSchemaObject(node.dependentSchemas)) {
      for (const [k, s] of Object.entries(node.dependentSchemas))
        if (Object.hasOwn(v, k))
          this.walk(s, b, v, path, out);
    }
  }
  walkArray(node, b, v, path, out, push) {
    let prefix = [];
    let rest;
    if (Array.isArray(node.items)) {
      prefix = node.items;
      rest = node.additionalItems;
    } else {
      if (this.c.draft !== "7" && Array.isArray(node.prefixItems))
        prefix = node.prefixItems;
      rest = node.items;
    }
    for (let i = 0; i < v.length; i++) {
      const s = i < prefix.length ? prefix[i] : rest;
      if (s !== void 0)
        this.walk(s, b, v[i], `${path}/${i}`, out);
    }
    if (typeof node.minItems === "number" && v.length < node.minItems) {
      push("minItems", `expected at least ${node.minItems} items`);
    }
    if (typeof node.maxItems === "number" && v.length > node.maxItems) {
      push("maxItems", `expected at most ${node.maxItems} items`);
    }
    if (node.uniqueItems === true && !uniqueCheck(v))
      push("uniqueItems", "expected unique items");
    if (node.contains !== void 0) {
      const draft7 = this.c.draft === "7";
      const min = draft7 || typeof node.minContains !== "number" ? 1 : node.minContains;
      const max = draft7 || typeof node.maxContains !== "number" ? Number.POSITIVE_INFINITY : node.maxContains;
      if (!containsCheck(this.c.check(node.contains, b), min, max)(v)) {
        push("contains", containsMessage(min, max));
      }
    }
  }
  walkUnion(branches, b, v, path, out, exactlyOne) {
    const matches = branches.filter((s) => this.ok(s, b, v)).length;
    if (matches === 1 || !exactlyOne && matches > 0)
      return;
    const keyword = exactlyOne ? "oneOf" : "anyOf";
    if (matches > 1) {
      out.push({ path, keyword, message: "matches more than one alternative" });
      return;
    }
    const tag = this.tagOf(branches, b);
    if (tag !== void 0 && isObject(v)) {
      const i = tag.values.indexOf(v[tag.key]);
      if (i < 0)
        out.push({
          path: pointer(path, tag.key),
          keyword,
          message: `expected one of ${listValues(tag.values)}`
        });
      else
        this.walk(branches[i], b, v, path, out);
      return;
    }
    let best;
    for (const s of branches) {
      const errors = [];
      this.walk(s, b, v, path, errors);
      if (errors.length === 0)
        continue;
      const declared = isObject(v) ? this.declaredKeys(s, b, v) : 0;
      const better = best === void 0 || declared > best.declared || declared === best.declared && errors[0].path.length > best.errors[0].path.length;
      if (better)
        best = { errors, declared };
    }
    out.push(...best?.errors ?? [{ path, keyword, message: "matches no alternative" }]);
  }
  /** How many of the keys of `v` the branch `s` (through a `$ref`) declares in `properties`. */
  declaredKeys(s, b, v) {
    const node = isSchemaObject(s) && typeof s.$ref === "string" ? this.c.r.resolve(s.$ref, this.c.r.baseFor(s, b)).node : s;
    const properties = isSchemaObject(node) && isSchemaObject(node.properties) ? node.properties : {};
    return Object.keys(v).filter((k) => Object.hasOwn(properties, k)).length;
  }
  tagOf(branches, b) {
    const resolved = branches.map((s) => isSchemaObject(s) && typeof s.$ref === "string" ? this.c.r.resolve(s.$ref, this.c.r.baseFor(s, b)).node : s);
    const first = resolved[0];
    if (!isSchemaObject(first) || !isSchemaObject(first.properties))
      return void 0;
    for (const key of Object.keys(first.properties)) {
      const values = resolved.map((s) => {
        const tag = isSchemaObject(s) && isSchemaObject(s.properties) ? s.properties[key] : void 0;
        return isSchemaObject(tag) ? tag.const : void 0;
      });
      const primitive = values.every((x) => x !== void 0 && (typeof x !== "object" || x === null));
      if (primitive && new Set(values).size === values.length)
        return { key, values };
    }
    return void 0;
  }
  walkUnevaluated(node, b, v, path, out) {
    const { unevaluatedProperties: unevaluatedProperties2, unevaluatedItems: unevaluatedItems2, $id: _id, ...rest } = node;
    const a = newAnnotations();
    this.c.annotating(rest, b)(v, a);
    if (isObject(v) && unevaluatedProperties2 !== void 0 && !a.allProps) {
      for (const k of Object.keys(v)) {
        if (a.props?.has(k))
          continue;
        if (unevaluatedProperties2 === false) {
          out.push({ path: pointer(path, k), keyword: "unevaluatedProperties", message: "unknown field" });
        } else
          this.walk(unevaluatedProperties2, b, v[k], pointer(path, k), out);
      }
    }
    if (Array.isArray(v) && unevaluatedItems2 !== void 0 && !a.allItems) {
      for (let i = a.items; i < v.length; i++) {
        if (a.indexes?.has(i))
          continue;
        if (unevaluatedItems2 === false) {
          out.push({ path: `${path}/${i}`, keyword: "unevaluatedItems", message: "unexpected item" });
        } else
          this.walk(unevaluatedItems2, b, v[i], `${path}/${i}`, out);
      }
    }
  }
};
var LISTED_VALUES = 20;
function listValues(values) {
  if (values.length <= LISTED_VALUES)
    return JSON.stringify(values);
  const listed = JSON.stringify(values.slice(0, LISTED_VALUES));
  return `${listed.slice(0, -1)}, ... and ${values.length - LISTED_VALUES} more]`;
}
function containsMessage(min, max) {
  if (max === Number.POSITIVE_INFINITY)
    return `expected at least ${min} matching ${min === 1 ? "item" : "items"}`;
  if (min === 0)
    return `expected at most ${max} matching ${max === 1 ? "item" : "items"}`;
  return `expected between ${min} and ${max} matching items`;
}
function isBound(value) {
  return typeof value === "number" || typeof value === "bigint";
}
function pointer(path, key) {
  return `${path}/${String(key).replace(/~/g, "~0").replace(/\//g, "~1")}`;
}
function typeName(v) {
  if (v === null)
    return "null";
  if (Array.isArray(v))
    return "array";
  if (v instanceof Uint8Array)
    return "bytes";
  if (typeof v === "bigint")
    return "bigint";
  if (typeof v === "number" && Number.isInteger(v))
    return "integer";
  if (typeof v === "number" && !Number.isFinite(v))
    return String(v);
  return typeof v;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/validator.js
function compile(schema, options = NO_OPTIONS) {
  const check = compileCheck(schema, options);
  return options.coerce === true ? new CoercingValidator(schema, options, check) : new Validator(schema, options, check);
}
var NO_OPTIONS = Object.freeze({});
var Validator = class {
  /** Whether `value` is valid. A plain function: it may be passed around without its validator. */
  check;
  schema;
  options;
  explainer = void 0;
  constructor(schema, options, check) {
    this.check = check;
    this.schema = schema;
    this.options = options;
  }
  /**
   * Why `value` is invalid: one error per failing keyword, `[]` when it is valid. Built on the first failure and
   * kept, so a validator whose values always pass never pays for it.
   */
  errors(value) {
    if (this.check(value))
      return [];
    this.explainer ??= new Explainer(compiler(this.schema, this.options), this.schema);
    return this.explainer.errors(value);
  }
  /**
   * `value` itself when it is valid, else its errors: check() and errors() in one result, without coercion.
   *
   * Not TypeBox's `Value.Parse`, which also clones, fills defaults, converts and strips undeclared properties before
   * it checks. This only checks: the strict replacement where `Value.Parse` is used to validate (its other steps
   * change nothing for a valid value of a schema without defaults or extra properties). Use `parse()` with
   * `coerce: true` for conversion.
   */
  validate(value) {
    return this.check(value) ? { ok: true, value } : { ok: false, errors: this.errors(value) };
  }
};
var CoercingValidator = class extends Validator {
  coercer = void 0;
  /**
   * `value` coerced towards the schema: numeric strings to numbers, `"true"` to `true`, a single value to a one-item
   * array, an optional `null` dropped, the first union branch the value converts to (the README lists every rule).
   * Only the changed paths are copied; `value` comes back itself when nothing changes, and is never modified. Values
   * that cannot be coerced stay as they are. The rules are built on the first call.
   */
  coerce(value) {
    this.coercer ??= new Coercer(compiler(this.schema, this.options), this.schema);
    return this.coercer.coerce(value);
  }
  /** Coerces `value`, then checks it: the coerced value when it is valid, else its errors. */
  parse(value) {
    return this.validate(this.coerce(value));
  }
};
function compileCheck(schema, options) {
  return compiler(schema, options).root();
}
function compiler(schema, options) {
  const plain = new Compiler(schema, options, false);
  try {
    plain.root();
    return plain;
  } catch (error) {
    if (error !== RESTART)
      throw error;
    return new Compiler(schema, options, true);
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/chord/dist/output.js
var NEWLINE = 10;
var INVALID_OUTPUT = /[\x00-\x08\x0b-\x1f\ufff9-\ufffb]/g;
var ESCAPE_SEQUENCE = /\x1b[\]PX^_][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\x1b[\x20-\x2f]*[\x30-\x7e]/g;
var encoder = new TextEncoder();
var decoder = new TextDecoder("utf-8", { ignoreBOM: true });
function sanitizeOutput(text) {
  return text.replace(ESCAPE_SEQUENCE, "").replace(INVALID_OUTPUT, "");
}
function boundOutput(text, limits) {
  const bytes2 = encoder.encode(text);
  const [from, to] = limits.retain === "head" ? headRange(bytes2, limits) : tailRange(bytes2, limits);
  const kept = bytes2.subarray(from, to);
  return {
    text: kept.length === bytes2.length ? text : decoder.decode(kept),
    bytes: kept.length,
    droppedBytes: bytes2.length - kept.length,
    droppedLines: lineCount(bytes2) - lineCount(kept)
  };
}
function headRange(bytes2, limits) {
  if (limits.maxLines === 0 || limits.maxBytes === 0)
    return [0, 0];
  let end = bytes2.length;
  let lines2 = 0;
  for (let index = bytes2.indexOf(NEWLINE); index !== -1; index = bytes2.indexOf(NEWLINE, index + 1)) {
    if (++lines2 === limits.maxLines) {
      end = index + 1;
      break;
    }
  }
  if (end > limits.maxBytes) {
    const newline = bytes2.lastIndexOf(NEWLINE, limits.maxBytes - 1);
    end = newline === -1 ? characterEnd(bytes2, limits.maxBytes) : newline + 1;
  }
  return [0, end];
}
function tailRange(bytes2, limits) {
  if (limits.maxLines === 0 || limits.maxBytes === 0)
    return [bytes2.length, bytes2.length];
  const last = bytes2[bytes2.length - 1] === NEWLINE ? bytes2.length - 2 : bytes2.length - 1;
  let start = 0;
  let lines2 = 1;
  for (let index = last < 0 ? -1 : bytes2.lastIndexOf(NEWLINE, last); index !== -1; ) {
    if (lines2 === limits.maxLines) {
      start = index + 1;
      break;
    }
    lines2++;
    index = index === 0 ? -1 : bytes2.lastIndexOf(NEWLINE, index - 1);
  }
  if (bytes2.length - start > limits.maxBytes) {
    const from = bytes2.length - limits.maxBytes;
    const newline = bytes2.indexOf(NEWLINE, from - 1);
    start = newline !== -1 && newline + 1 < bytes2.length ? newline + 1 : characterStart(bytes2, from);
  }
  return [start, bytes2.length];
}
function characterEnd(bytes2, index) {
  let end = index;
  while (end > 0 && ((bytes2[end] ?? 0) & 192) === 128)
    end--;
  return end;
}
function characterStart(bytes2, index) {
  let start = index;
  while (start < bytes2.length && ((bytes2[start] ?? 0) & 192) === 128)
    start++;
  return start;
}
function lineCount(bytes2) {
  if (bytes2.length === 0)
    return 0;
  let newlines = 0;
  for (let index = bytes2.indexOf(NEWLINE); index !== -1; index = bytes2.indexOf(NEWLINE, index + 1))
    newlines++;
  return newlines + (bytes2[bytes2.length - 1] === NEWLINE ? 0 : 1);
}
var OutputBuffer = class {
  #limits;
  /**
   * Decoder of byte chunks. A string chunk or a skip ends an incomplete character of earlier bytes (it becomes U+FFFD);
   * the next byte chunk then starts a new character. As in `StreamDecoder`, only a byte-order mark at the very start of
   * the output is dropped, never a U+FEFF later in it.
   */
  #decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  #started = false;
  /** Stored chunks: for head the start of the stream, for tail a suffix that still contains the next window. */
  #chunks = [];
  #storedBytes = 0;
  #storedNewlines = 0;
  #full = false;
  #totalBytes = 0;
  #totalNewlines = 0;
  #endsWithNewline = true;
  constructor(limits) {
    this.#limits = limits;
  }
  /** Bytes currently held; bounded by the limits plus one chunk. */
  get storedBytes() {
    return this.#storedBytes;
  }
  /**
   * Accept a chunk; returns whether anything was accepted. `skipped` is output omitted right before the chunk, which
   * must be more than the tail window by at least one byte or line; only tail retention accepts it.
   */
  push(chunk, skipped) {
    const pending = typeof chunk === "string" || skipped !== void 0 ? this.#decoder.decode() : "";
    let text = typeof chunk === "string" ? chunk : this.#decoder.decode(chunk, { stream: true });
    const first = !this.#started && pending === "" && skipped === void 0;
    if (pending !== "" || text !== "" || skipped !== void 0)
      this.#started = true;
    if (first && typeof chunk !== "string" && text.startsWith("\uFEFF"))
      text = text.slice(1);
    if (skipped === void 0)
      return this.#accept(pending + text);
    if (this.#limits.retain !== "tail")
      throw new Error("Skipped output requires tail retention");
    this.#accept(pending);
    this.#skip(skipped);
    this.#accept(text);
    return true;
  }
  /** Count omitted output; nothing stored before it can be in the window once the text after it arrives. */
  #skip(skipped) {
    if (skipped.bytes === 0)
      return;
    this.#totalBytes += skipped.bytes;
    this.#totalNewlines += skipped.newlines;
    this.#endsWithNewline = skipped.endsWithNewline;
    this.#chunks = [];
    this.#storedBytes = 0;
    this.#storedNewlines = 0;
  }
  /** Flush an incomplete trailing character as a replacement character; call when the stream ends. */
  end() {
    this.#accept(this.#decoder.decode());
  }
  #accept(text) {
    if (text.length === 0)
      return false;
    const bytes2 = utf8ByteLength(text);
    const newlines = countNewlines(text);
    this.#totalBytes += bytes2;
    this.#totalNewlines += newlines;
    this.#endsWithNewline = text.endsWith("\n");
    if (this.#full)
      return true;
    this.#chunks.push({ text, bytes: bytes2, newlines });
    this.#storedBytes += bytes2;
    this.#storedNewlines += newlines;
    if (this.#limits.retain === "head") {
      this.#full = this.#storedBytes > this.#limits.maxBytes || this.#storedNewlines >= this.#limits.maxLines;
      return true;
    }
    while (this.#chunks.length > 1) {
      const first = this.#chunks[0];
      const bytesAfter = this.#storedBytes - first.bytes;
      const newlinesAfter = this.#storedNewlines - first.newlines;
      if (bytesAfter <= this.#limits.maxBytes + 1 && newlinesAfter <= this.#limits.maxLines + 1)
        break;
      this.#chunks.shift();
      this.#storedBytes = bytesAfter;
      this.#storedNewlines = newlinesAfter;
    }
    return true;
  }
  /** Retained, sanitized output and what the limits dropped from the whole stream. */
  snapshot() {
    const stored = this.#chunks.length === 1 ? this.#chunks[0].text : this.#chunks.map((chunk) => chunk.text).join("");
    const kept = boundOutput(stored, this.#limits);
    const storedLines = lines(this.#storedNewlines, stored === "" || stored.endsWith("\n"));
    const keptLines = storedLines - kept.droppedLines;
    if (this.#limits.retain === "tail" || this.#chunks.length > 1) {
      const text = this.#limits.retain === "tail" ? tailMargin(stored, this.#limits) : stored;
      const bytes2 = this.#limits.retain === "tail" ? utf8ByteLength(text) : this.#storedBytes;
      this.#chunks = text === "" ? [] : [{ text, bytes: bytes2, newlines: countNewlines(text) }];
      this.#storedBytes = bytes2;
      this.#storedNewlines = this.#chunks[0]?.newlines ?? 0;
    }
    return {
      text: sanitizeOutput(kept.text),
      droppedBytes: this.#totalBytes - kept.bytes,
      droppedLines: lines(this.#totalNewlines, this.#endsWithNewline) - keptLines
    };
  }
};
function tailMargin(text, limits) {
  const bytes2 = encoder.encode(text);
  const byteStart = bytes2.length > limits.maxBytes ? characterEnd(bytes2, bytes2.length - limits.maxBytes - 1) : 0;
  let lineStart = 0;
  let newlines = 0;
  for (let index = bytes2.lastIndexOf(NEWLINE); index !== -1; index = bytes2.lastIndexOf(NEWLINE, index - 1)) {
    if (++newlines > limits.maxLines) {
      lineStart = index;
      break;
    }
    if (index === 0)
      break;
  }
  const start = Math.max(byteStart, lineStart);
  return start === 0 ? text : decoder.decode(bytes2.subarray(start));
}
function lines(newlines, terminated) {
  return newlines + (terminated ? 0 : 1);
}
var runtimeBuffer = globalThis.Buffer;
var nonAsciiPattern = /[^\x00-\x7f]/;
function utf8ByteLength(content) {
  if (runtimeBuffer)
    return runtimeBuffer.byteLength(content, "utf8");
  const firstNonAscii = content.search(nonAsciiPattern);
  if (firstNonAscii === -1)
    return content.length;
  let bytes2 = firstNonAscii;
  for (let i = firstNonAscii; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code <= 127)
      bytes2 += 1;
    else if (code <= 2047)
      bytes2 += 2;
    else if (code >= 55296 && code <= 56319 && i + 1 < content.length) {
      const next = content.charCodeAt(i + 1);
      if (next >= 56320 && next <= 57343) {
        bytes2 += 4;
        i++;
      } else
        bytes2 += 3;
    } else
      bytes2 += 3;
  }
  return bytes2;
}
function countNewlines(text) {
  let count = 0;
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1))
    count++;
  return count;
}
var PROGRESS_BYTES_PER_SECOND = 100 * 1024;
var SYSTEM_CLOCK = {
  now: () => Date.now(),
  setTimer: (callback, delayMs) => {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  }
};
var Progress = class {
  #write;
  #onError;
  #minIntervalMs;
  #clock;
  #waiters = [];
  #timer;
  #inFlight;
  #nextAt = 0;
  #dirty = false;
  #stopped = false;
  constructor(write, onError, minIntervalMs, clock = SYSTEM_CLOCK) {
    this.#write = write;
    this.#onError = onError;
    this.#minIntervalMs = minIntervalMs;
    this.#clock = clock;
  }
  /** Schedule a commit. */
  mark() {
    this.#dirty = true;
    this.#schedule();
  }
  /** Schedule a commit; the promise settles with the commit that includes this change. */
  markAndWait() {
    const waiter = Promise.withResolvers();
    this.#waiters.push(waiter);
    this.mark();
    return waiter.promise;
  }
  /** Stop committing and wait for the commit in flight; returns the waiters the final commit must settle. */
  async stop() {
    this.#stopped = true;
    this.#timer?.();
    this.#timer = void 0;
    await this.#inFlight;
    return this.#waiters.splice(0);
  }
  #schedule() {
    if (this.#stopped || this.#timer !== void 0 || this.#inFlight !== void 0)
      return;
    const wait = this.#nextAt - this.#clock.now();
    if (wait <= 0)
      this.#flush();
    else
      this.#timer = this.#clock.setTimer(() => {
        this.#timer = void 0;
        this.#schedule();
      }, wait);
  }
  #flush() {
    if (this.#stopped || !this.#dirty)
      return;
    this.#dirty = false;
    const waiters = this.#waiters.splice(0);
    const started = this.#clock.now();
    this.#inFlight = this.#write().then((bytes2) => {
      this.#nextAt = started + Math.max(this.#minIntervalMs, bytes2 * 1e3 / PROGRESS_BYTES_PER_SECOND);
      for (const waiter of waiters)
        waiter.resolve();
    }, (error) => {
      this.#nextAt = started + this.#minIntervalMs;
      for (const waiter of waiters)
        waiter.reject(error);
      this.#onError(error);
    }).finally(() => {
      this.#inFlight = void 0;
      if (this.#dirty)
        this.#schedule();
    });
  }
};

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/truncate.js
var DEFAULT_MAX_LINES = 2e3;
var DEFAULT_MAX_BYTES = 50 * 1024;
function splitLinesForCounting(content) {
  if (content.length === 0)
    return [];
  const lines2 = content.split("\n");
  if (content.endsWith("\n"))
    lines2.pop();
  return lines2;
}
function formatSize(bytes2) {
  if (bytes2 < 1024) {
    return `${bytes2}B`;
  } else if (bytes2 < 1024 * 1024) {
    return `${(bytes2 / 1024).toFixed(1)}KB`;
  } else {
    return `${(bytes2 / (1024 * 1024)).toFixed(1)}MB`;
  }
}
function truncateHeadOf(prefix, totals, options = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = totals.bytes;
  const lines2 = splitLinesForCounting(prefix);
  const totalLines = totals.lines;
  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return {
      content: prefix,
      truncated: false,
      truncatedBy: null,
      totalLines,
      totalBytes,
      outputLines: totalLines,
      outputBytes: totalBytes,
      lastLinePartial: false,
      firstLineExceedsLimit: false,
      maxLines,
      maxBytes
    };
  }
  const firstLineBytes = utf8ByteLength(lines2[0]);
  if (firstLineBytes > maxBytes) {
    return {
      content: "",
      truncated: true,
      truncatedBy: "bytes",
      totalLines,
      totalBytes,
      outputLines: 0,
      outputBytes: 0,
      lastLinePartial: false,
      firstLineExceedsLimit: true,
      maxLines,
      maxBytes
    };
  }
  const outputLinesArr = [];
  let outputBytesCount = 0;
  let truncatedBy = "lines";
  for (let i = 0; i < lines2.length && i < maxLines; i++) {
    const line = lines2[i];
    const lineBytes = utf8ByteLength(line) + (i > 0 ? 1 : 0);
    if (outputBytesCount + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      break;
    }
    outputLinesArr.push(line);
    outputBytesCount += lineBytes;
  }
  if (truncatedBy !== "bytes")
    truncatedBy = outputLinesArr.length < totalLines ? "lines" : "bytes";
  const outputContent = outputLinesArr.join("\n");
  const finalOutputBytes = utf8ByteLength(outputContent);
  return {
    content: outputContent,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: outputLinesArr.length,
    outputBytes: finalOutputBytes,
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes
  };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/env.js
function requireEnv(api) {
  if (api.env === void 0)
    throw new Error("No execution environment is configured");
  return api.env;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/bash.js
var MAX_TIMEOUT_SECONDS = 2147483647 / 1e3;
var bashSchema = obj({
  command: str({ description: "Bash command to execute" }),
  timeout: opt(num({ description: "Timeout in seconds (optional, no default timeout)" }))
}, { open: true });
var powershellSchema = obj({
  command: str({ description: "PowerShell command to execute" }),
  timeout: opt(num({ description: "Timeout in seconds (optional, no default timeout)" }))
}, { open: true });
var shellStructuredOutputSchema = obj({
  output: str({ description: "Combined stdout and stderr: the retained tail, as the model sees it" }),
  truncated: bool({ description: "Whether earlier output was dropped" }),
  fullOutputPath: opt(str({ description: "File with the complete output, when it was spilled" })),
  exitCode: num()
}, { open: true });
function validateTimeout(timeout) {
  if (timeout === void 0)
    return;
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error("Invalid timeout: must be a finite number of seconds");
  }
  if (timeout > MAX_TIMEOUT_SECONDS) {
    throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS} seconds`);
  }
}
async function prepareExecution(command, options, api, context) {
  const execution = {
    command: options?.commandPrefix ? `${options.commandPrefix}
${command}` : command,
    cwd: requireEnv(api).cwd,
    env: {},
    inheritEnv: true
  };
  await options?.prepare?.(execution, api, context);
  return execution;
}
async function runCommand(commands, execution, timeout, api, context) {
  const env = requireEnv(api);
  let result;
  for (const command of commands) {
    result = await env.exec(command, {
      cwd: execution.cwd,
      env: execution.env,
      inheritEnv: execution.inheritEnv,
      ...timeout === void 0 ? {} : { timeout },
      onOutput: (text, _context, info) => api.output(text, info.skipped),
      spill: { afterBytes: DEFAULT_MAX_BYTES, afterLines: DEFAULT_MAX_LINES },
      // An environment may then omit output outside the retained tail and report the omission.
      ...api.outputWindow === void 0 ? {} : { window: api.outputWindow }
    }, context);
    if (result.ok || result.error.code !== "spawn_error")
      break;
  }
  if (result === void 0)
    throw new Error("No command to run");
  const spillPath = result.ok ? result.value.spillPath : result.error.spillPath;
  if (spillPath !== void 0) {
    api.diagnostic({ severity: "info", code: "full_output", message: `Full output: ${spillPath}` });
  }
  if (!result.ok) {
    if (result.error.code === "aborted" && context.abortSignal?.aborted)
      throw result.error;
    if (result.error.code === "timeout")
      throw new Error(`Command timed out after ${timeout} seconds`);
    if (result.error.code === "aborted")
      throw new Error("Command aborted");
    throw result.error;
  }
  const exitCode = result.value.exitCode;
  const retained = api.retainedOutput();
  const structuredOutput = {
    output: retained.text,
    truncated: retained.truncated,
    ...spillPath === void 0 ? {} : { fullOutputPath: spillPath },
    exitCode
  };
  if (exitCode === 0)
    return { structuredOutput };
  const exited = { severity: "error", code: "exit_code", message: `Command exited with code ${exitCode}` };
  return { structuredOutput, isError: true, diagnostics: [exited] };
}
function createBashTool(options) {
  return defineTool({
    name: "bash",
    description: `Execute a bash command in the current working directory. Returns combined stdout and stderr. Output is truncated to last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). If truncated, full output is saved to a temp file. Optionally provide a timeout in seconds.`,
    parameters: bashSchema,
    structuredOutputSchema: shellStructuredOutputSchema,
    outputLimits: { retain: "tail" },
    async execute(args, api, context) {
      validateTimeout(args.timeout);
      const execution = await prepareExecution(args.command, options, api, context);
      return runCommand([execution.command], execution, args.timeout, api, context);
    }
  });
}

// ../../packs/proactive-ops/node_modules/diff/libesm/diff/base.js
var Diff = class {
  diff(oldStr, newStr, options = {}) {
    let callback;
    if (typeof options === "function") {
      callback = options;
      options = {};
    } else if ("callback" in options) {
      callback = options.callback;
    }
    const oldString = this.castInput(oldStr, options);
    const newString = this.castInput(newStr, options);
    const oldTokens = this.removeEmpty(this.tokenize(oldString, options));
    const newTokens = this.removeEmpty(this.tokenize(newString, options));
    return this.diffWithOptionsObj(oldTokens, newTokens, options, callback);
  }
  diffWithOptionsObj(oldTokens, newTokens, options, callback) {
    var _a;
    const done = (value) => {
      value = this.postProcess(value, options);
      if (callback) {
        setTimeout(function() {
          callback(value);
        }, 0);
        return void 0;
      } else {
        return value;
      }
    };
    const newLen = newTokens.length, oldLen = oldTokens.length;
    let editLength = 1;
    let maxEditLength = newLen + oldLen;
    if (options.maxEditLength != null) {
      maxEditLength = Math.min(maxEditLength, options.maxEditLength);
    }
    const maxExecutionTime = (_a = options.timeout) !== null && _a !== void 0 ? _a : Infinity;
    const abortAfterTimestamp = Date.now() + maxExecutionTime;
    const bestPath = [{ oldPos: -1, lastComponent: void 0 }];
    let newPos = this.extractCommon(bestPath[0], newTokens, oldTokens, 0, options);
    if (bestPath[0].oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
      return done(this.buildValues(bestPath[0].lastComponent, newTokens, oldTokens));
    }
    let minDiagonalToConsider = -Infinity, maxDiagonalToConsider = Infinity;
    const execEditLength = () => {
      for (let diagonalPath = Math.max(minDiagonalToConsider, -editLength); diagonalPath <= Math.min(maxDiagonalToConsider, editLength); diagonalPath += 2) {
        let basePath;
        const removePath = bestPath[diagonalPath - 1], addPath = bestPath[diagonalPath + 1];
        if (removePath) {
          bestPath[diagonalPath - 1] = void 0;
        }
        let canAdd = false;
        if (addPath) {
          const addPathNewPos = addPath.oldPos - diagonalPath;
          canAdd = addPath && 0 <= addPathNewPos && addPathNewPos < newLen;
        }
        const canRemove = removePath && removePath.oldPos + 1 < oldLen;
        if (!canAdd && !canRemove) {
          bestPath[diagonalPath] = void 0;
          continue;
        }
        if (!canRemove || canAdd && removePath.oldPos < addPath.oldPos) {
          basePath = this.addToPath(addPath, true, false, 0, options);
        } else {
          basePath = this.addToPath(removePath, false, true, 1, options);
        }
        newPos = this.extractCommon(basePath, newTokens, oldTokens, diagonalPath, options);
        if (basePath.oldPos + 1 >= oldLen && newPos + 1 >= newLen) {
          return done(this.buildValues(basePath.lastComponent, newTokens, oldTokens)) || true;
        } else {
          bestPath[diagonalPath] = basePath;
          if (basePath.oldPos + 1 >= oldLen) {
            maxDiagonalToConsider = Math.min(maxDiagonalToConsider, diagonalPath - 1);
          }
          if (newPos + 1 >= newLen) {
            minDiagonalToConsider = Math.max(minDiagonalToConsider, diagonalPath + 1);
          }
        }
      }
      editLength++;
    };
    if (callback) {
      (function exec() {
        setTimeout(function() {
          if (editLength > maxEditLength || Date.now() > abortAfterTimestamp) {
            return callback(void 0);
          }
          if (!execEditLength()) {
            exec();
          }
        }, 0);
      })();
    } else {
      while (editLength <= maxEditLength && Date.now() <= abortAfterTimestamp) {
        const ret = execEditLength();
        if (ret) {
          return ret;
        }
      }
    }
  }
  addToPath(path, added, removed, oldPosInc, options) {
    const last = path.lastComponent;
    if (last && !options.oneChangePerToken && last.added === added && last.removed === removed) {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: { count: last.count + 1, added, removed, previousComponent: last.previousComponent }
      };
    } else {
      return {
        oldPos: path.oldPos + oldPosInc,
        lastComponent: { count: 1, added, removed, previousComponent: last }
      };
    }
  }
  extractCommon(basePath, newTokens, oldTokens, diagonalPath, options) {
    const newLen = newTokens.length, oldLen = oldTokens.length;
    let oldPos = basePath.oldPos, newPos = oldPos - diagonalPath, commonCount = 0;
    while (newPos + 1 < newLen && oldPos + 1 < oldLen && this.equals(oldTokens[oldPos + 1], newTokens[newPos + 1], options)) {
      newPos++;
      oldPos++;
      commonCount++;
      if (options.oneChangePerToken) {
        basePath.lastComponent = { count: 1, previousComponent: basePath.lastComponent, added: false, removed: false };
      }
    }
    if (commonCount && !options.oneChangePerToken) {
      basePath.lastComponent = { count: commonCount, previousComponent: basePath.lastComponent, added: false, removed: false };
    }
    basePath.oldPos = oldPos;
    return newPos;
  }
  equals(left, right, options) {
    if (options.comparator) {
      return options.comparator(left, right);
    } else {
      return left === right || !!options.ignoreCase && left.toLowerCase() === right.toLowerCase();
    }
  }
  removeEmpty(array) {
    const ret = [];
    for (let i = 0; i < array.length; i++) {
      if (array[i]) {
        ret.push(array[i]);
      }
    }
    return ret;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  castInput(value, options) {
    return value;
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  tokenize(value, options) {
    return Array.from(value);
  }
  join(chars) {
    return chars.join("");
  }
  postProcess(changeObjects, options) {
    return changeObjects;
  }
  get useLongestToken() {
    return false;
  }
  buildValues(lastComponent, newTokens, oldTokens) {
    const components = [];
    let nextComponent;
    while (lastComponent) {
      components.push(lastComponent);
      nextComponent = lastComponent.previousComponent;
      delete lastComponent.previousComponent;
      lastComponent = nextComponent;
    }
    components.reverse();
    const componentLen = components.length;
    let componentPos = 0, newPos = 0, oldPos = 0;
    for (; componentPos < componentLen; componentPos++) {
      const component = components[componentPos];
      if (!component.removed) {
        if (!component.added && this.useLongestToken) {
          let value = newTokens.slice(newPos, newPos + component.count);
          value = value.map(function(value2, i) {
            const oldValue = oldTokens[oldPos + i];
            return oldValue.length > value2.length ? oldValue : value2;
          });
          component.value = this.join(value);
        } else {
          component.value = this.join(newTokens.slice(newPos, newPos + component.count));
        }
        newPos += component.count;
        if (!component.added) {
          oldPos += component.count;
        }
      } else {
        component.value = this.join(oldTokens.slice(oldPos, oldPos + component.count));
        oldPos += component.count;
      }
    }
    return components;
  }
};

// ../../packs/proactive-ops/node_modules/diff/libesm/diff/line.js
var LineDiff = class extends Diff {
  constructor() {
    super(...arguments);
    this.tokenize = tokenize;
  }
  equals(left, right, options) {
    if (options.ignoreWhitespace) {
      if (!options.newlineIsToken || !left.includes("\n")) {
        left = left.trim();
      }
      if (!options.newlineIsToken || !right.includes("\n")) {
        right = right.trim();
      }
    } else if (options.ignoreNewlineAtEof && !options.newlineIsToken) {
      if (left.endsWith("\n")) {
        left = left.slice(0, -1);
      }
      if (right.endsWith("\n")) {
        right = right.slice(0, -1);
      }
    }
    return super.equals(left, right, options);
  }
};
var lineDiff = new LineDiff();
function diffLines(oldStr, newStr, options) {
  return lineDiff.diff(oldStr, newStr, options);
}
function tokenize(value, options) {
  if (options.stripTrailingCr) {
    value = value.replace(/\r\n/g, "\n");
  }
  const retLines = [], linesAndNewlines = value.split(/(\n|\r\n)/);
  if (!linesAndNewlines[linesAndNewlines.length - 1]) {
    linesAndNewlines.pop();
  }
  for (let i = 0; i < linesAndNewlines.length; i++) {
    const line = linesAndNewlines[i];
    if (i % 2 && !options.newlineIsToken) {
      retLines[retLines.length - 1] += line;
    } else {
      retLines.push(line);
    }
  }
  return retLines;
}

// ../../packs/proactive-ops/node_modules/diff/libesm/patch/create.js
var INCLUDE_HEADERS = {
  includeIndex: true,
  includeUnderline: true,
  includeFileHeaders: true
};
var FILE_HEADERS_ONLY = {
  includeIndex: false,
  includeUnderline: false,
  includeFileHeaders: true
};
function structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options) {
  let optionsObj;
  if (!options) {
    optionsObj = {};
  } else if (typeof options === "function") {
    optionsObj = { callback: options };
  } else {
    optionsObj = options;
  }
  if (typeof optionsObj.context === "undefined") {
    optionsObj.context = 4;
  }
  const context = optionsObj.context;
  if (optionsObj.newlineIsToken) {
    throw new Error("newlineIsToken may not be used with patch-generation functions, only with diffing functions");
  }
  if (!optionsObj.callback) {
    return diffLinesResultToPatch(diffLines(oldStr, newStr, optionsObj));
  } else {
    const { callback } = optionsObj;
    diffLines(oldStr, newStr, Object.assign(Object.assign({}, optionsObj), { callback: (diff) => {
      const patch = diffLinesResultToPatch(diff);
      callback(patch);
    } }));
  }
  function diffLinesResultToPatch(diff) {
    if (!diff) {
      return;
    }
    diff.push({ value: "", lines: [] });
    function contextLines(lines2) {
      return lines2.map(function(entry) {
        return " " + entry;
      });
    }
    const hunks = [];
    let oldRangeStart = 0, newRangeStart = 0, curRange = [], oldLine = 1, newLine = 1;
    for (let i = 0; i < diff.length; i++) {
      const current = diff[i], lines2 = current.lines || splitLines(current.value);
      current.lines = lines2;
      if (current.added || current.removed) {
        if (!oldRangeStart) {
          const prev = diff[i - 1];
          oldRangeStart = oldLine;
          newRangeStart = newLine;
          if (prev) {
            curRange = context > 0 ? contextLines(prev.lines.slice(-context)) : [];
            oldRangeStart -= curRange.length;
            newRangeStart -= curRange.length;
          }
        }
        for (const line of lines2) {
          curRange.push((current.added ? "+" : "-") + line);
        }
        if (current.added) {
          newLine += lines2.length;
        } else {
          oldLine += lines2.length;
        }
      } else {
        if (oldRangeStart) {
          if (lines2.length <= context * 2 && i < diff.length - 2) {
            for (const line of contextLines(lines2)) {
              curRange.push(line);
            }
          } else {
            const contextSize = Math.min(lines2.length, context);
            for (const line of contextLines(lines2.slice(0, contextSize))) {
              curRange.push(line);
            }
            const hunk = {
              oldStart: oldRangeStart,
              oldLines: oldLine - oldRangeStart + contextSize,
              newStart: newRangeStart,
              newLines: newLine - newRangeStart + contextSize,
              lines: curRange
            };
            hunks.push(hunk);
            oldRangeStart = 0;
            newRangeStart = 0;
            curRange = [];
          }
        }
        oldLine += lines2.length;
        newLine += lines2.length;
      }
    }
    for (const hunk of hunks) {
      for (let i = 0; i < hunk.lines.length; i++) {
        if (hunk.lines[i].endsWith("\n")) {
          hunk.lines[i] = hunk.lines[i].slice(0, -1);
        } else {
          hunk.lines.splice(i + 1, 0, "\\ No newline at end of file");
          i++;
        }
      }
    }
    return {
      oldFileName,
      newFileName,
      oldHeader,
      newHeader,
      hunks
    };
  }
}
function formatPatch(patch, headerOptions) {
  if (!headerOptions) {
    headerOptions = INCLUDE_HEADERS;
  }
  if (Array.isArray(patch)) {
    if (patch.length > 1 && !headerOptions.includeFileHeaders) {
      throw new Error("Cannot omit file headers on a multi-file patch. (The result would be unparseable; how would a tool trying to apply the patch know which changes are to which file?)");
    }
    return patch.map((p) => formatPatch(p, headerOptions)).join("\n");
  }
  const ret = [];
  if (headerOptions.includeIndex && patch.oldFileName == patch.newFileName) {
    ret.push("Index: " + patch.oldFileName);
  }
  if (headerOptions.includeUnderline) {
    ret.push("===================================================================");
  }
  if (headerOptions.includeFileHeaders) {
    ret.push("--- " + patch.oldFileName + (typeof patch.oldHeader === "undefined" ? "" : "	" + patch.oldHeader));
    ret.push("+++ " + patch.newFileName + (typeof patch.newHeader === "undefined" ? "" : "	" + patch.newHeader));
  }
  for (let i = 0; i < patch.hunks.length; i++) {
    const hunk = patch.hunks[i];
    if (hunk.oldLines === 0) {
      hunk.oldStart -= 1;
    }
    if (hunk.newLines === 0) {
      hunk.newStart -= 1;
    }
    ret.push("@@ -" + hunk.oldStart + "," + hunk.oldLines + " +" + hunk.newStart + "," + hunk.newLines + " @@");
    for (const line of hunk.lines) {
      ret.push(line);
    }
  }
  return ret.join("\n") + "\n";
}
function createTwoFilesPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options) {
  if (typeof options === "function") {
    options = { callback: options };
  }
  if (!(options === null || options === void 0 ? void 0 : options.callback)) {
    const patchObj = structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, options);
    if (!patchObj) {
      return;
    }
    return formatPatch(patchObj, options === null || options === void 0 ? void 0 : options.headerOptions);
  } else {
    const { callback } = options;
    structuredPatch(oldFileName, newFileName, oldStr, newStr, oldHeader, newHeader, Object.assign(Object.assign({}, options), { callback: (patchObj) => {
      if (!patchObj) {
        callback(void 0);
      } else {
        callback(formatPatch(patchObj, options.headerOptions));
      }
    } }));
  }
}
function splitLines(text) {
  const hasTrailingNl = text.endsWith("\n");
  const result = text.split("\n").map((line) => line + "\n");
  if (hasTrailingNl) {
    result.pop();
  } else {
    result.push(result.pop().slice(0, -1));
  }
  return result;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/edit-diff.js
function detectLineEnding(content) {
  const crlfIdx = content.indexOf("\r\n");
  const lfIdx = content.indexOf("\n");
  if (lfIdx === -1)
    return "\n";
  if (crlfIdx === -1)
    return "\n";
  return crlfIdx < lfIdx ? "\r\n" : "\n";
}
function normalizeToLF(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}
function restoreLineEndings(text, ending) {
  return ending === "\r\n" ? text.replace(/\n/g, "\r\n") : text;
}
function normalizeForFuzzyMatch(text) {
  return text.normalize("NFKC").split("\n").map((line) => line.trimEnd()).join("\n").replace(/[\u2018\u2019\u201A\u201B]/g, "'").replace(/[\u201C\u201D\u201E\u201F]/g, '"').replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-").replace(/[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g, " ");
}
function splitLinesWithEndings(content) {
  return content.match(/[^\n]*\n|[^\n]+/g) ?? [];
}
function getLineSpans(content) {
  let offset = 0;
  return splitLinesWithEndings(content).map((line) => {
    const span = { start: offset, end: offset + line.length };
    offset = span.end;
    return span;
  });
}
function getReplacementLineRange(lines2, replacement) {
  const replacementStart = replacement.matchIndex;
  const replacementEnd = replacement.matchIndex + replacement.matchLength;
  let startLine = -1;
  for (let i = 0; i < lines2.length; i++) {
    const line = lines2[i];
    if (replacementStart >= line.start && replacementStart < line.end) {
      startLine = i;
      break;
    }
  }
  if (startLine === -1) {
    throw new Error("Replacement range is outside the base content.");
  }
  let endLine = startLine;
  while (endLine < lines2.length && lines2[endLine].end < replacementEnd) {
    endLine++;
  }
  if (endLine >= lines2.length) {
    throw new Error("Replacement range is outside the base content.");
  }
  return { startLine, endLine: endLine + 1 };
}
function applyReplacements(content, replacements, offset = 0) {
  let result = content;
  for (let i = replacements.length - 1; i >= 0; i--) {
    const replacement = replacements[i];
    const matchIndex = replacement.matchIndex - offset;
    result = result.substring(0, matchIndex) + replacement.newText + result.substring(matchIndex + replacement.matchLength);
  }
  return result;
}
function applyReplacementsPreservingUnchangedLines(originalContent, baseContent, replacements) {
  const originalLines = splitLinesWithEndings(originalContent);
  const baseLines = getLineSpans(baseContent);
  if (originalLines.length !== baseLines.length) {
    throw new Error("Cannot preserve unchanged lines because the base content has a different line count.");
  }
  const groups = [];
  const sortedReplacements = [...replacements].sort((a, b) => a.matchIndex - b.matchIndex);
  for (const replacement of sortedReplacements) {
    const range = getReplacementLineRange(baseLines, replacement);
    const current = groups[groups.length - 1];
    if (current && range.startLine < current.endLine) {
      current.endLine = Math.max(current.endLine, range.endLine);
      current.replacements.push(replacement);
      continue;
    }
    groups.push({ ...range, replacements: [replacement] });
  }
  let originalLineIndex = 0;
  let result = "";
  for (const group of groups) {
    result += originalLines.slice(originalLineIndex, group.startLine).join("");
    const groupStartOffset = baseLines[group.startLine].start;
    const groupEndOffset = baseLines[group.endLine - 1].end;
    result += applyReplacements(baseContent.slice(groupStartOffset, groupEndOffset), group.replacements, groupStartOffset);
    originalLineIndex = group.endLine;
  }
  result += originalLines.slice(originalLineIndex).join("");
  return result;
}
function fuzzyFindText(content, oldText) {
  const exactIndex = content.indexOf(oldText);
  if (exactIndex !== -1) {
    return {
      found: true,
      index: exactIndex,
      matchLength: oldText.length,
      usedFuzzyMatch: false,
      contentForReplacement: content
    };
  }
  const fuzzyContent = normalizeForFuzzyMatch(content);
  const fuzzyOldText = normalizeForFuzzyMatch(oldText);
  const fuzzyIndex = fuzzyContent.indexOf(fuzzyOldText);
  if (fuzzyIndex === -1) {
    return {
      found: false,
      index: -1,
      matchLength: 0,
      usedFuzzyMatch: false,
      contentForReplacement: content
    };
  }
  return {
    found: true,
    index: fuzzyIndex,
    matchLength: fuzzyOldText.length,
    usedFuzzyMatch: true,
    contentForReplacement: fuzzyContent
  };
}
function stripBom(content) {
  return content.startsWith("\uFEFF") ? { bom: "\uFEFF", text: content.slice(1) } : { bom: "", text: content };
}
function countOccurrences(content, oldText) {
  const fuzzyContent = normalizeForFuzzyMatch(content);
  const fuzzyOldText = normalizeForFuzzyMatch(oldText);
  return fuzzyContent.split(fuzzyOldText).length - 1;
}
function getNotFoundError(path, editIndex, totalEdits) {
  if (totalEdits === 1) {
    return new Error(`Could not find the exact text in ${path}. The old text must match exactly including all whitespace and newlines.`);
  }
  return new Error(`Could not find edits[${editIndex}] in ${path}. The oldText must match exactly including all whitespace and newlines.`);
}
function getDuplicateError(path, editIndex, totalEdits, occurrences) {
  if (totalEdits === 1) {
    return new Error(`Found ${occurrences} occurrences of the text in ${path}. The text must be unique. Please provide more context to make it unique.`);
  }
  return new Error(`Found ${occurrences} occurrences of edits[${editIndex}] in ${path}. Each oldText must be unique. Please provide more context to make it unique.`);
}
function getEmptyOldTextError(path, editIndex, totalEdits) {
  if (totalEdits === 1) {
    return new Error(`oldText must not be empty in ${path}.`);
  }
  return new Error(`edits[${editIndex}].oldText must not be empty in ${path}.`);
}
function getNoChangeError(path, totalEdits) {
  if (totalEdits === 1) {
    return new Error(`No changes made to ${path}. The replacement produced identical content. This might indicate an issue with special characters or the text not existing as expected.`);
  }
  return new Error(`No changes made to ${path}. The replacements produced identical content.`);
}
function applyEditsToNormalizedContent(normalizedContent, edits, path) {
  const normalizedEdits = edits.map((edit) => ({
    oldText: normalizeToLF(edit.oldText),
    newText: normalizeToLF(edit.newText)
  }));
  for (let i = 0; i < normalizedEdits.length; i++) {
    if (normalizedEdits[i].oldText.length === 0) {
      throw getEmptyOldTextError(path, i, normalizedEdits.length);
    }
  }
  const initialMatches = normalizedEdits.map((edit) => fuzzyFindText(normalizedContent, edit.oldText));
  const usedFuzzyMatch = initialMatches.some((match) => match.usedFuzzyMatch);
  const replacementBaseContent = usedFuzzyMatch ? normalizeForFuzzyMatch(normalizedContent) : normalizedContent;
  const matchedEdits = [];
  for (let i = 0; i < normalizedEdits.length; i++) {
    const edit = normalizedEdits[i];
    const matchResult = fuzzyFindText(replacementBaseContent, edit.oldText);
    if (!matchResult.found) {
      throw getNotFoundError(path, i, normalizedEdits.length);
    }
    const occurrences = countOccurrences(replacementBaseContent, edit.oldText);
    if (occurrences > 1) {
      throw getDuplicateError(path, i, normalizedEdits.length, occurrences);
    }
    matchedEdits.push({
      editIndex: i,
      matchIndex: matchResult.index,
      matchLength: matchResult.matchLength,
      newText: edit.newText
    });
  }
  matchedEdits.sort((a, b) => a.matchIndex - b.matchIndex);
  for (let i = 1; i < matchedEdits.length; i++) {
    const previous = matchedEdits[i - 1];
    const current = matchedEdits[i];
    if (previous.matchIndex + previous.matchLength > current.matchIndex) {
      throw new Error(`edits[${previous.editIndex}] and edits[${current.editIndex}] overlap in ${path}. Merge them into one edit or target disjoint regions.`);
    }
  }
  const baseContent = normalizedContent;
  const newContent = usedFuzzyMatch ? applyReplacementsPreservingUnchangedLines(normalizedContent, replacementBaseContent, matchedEdits) : applyReplacements(replacementBaseContent, matchedEdits);
  if (baseContent === newContent) {
    throw getNoChangeError(path, normalizedEdits.length);
  }
  return { baseContent, newContent };
}
function generateUnifiedPatch(path, oldContent, newContent, contextLines = 4) {
  return createTwoFilesPatch(path, path, oldContent, newContent, void 0, void 0, {
    context: contextLines,
    headerOptions: FILE_HEADERS_ONLY
  });
}
function generateDiffString(oldContent, newContent, contextLines = 4) {
  const parts = diffLines(oldContent, newContent);
  const output = [];
  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");
  const maxLineNum = Math.max(oldLines.length, newLines.length);
  const lineNumWidth = String(maxLineNum).length;
  let oldLineNum = 1;
  let newLineNum = 1;
  let lastWasChange = false;
  let firstChangedLine;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const raw = part.value.split("\n");
    if (raw[raw.length - 1] === "") {
      raw.pop();
    }
    if (part.added || part.removed) {
      if (firstChangedLine === void 0) {
        firstChangedLine = newLineNum;
      }
      for (const line of raw) {
        if (part.added) {
          const lineNum = String(newLineNum).padStart(lineNumWidth, " ");
          output.push(`+${lineNum} ${line}`);
          newLineNum++;
        } else {
          const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
          output.push(`-${lineNum} ${line}`);
          oldLineNum++;
        }
      }
      lastWasChange = true;
    } else {
      const nextPartIsChange = i < parts.length - 1 && (parts[i + 1].added || parts[i + 1].removed);
      const hasLeadingChange = lastWasChange;
      const hasTrailingChange = nextPartIsChange;
      if (hasLeadingChange && hasTrailingChange) {
        if (raw.length <= contextLines * 2) {
          for (const line of raw) {
            const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
            output.push(` ${lineNum} ${line}`);
            oldLineNum++;
            newLineNum++;
          }
        } else {
          const leadingLines = raw.slice(0, contextLines);
          const trailingLines = raw.slice(raw.length - contextLines);
          const skippedLines = raw.length - leadingLines.length - trailingLines.length;
          for (const line of leadingLines) {
            const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
            output.push(` ${lineNum} ${line}`);
            oldLineNum++;
            newLineNum++;
          }
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skippedLines;
          newLineNum += skippedLines;
          for (const line of trailingLines) {
            const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
            output.push(` ${lineNum} ${line}`);
            oldLineNum++;
            newLineNum++;
          }
        }
      } else if (hasLeadingChange) {
        const shownLines = raw.slice(0, contextLines);
        const skippedLines = raw.length - shownLines.length;
        for (const line of shownLines) {
          const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
          output.push(` ${lineNum} ${line}`);
          oldLineNum++;
          newLineNum++;
        }
        if (skippedLines > 0) {
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skippedLines;
          newLineNum += skippedLines;
        }
      } else if (hasTrailingChange) {
        const skippedLines = Math.max(0, raw.length - contextLines);
        if (skippedLines > 0) {
          output.push(` ${"".padStart(lineNumWidth, " ")} ...`);
          oldLineNum += skippedLines;
          newLineNum += skippedLines;
        }
        for (const line of raw.slice(skippedLines)) {
          const lineNum = String(oldLineNum).padStart(lineNumWidth, " ");
          output.push(` ${lineNum} ${line}`);
          oldLineNum++;
          newLineNum++;
        }
      } else {
        oldLineNum += raw.length;
        newLineNum += raw.length;
      }
      lastWasChange = false;
    }
  }
  return { diff: output.join("\n"), firstChangedLine };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/env/decode.js
function rangeDecoder() {
  return new TextDecoder("utf-8", { ignoreBOM: true });
}
function startsWithBom(firstBytes) {
  return firstBytes[0] === 239 && firstBytes[1] === 187 && firstBytes[2] === 191;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/env/index.js
function getOrThrow(result) {
  if (!result.ok)
    throw result.error;
  return result.value;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/file-mutation-queue.js
var queues = /* @__PURE__ */ new Map();
async function mutationKey(env, path, context) {
  const absolutePath = getOrThrow(await env.absolutePath(path, context));
  return `${env.id}\0${await canonical(env, absolutePath, context)}`;
}
async function canonical(env, absolutePath, context) {
  const result = await env.canonicalPath(absolutePath, context);
  if (result.ok)
    return result.value;
  if (result.error.code === "not_supported")
    return absolutePath;
  if (result.error.code !== "not_found")
    throw result.error;
  const parent = getOrThrow(await env.joinPath([absolutePath, ".."], context));
  if (parent === absolutePath || !absolutePath.startsWith(parent))
    return absolutePath;
  const name = absolutePath.slice(parent.length + (/[/\\]$/.test(parent) ? 0 : 1));
  return getOrThrow(await env.joinPath([await canonical(env, parent, context), name], context));
}
async function withFileMutationQueue(env, path, fn, context) {
  const key = await mutationKey(env, path, context);
  const previous = queues.get(key) ?? Promise.resolve();
  let release = () => {
  };
  const done = new Promise((resolve2) => {
    release = resolve2;
  });
  const tail = previous.then(() => done);
  queues.set(key, tail);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (queues.get(key) === tail)
      queues.delete(key);
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/path-utils.js
var UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
var NARROW_NO_BREAK_SPACE = "\u202F";
function normalizeToolPath(path) {
  const normalized = path.replace(UNICODE_SPACES, " ");
  return normalized.startsWith("@") ? normalized.slice(1) : normalized;
}
async function resolveToolPath(env, path, context) {
  return getOrThrow(await env.absolutePath(normalizeToolPath(path), context));
}
async function resolveReadToolPath(env, path, context) {
  const resolved = await resolveToolPath(env, path, context);
  const variants = [
    resolved,
    resolved.replace(/ (AM|PM)\./gi, `${NARROW_NO_BREAK_SPACE}$1.`),
    resolved.normalize("NFD"),
    resolved.replace(/'/g, "\u2019"),
    resolved.normalize("NFD").replace(/'/g, "\u2019")
  ];
  for (const variant of new Set(variants)) {
    if (getOrThrow(await env.exists(variant, context)))
      return variant;
  }
  return resolved;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/edit.js
var replaceEditSchema = obj({
  oldText: str({
    description: "Exact text for one targeted replacement. It must be unique in the original file and must not overlap with any other edits[].oldText in the same call."
  }),
  newText: str({ description: "Replacement text for this targeted edit." })
}, { open: true });
var editSchema = obj({
  path: str({ description: "Path to the file to edit (relative or absolute)" }),
  edits: arr(replaceEditSchema, {
    description: "One or more targeted replacements. Each edit is matched against the original file, not incrementally. Do not include overlapping or nested edits. If two changes touch the same block or nearby lines, merge them into one edit instead."
  })
}, { open: true });
function isSingleEditInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return false;
  const edit = value;
  return typeof edit.oldText === "string" && typeof edit.newText === "string";
}
function prepareEditArguments(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    return input;
  const args = { ...input };
  if (typeof args.edits === "string") {
    try {
      const parsed = JSON.parse(args.edits);
      if (Array.isArray(parsed)) {
        args.edits = parsed;
      } else if (isSingleEditInput(parsed)) {
        args.edits = [parsed];
      }
    } catch {
    }
  } else if (isSingleEditInput(args.edits)) {
    args.edits = [args.edits];
  }
  const legacy = args;
  if (typeof legacy.oldText !== "string" || typeof legacy.newText !== "string")
    return legacy;
  const edits = Array.isArray(legacy.edits) ? [...legacy.edits] : [];
  edits.push({ oldText: legacy.oldText, newText: legacy.newText });
  const { oldText: _oldText, newText: _newText, ...rest } = legacy;
  return { ...rest, edits };
}
function validateEditInput(input) {
  if (!Array.isArray(input.edits) || input.edits.length === 0) {
    throw new Error("Edit tool input is invalid. edits must contain at least one replacement.");
  }
  return { path: input.path, edits: input.edits };
}
function editAccessError(path, error) {
  return new Error(`Could not edit file: ${path}. Error code: ${error.code}.`, { cause: error });
}
function createEditTool() {
  return defineTool({
    name: "edit",
    description: "Edit a single file using exact text replacement. Every edits[].oldText must match a unique, non-overlapping region of the original file. If two changes affect the same block or nearby lines, merge them into one edit instead of emitting overlapping edits. Do not include large unchanged regions just to connect distant changes.",
    parameters: editSchema,
    prepareArguments: prepareEditArguments,
    async execute(args, api, context) {
      const { path, edits } = validateEditInput(args);
      const env = requireEnv(api);
      const absolutePath = await resolveToolPath(env, path, context);
      return withFileMutationQueue(env, absolutePath, async () => {
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        const info = await env.fileInfo(absolutePath, context);
        if (!info.ok)
          throw editAccessError(path, info.error);
        if (info.value.kind !== "file" && info.value.kind !== "symlink") {
          throw new Error(`Could not edit file: ${path}. Path is not a file.`);
        }
        const readResult = await env.readTextFile(absolutePath, context);
        if (!readResult.ok)
          throw editAccessError(path, readResult.error);
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        const { bom, text: content } = stripBom(readResult.value);
        const originalEnding = detectLineEnding(content);
        const normalizedContent = normalizeToLF(content);
        const { baseContent, newContent } = applyEditsToNormalizedContent(normalizedContent, edits, path);
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        const finalContent = bom + restoreLineEndings(newContent, originalEnding);
        const writeResult = await env.writeFile(absolutePath, finalContent, context);
        if (!writeResult.ok)
          throw editAccessError(path, writeResult.error);
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        const diffResult = generateDiffString(baseContent, newContent);
        const details = {
          diff: diffResult.diff,
          patch: generateUnifiedPatch(path, baseContent, newContent),
          ...diffResult.firstChangedLine === void 0 ? {} : { firstChangedLine: diffResult.firstChangedLine }
        };
        return {
          output: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
          details
        };
      }, context);
    }
  });
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/image.js
var PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
var HEADER_BYTES = 32;
var BLOCK_BYTES = 64 * 1024;
async function detectSupportedImageMimeTypeOf(source) {
  const header = await source.read(0, HEADER_BYTES);
  if (!startsWith(header, PNG_SIGNATURE))
    return detectSupportedImageMimeType(header);
  return isPng(header) && !await isAnimatedPngOf(source) ? "image/png" : void 0;
}
async function isAnimatedPngOf(source) {
  let block = new Uint8Array(0);
  let blockStart = 0;
  const bytesAt = async (offset2, length) => {
    if (offset2 < blockStart || offset2 + length > blockStart + block.length) {
      blockStart = offset2;
      block = await source.read(offset2, BLOCK_BYTES);
    }
    return block.subarray(offset2 - blockStart, offset2 - blockStart + length);
  };
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= source.size) {
    const chunkHeader = await bytesAt(offset, 8);
    const chunkLength = readUint32BE(chunkHeader, 0);
    if (startsWithAscii(chunkHeader, 4, "acTL"))
      return true;
    if (startsWithAscii(chunkHeader, 4, "IDAT"))
      return false;
    const nextOffset = offset + 8 + chunkLength + 4;
    if (nextOffset <= offset || nextOffset > source.size)
      return false;
    offset = nextOffset;
  }
  return false;
}
function detectSupportedImageMimeType(buffer) {
  if (startsWith(buffer, [255, 216, 255]))
    return buffer[3] === 247 ? void 0 : "image/jpeg";
  if (startsWith(buffer, PNG_SIGNATURE))
    return isPng(buffer) && !isAnimatedPng(buffer) ? "image/png" : void 0;
  if (startsWithAscii(buffer, 0, "GIF87a") || startsWithAscii(buffer, 0, "GIF89a"))
    return "image/gif";
  if (startsWithAscii(buffer, 0, "RIFF") && startsWithAscii(buffer, 8, "WEBP"))
    return "image/webp";
  if (startsWithAscii(buffer, 0, "BM") && isBmp(buffer))
    return "image/bmp";
  return void 0;
}
function isPng(buffer) {
  return buffer.length >= 16 && readUint32BE(buffer, PNG_SIGNATURE.length) === 13 && startsWithAscii(buffer, 12, "IHDR");
}
function isAnimatedPng(buffer) {
  let offset = PNG_SIGNATURE.length;
  while (offset + 8 <= buffer.length) {
    const chunkLength = readUint32BE(buffer, offset);
    const chunkTypeOffset = offset + 4;
    if (startsWithAscii(buffer, chunkTypeOffset, "acTL"))
      return true;
    if (startsWithAscii(buffer, chunkTypeOffset, "IDAT"))
      return false;
    const nextOffset = offset + 8 + chunkLength + 4;
    if (nextOffset <= offset || nextOffset > buffer.length)
      return false;
    offset = nextOffset;
  }
  return false;
}
function imageDimensions(bytes2, mimeType) {
  switch (mimeType) {
    case "image/png":
      return bytes2.length < 24 ? void 0 : { width: readUint32BE(bytes2, 16), height: readUint32BE(bytes2, 20) };
    case "image/gif":
      return bytes2.length < 10 ? void 0 : { width: readUint16LE(bytes2, 6), height: readUint16LE(bytes2, 8) };
    case "image/webp":
      if (bytes2.length < 30)
        return void 0;
      if (startsWithAscii(bytes2, 12, "VP8 "))
        return { width: readUint16LE(bytes2, 26) & 16383, height: readUint16LE(bytes2, 28) & 16383 };
      if (startsWithAscii(bytes2, 12, "VP8L")) {
        const bits = readUint32LE(bytes2, 21);
        return { width: (bits & 16383) + 1, height: (bits >>> 14 & 16383) + 1 };
      }
      if (startsWithAscii(bytes2, 12, "VP8X")) {
        const uint24 = (offset) => readUint16LE(bytes2, offset) + ((bytes2[offset + 2] ?? 0) << 16);
        return { width: uint24(24) + 1, height: uint24(27) + 1 };
      }
      return void 0;
    case "image/jpeg":
      for (let offset = 2; offset + 9 <= bytes2.length; ) {
        if (bytes2[offset] !== 255)
          return void 0;
        const marker = bytes2[offset + 1];
        if (marker === 255) {
          offset++;
          continue;
        }
        if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) {
          return { width: readUint16BE(bytes2, offset + 7), height: readUint16BE(bytes2, offset + 5) };
        }
        offset += 2 + readUint16BE(bytes2, offset + 2);
      }
      return void 0;
    default:
      return void 0;
  }
}
function isBmp(buffer) {
  if (buffer.length < 26)
    return false;
  const declaredFileSize = readUint32LE(buffer, 2);
  const pixelDataOffset = readUint32LE(buffer, 10);
  const dibHeaderSize = readUint32LE(buffer, 14);
  if (declaredFileSize !== 0 && declaredFileSize < 26)
    return false;
  if (pixelDataOffset < 14 + dibHeaderSize)
    return false;
  if (declaredFileSize !== 0 && pixelDataOffset >= declaredFileSize)
    return false;
  let colorPlanes;
  let bitsPerPixel;
  if (dibHeaderSize === 12) {
    colorPlanes = readUint16LE(buffer, 22);
    bitsPerPixel = readUint16LE(buffer, 24);
  } else if (dibHeaderSize >= 40 && dibHeaderSize <= 124) {
    if (buffer.length < 30)
      return false;
    colorPlanes = readUint16LE(buffer, 26);
    bitsPerPixel = readUint16LE(buffer, 28);
  } else {
    return false;
  }
  return colorPlanes === 1 && [1, 4, 8, 16, 24, 32].includes(bitsPerPixel);
}
function readUint16LE(buffer, offset) {
  return (buffer[offset] ?? 0) + ((buffer[offset + 1] ?? 0) << 8);
}
function readUint16BE(buffer, offset) {
  return ((buffer[offset] ?? 0) << 8) + (buffer[offset + 1] ?? 0);
}
function readUint32BE(buffer, offset) {
  return (buffer[offset] ?? 0) * 16777216 + ((buffer[offset + 1] ?? 0) << 16) + ((buffer[offset + 2] ?? 0) << 8) + (buffer[offset + 3] ?? 0);
}
function readUint32LE(buffer, offset) {
  return (buffer[offset] ?? 0) + ((buffer[offset + 1] ?? 0) << 8) + ((buffer[offset + 2] ?? 0) << 16) + (buffer[offset + 3] ?? 0) * 16777216;
}
function startsWith(buffer, bytes2) {
  if (buffer.length < bytes2.length)
    return false;
  return bytes2.every((byte, index) => buffer[index] === byte);
}
function startsWithAscii(buffer, offset, text) {
  if (buffer.length < offset + text.length)
    return false;
  for (let index = 0; index < text.length; index++) {
    if (buffer[offset + index] !== text.charCodeAt(index))
      return false;
  }
  return true;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/image-processor.js
var DEFAULT_IMAGE_LIMITS = { maxWidth: 2e3, maxHeight: 2e3, maxBytes: 4.5 * 1024 * 1024 };
function imageLimits(model) {
  const resize = model?.inputLimits?.images?.resize;
  return {
    maxWidth: resize?.maxWidth ?? DEFAULT_IMAGE_LIMITS.maxWidth,
    maxHeight: resize?.maxHeight ?? DEFAULT_IMAGE_LIMITS.maxHeight,
    maxBytes: resize?.maxBytes ?? DEFAULT_IMAGE_LIMITS.maxBytes
  };
}
function preparedNotes(image) {
  const notes = [];
  if (image.convertedFrom !== void 0)
    notes.push(`Converted from ${image.convertedFrom} to ${image.mimeType}.`);
  if (image.resized !== void 0) {
    const { from, to } = image.resized;
    const scale = (from.width / to.width).toFixed(2);
    notes.push(`Resized from ${from.width}x${from.height} to ${to.width}x${to.height}. Multiply coordinates by ${scale} to map them to the original.`);
  }
  return notes;
}
var INLINE_IMAGE_TYPES = /* @__PURE__ */ new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
function toBase64(bytes2) {
  const parts = [];
  for (let i = 0; i < bytes2.length; i += 8192) {
    parts.push(String.fromCharCode.apply(null, bytes2.subarray(i, i + 8192)));
  }
  return btoa(parts.join(""));
}
function base64Length(byteLength) {
  return Math.ceil(byteLength / 3) * 4;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/read.js
var readSchema = obj({
  path: str({ description: "Path to the file to read (relative or absolute)" }),
  offset: opt(num({ description: "Line number to start reading from (1-indexed)" })),
  limit: opt(num({ description: "Maximum number of lines to read" }))
}, { open: true });
var readStructuredOutputSchema = union([
  str(),
  obj({ type: lit("image"), data: str(), mimeType: str() }, { open: true })
]);
var READ_CHUNK = 64 * 1024;
function sliceIndex(value) {
  return Number.isNaN(value) ? 0 : Math.trunc(value);
}
async function readHead(reader, start, end, skipBom, context) {
  const decoder2 = rangeDecoder();
  let text = "";
  let newlines = 0;
  for (let position = skipBom && start === 0 ? 3 : start; position < end; ) {
    const bytes2 = getOrThrow(await reader.read(position, Math.min(READ_CHUNK, end - position), context));
    if (bytes2.length === 0)
      break;
    position += bytes2.length;
    const decoded = decoder2.decode(bytes2, { stream: true });
    text += decoded;
    for (let index = decoded.indexOf("\n"); index !== -1; index = decoded.indexOf("\n", index + 1))
      newlines++;
    if (newlines >= DEFAULT_MAX_LINES || utf8ByteLength(text) > DEFAULT_MAX_BYTES + 1)
      return text;
  }
  return text + decoder2.decode();
}
function createReadTool(options = {}) {
  const formats2 = options.images === void 0 ? "jpg, png, gif, webp" : "jpg, png, gif, webp, bmp";
  return defineTool({
    name: "read",
    description: `Read the contents of a file. Supports text files and images (${formats2}). Images are sent as attachments. For text files, output is truncated to ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). Use offset/limit for large files. When you need the full file, continue with offset until complete.`,
    parameters: readSchema,
    structuredOutputSchema: readStructuredOutputSchema,
    async execute(args, api, context) {
      const { path, offset, limit } = args;
      const env = requireEnv(api);
      const absolutePath = await resolveReadToolPath(env, path, context);
      const reader = getOrThrow(await env.openBinaryReader(absolutePath, void 0, context));
      try {
        for (let attempt = 0; ; attempt++) {
          const before = getOrThrow(await reader.info(context));
          const mimeType = await detectSupportedImageMimeTypeOf({
            size: before.size,
            read: async (position, length) => getOrThrow(await reader.read(position, length, context))
          });
          const result = mimeType === void 0 ? await readText(reader, path, offset, limit, context) : await readImage(reader, before, path, mimeType, options.images, await imageModel(api, context), context);
          const after = getOrThrow(await reader.info(context));
          const unchanged = after.size === before.size && after.mtimeMs === before.mtimeMs;
          if (unchanged || mimeType === void 0 && after.size > before.size)
            return result;
          if (attempt === 1)
            throw new Error(`${path} changed while it was read`);
        }
      } finally {
        await reader.close(context);
      }
    }
  });
}
async function readImage(reader, info, path, mimeType, processor, { limits, imageUnsupportedByModel }, context) {
  let image;
  const notes = [];
  if (processor !== void 0) {
    const bytes2 = getOrThrow(await reader.read(0, info.size, context));
    const prepared = await processor.prepare(bytes2, mimeType, limits);
    if (prepared === void 0)
      return imageError(`${path} is an image (${mimeType}) that cannot be prepared for the model`);
    image = prepared;
    notes.push(...preparedNotes(prepared));
  } else {
    if (!INLINE_IMAGE_TYPES.has(mimeType)) {
      return imageError(`${path} is an image (${mimeType}) that needs converting, and no image processor is configured`);
    }
    const unshrinkable = "and no image processor is configured to shrink it";
    if (base64Length(info.size) > limits.maxBytes) {
      return imageError(`${path} is an image (${mimeType}) of ${formatSize(info.size)}, too large to send, ${unshrinkable}`);
    }
    const bytes2 = getOrThrow(await reader.read(0, info.size, context));
    const size = imageDimensions(bytes2, mimeType);
    if (size === void 0)
      return imageError(`${path} is an image (${mimeType}) whose size cannot be read`);
    if (size.width > limits.maxWidth || size.height > limits.maxHeight) {
      return imageError(`${path} is an image (${mimeType}) of ${size.width}x${size.height}, larger than ${limits.maxWidth}x${limits.maxHeight}, ${unshrinkable}`);
    }
    image = { data: toBase64(bytes2), mimeType };
  }
  const diagnostics = [
    { severity: "info", code: "image", message: [`Read image file [${image.mimeType}].`, ...notes].join(" ") }
  ];
  const block = { type: "image", data: image.data, mimeType: image.mimeType };
  return {
    output: [block],
    structuredOutput: block,
    ...imageUnsupportedByModel === void 0 ? {} : { details: { imageUnsupportedByModel } },
    diagnostics
  };
}
async function imageModel(api, context) {
  const ref = (await api.agent(context)).model;
  const model = ref === void 0 ? void 0 : api.models.getModel(ref.provider, ref.modelId);
  return {
    ...model === void 0 || model.input.includes("image") ? {} : { imageUnsupportedByModel: model.id },
    limits: imageLimits(model)
  };
}
function imageError(message) {
  return { output: [], isError: true, diagnostics: [{ severity: "error", code: "unsupported_image", message }] };
}
async function readText(reader, path, offset, limit, context) {
  const startLine = offset ? Math.max(0, offset - 1) : 0;
  const startLineDisplay = startLine + 1;
  const sliceStart = sliceIndex(startLine);
  const scanStart = Number.isSafeInteger(sliceStart) ? sliceStart : 0;
  const requestedEnd = limit === void 0 ? void 0 : Math.max(scanStart + 1, sliceIndex(startLine + limit));
  const scanEnd = requestedEnd !== void 0 && Number.isSafeInteger(requestedEnd) ? requestedEnd : void 0;
  const scanOf = async (endLine) => getOrThrow(await reader.scanLines({ startLine: scanStart, ...endLine === void 0 ? {} : { endLine } }, context));
  let scan = await scanOf(scanEnd);
  const totalFileLines = scan.newlines + 1;
  if (startLine >= totalFileLines) {
    throw new Error(`Offset ${offset} is beyond end of file (${totalFileLines} lines total)`);
  }
  let userLimitedLines;
  let selectedLineCount = totalFileLines - sliceStart;
  if (limit !== void 0) {
    const endLine = Math.min(startLine + limit, totalFileLines);
    userLimitedLines = endLine - startLine;
    const relativeEnd = sliceIndex(endLine);
    const sliceEnd = relativeEnd < 0 ? Math.max(totalFileLines + relativeEnd, 0) : relativeEnd;
    selectedLineCount = Math.max(0, sliceEnd - sliceStart);
    if (selectedLineCount > 0 && relativeEnd < 0)
      scan = await scanOf(sliceEnd);
  }
  const empty = selectedLineCount === 0;
  const endsWithNewline = !empty && scan.lastLineStart === scan.end && scan.lastLineStart > scan.start;
  const totals = {
    lines: empty || scan.selectedBytes === 0 ? 0 : selectedLineCount - (endsWithNewline ? 1 : 0),
    bytes: empty ? 0 : scan.selectedBytes
  };
  const firstBytes = getOrThrow(await reader.read(0, 3, context));
  const head = empty ? "" : await readHead(reader, scan.start, scan.end, startsWithBom(firstBytes), context);
  const { content: headText, ...truncation } = truncateHeadOf(head, totals);
  const diagnostics = [];
  let outputText = headText;
  let details;
  if (truncation.firstLineExceedsLimit) {
    const integral = Number.isInteger(startLine);
    const lineBytes = new TextEncoder().encode(integral ? head.split("\n")[0] ?? "" : "");
    const lineSize = integral ? scan.firstLineBytes : 0;
    const end = characterEnd(lineBytes, DEFAULT_MAX_BYTES);
    outputText = new TextDecoder().decode(lineBytes.subarray(0, end));
    diagnostics.push({
      severity: "warn",
      code: "truncated",
      message: `Line ${startLineDisplay} is ${formatSize(lineSize)}, exceeds the ${formatSize(DEFAULT_MAX_BYTES)} limit; showing its first ${formatSize(end)}. Use bash: sed -n '${startLineDisplay}p' ${path} | tail -c +${end + 1}`
    });
    details = { truncation: { ...truncation, outputBytes: end, outputLines: 1 } };
  } else if (truncation.truncated) {
    const endLineDisplay = startLineDisplay + truncation.outputLines - 1;
    const nextOffset = endLineDisplay + 1;
    const limitText = truncation.truncatedBy === "lines" ? "" : ` (${formatSize(DEFAULT_MAX_BYTES)} limit)`;
    diagnostics.push({
      severity: "info",
      code: "truncated",
      message: `Showing lines ${startLineDisplay}-${endLineDisplay} of ${totalFileLines}${limitText}. Use offset=${nextOffset} to continue.`
    });
    details = { truncation };
  } else if (userLimitedLines !== void 0 && startLine + userLimitedLines < totalFileLines) {
    const remaining = totalFileLines - (startLine + userLimitedLines);
    const nextOffset = startLine + userLimitedLines + 1;
    diagnostics.push({
      severity: "info",
      message: `${remaining} more lines in file. Use offset=${nextOffset} to continue.`
    });
  }
  return {
    output: outputText === "" ? [] : [{ type: "text", text: outputText }],
    structuredOutput: outputText,
    ...details === void 0 ? {} : { details },
    diagnostics
  };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/write.js
var writeSchema = obj({
  path: str({ description: "Path to the file to write (relative or absolute)" }),
  content: str({ description: "Content to write to the file" })
}, { open: true });
function createWriteTool() {
  return defineTool({
    name: "write",
    description: "Write content to a file. Creates the file if it doesn't exist, overwrites if it does. Automatically creates parent directories.",
    parameters: writeSchema,
    async execute(args, api, context) {
      const { path, content } = args;
      const env = requireEnv(api);
      const absolutePath = await resolveToolPath(env, path, context);
      return withFileMutationQueue(env, absolutePath, async () => {
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        getOrThrow(await env.writeFile(absolutePath, content, context));
        if (context.abortSignal?.aborted)
          throw new Error("Operation aborted");
        return { output: [{ type: "text", text: `Successfully wrote to ${path}` }] };
      }, context);
    }
  });
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tools/index.js
function createCodingTools(options = {}) {
  return defineExtension({
    name: "coding-tools",
    tools: [createReadTool(options), createWriteTool(), createEditTool(), createBashTool()]
  });
}
var CodingTools = createCodingTools();

// ../../packs/proactive-ops/backend/proactive.ts
import { EventEmitter } from "node:events";

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-telemetry/dist/noop.js
async function startNoopSpan(_options, callback) {
  return callback(noopTelemetrySpan);
}
var noopCounter = Object.freeze({ add: () => {
} });
var noopUpDownCounter = Object.freeze({ add: () => {
} });
var noopHistogram = Object.freeze({ record: () => {
} });
var NOOP_TELEMETRY_METRICS = Object.freeze({
  counter: () => noopCounter,
  upDownCounter: () => noopUpDownCounter,
  histogram: () => noopHistogram
});
var NOOP_TELEMETRY_PROPAGATION = Object.freeze({
  inject: () => void 0,
  extract: () => NOOP_TELEMETRY_CONTEXT
});
var noopTelemetrySpan = {
  metrics: NOOP_TELEMETRY_METRICS,
  propagation: NOOP_TELEMETRY_PROPAGATION,
  startSpan: startNoopSpan,
  addLink: () => {
  },
  addEvent: () => {
  },
  setAttributes: () => {
  },
  setStatus: () => {
  }
};
Object.freeze(noopTelemetrySpan);
var NOOP_TELEMETRY_CONTEXT = noopTelemetrySpan;

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-telemetry/dist/memory.js
var anchor = performance.timeOrigin;

// ../../packs/proactive-ops/node_modules/@earendil-works/chord/dist/context/index.js
var ABORT_SIGNAL_CONTEXT_KEY = Object.freeze({
  token: /* @__PURE__ */ Symbol("chord.abortSignal")
});
var TELEMETRY_CONTEXT_KEY = Object.freeze({
  token: /* @__PURE__ */ Symbol("chord.telemetry")
});
var BaseContext = class {
  get abortSignal() {
    return this.value(ABORT_SIGNAL_CONTEXT_KEY);
  }
  get telemetry() {
    return this.value(TELEMETRY_CONTEXT_KEY) ?? NOOP_TELEMETRY_CONTEXT;
  }
};
var EmptyContext = class extends BaseContext {
  #name;
  constructor(name) {
    super();
    this.#name = name;
  }
  value(_key) {
    return void 0;
  }
  toString() {
    return this.#name;
  }
};
var ContextValue = class extends BaseContext {
  #parent;
  #key;
  #value;
  constructor(parent, key, value) {
    super();
    this.#parent = parent;
    this.#key = key;
    this.#value = value;
  }
  value(key) {
    if (key.token === this.#key.token)
      return this.#value;
    return this.#parent.value(key);
  }
  toString() {
    return `${this.#parent}.WithValue(${this.#key.token.description ?? "anonymous"})`;
  }
};
var BACKGROUND_CONTEXT = new EmptyContext("[Context BACKGROUND_CONTEXT]");
var TODO_CONTEXT = new EmptyContext("[Context TODO_CONTEXT]");
function withContextValue(key, value, parent) {
  return new ContextValue(parent, key, value);
}
function withAbortSignal(signal, context) {
  const parentSignal = context.abortSignal;
  const combined = parentSignal === void 0 ? signal : AbortSignal.any([parentSignal, signal]);
  return withContextValue(ABORT_SIGNAL_CONTEXT_KEY, combined, context);
}
function withoutAbortSignal(context) {
  return withContextValue(ABORT_SIGNAL_CONTEXT_KEY, void 0, context);
}
function awaitWithContext(promise, context) {
  const signal = context.abortSignal;
  if (signal === void 0)
    return promise;
  if (signal.aborted) {
    void promise.catch(() => {
    });
    return Promise.reject(abortError(signal));
  }
  return new Promise((resolve2, reject2) => {
    const onAbort = () => reject2(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then((value) => {
      signal.removeEventListener("abort", onAbort);
      resolve2(value);
    }, (error) => {
      signal.removeEventListener("abort", onAbort);
      reject2(error);
    });
  });
}
function abortError(signal) {
  const reason = signal.reason;
  return reason instanceof Error ? reason : new DOMException("The operation was aborted", "AbortError");
}

// ../../packs/proactive-ops/backend/proactive.ts
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import { mkdirSync as mkdirSync3 } from "node:fs";
import { join as join3 } from "node:path";

// ../../packs/proactive-ops/backend/jev.ts
var RETRY = /* @__PURE__ */ new Set([429, 502, 503, 529]);
async function askJev(state, questions, signal, resolveCredential) {
  const typesafeKey = process.env.TYPESAFE_API_KEY || await resolveCredential?.("typesafe");
  const openrouterKey = process.env.OPENROUTER_API_KEY || await resolveCredential?.("openrouter");
  const [endpoint, key, model] = typesafeKey ? ["https://api.typesafe.ai/v1/systemone", typesafeKey, "jev-latest"] : openrouterKey ? ["https://openrouter.ai/api/alpha/decisions", openrouterKey, "~typesafe/jev-latest"] : [];
  if (!endpoint) throw Error("Jev needs a TypeSafe/OpenRouter API key or provider credential");
  const body = JSON.stringify({ model, state, questions });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15e3)]) : AbortSignal.timeout(15e3),
      redirect: "error"
    });
    if (RETRY.has(res.status) && attempt < 3) {
      await res.body?.cancel();
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
      continue;
    }
    if (!res.ok) throw Error(`Jev HTTP ${res.status}`);
    const data = await res.json();
    for (const [id, q] of Object.entries(questions))
      if (data.answers?.[id]?.type !== q.type) throw Error(`Jev answer missing: ${id}`);
    return data.answers;
  }
}

// ../../packs/proactive-ops/backend/errors.ts
var STATUS = { invalid: 400, not_found: 404, conflict: 409, unavailable: 503 };
var ApiFault = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
  }
  code;
  status;
};
var invalid = (message) => new ApiFault("invalid", message);
var notFound = (message) => new ApiFault("not_found", message);

// ../../packs/proactive-ops/backend/migration.ts
import { backup, DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
async function migrateLegacyState(host) {
  mkdirSync(host.dataDir, { recursive: true, mode: 448 });
  const source = join(host.legacyDataDir, "proactive-ops.sqlite");
  const target = join(host.dataDir, "proactive-ops.sqlite");
  const marker = join(host.dataDir, "legacy-migration.json");
  const legacyRoot = join(host.legacyDataDir, "proactive-ops");
  const privateRoot = join(host.dataDir, "proactive-ops");
  if (resolve(source) === resolve(target)) return { root: legacyRoot };
  let provenance;
  const persist = (value) => {
    writeFileSync(`${marker}.tmp`, JSON.stringify(value), { mode: 384 });
    renameSync(`${marker}.tmp`, marker);
  };
  if (existsSync(marker)) {
    const saved = JSON.parse(readFileSync(marker, "utf8"));
    if (saved.version !== 1 || saved.source !== source || typeof saved.legacyDatabase !== "boolean" || saved.phase !== "pending" && saved.phase !== "complete" || saved.root !== legacyRoot && saved.root !== privateRoot)
      throw Error("Invalid Proactive migration provenance; refusing to create a second instance");
    provenance = saved;
  } else {
    if (existsSync(source) && existsSync(target))
      throw Error("Both legacy and private Proactive databases exist; reconcile them before activation");
    const legacyDatabase = existsSync(source);
    provenance = { version: 1, source, root: existsSync(legacyRoot) ? legacyRoot : privateRoot, legacyDatabase, phase: legacyDatabase ? "pending" : "complete" };
    persist(provenance);
  }
  if (provenance.legacyDatabase && provenance.phase === "complete" && !existsSync(target))
    throw Error("The migrated Proactive database is missing; refusing to reimport stale legacy state");
  if (provenance.legacyDatabase && !existsSync(source) && !existsSync(target))
    throw Error("The migrated Proactive database is missing; refusing an empty replacement");
  if (provenance.root === legacyRoot && !existsSync(legacyRoot))
    throw Error("The legacy Proactive repository is missing; restore its original path before activation");
  if (existsSync(source) && !existsSync(target)) {
    const temporary = `${target}.migrating`;
    rmSync(temporary, { force: true });
    const db = new DatabaseSync(source, { readOnly: true });
    try {
      await backup(db, temporary);
    } finally {
      db.close();
    }
    renameSync(temporary, target);
  }
  if (provenance.phase === "pending") {
    provenance.phase = "complete";
    persist(provenance);
  }
  return { root: provenance.root };
}

// ../../packs/proactive-ops/backend/proactive-harness.ts
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync as existsSync2, mkdirSync as mkdirSync2, mkdtempSync, readFileSync as readFileSync2, rmSync as rmSync2, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join as join2 } from "node:path";

// ../../packs/proactive-ops/node_modules/@earendil-works/chord/dist/json.js
var DATA_DESCRIPTOR = {
  value: void 0,
  writable: true,
  enumerable: true,
  configurable: true
};
function copyJson(value, options) {
  return copy(value, void 0, options?.omitUndefinedProperties === true);
}
function copy(value, ancestors, omitUndefinedProperties) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return value;
  if (typeof value === "number") {
    if (Number.isFinite(value))
      return value;
    throw new TypeError("Value contains a non-finite number and is not strict JSON");
  }
  if (typeof value !== "object")
    throw new TypeError(`Value contains a non-JSON ${typeof value}; expected strict JSON`);
  const active = ancestors ?? /* @__PURE__ */ new Set();
  if (active.has(value))
    throw new TypeError("Value contains cycles and is not strict JSON");
  active.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype || Reflect.ownKeys(value).length !== value.length + 1) {
        throw new TypeError("Value must contain strict JSON dense plain arrays");
      }
      const result2 = new Array(value.length);
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (descriptor === void 0 || !descriptor.enumerable || !("value" in descriptor)) {
          throw new TypeError("Value must contain strict JSON enumerable indexed data properties");
        }
        defineData(result2, String(index), copy(descriptor.value, active, omitUndefinedProperties));
      }
      return result2;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError("Value must contain strict JSON plain objects or arrays");
    }
    const result = Object.create(prototype);
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === "symbol")
        throw new TypeError("Value contains a symbol key and is not strict JSON");
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor.enumerable || !("value" in descriptor)) {
        throw new TypeError("Value must contain strict JSON enumerable data properties");
      }
      if (descriptor.value === void 0 && omitUndefinedProperties)
        continue;
      defineData(result, key, copy(descriptor.value, active, omitUndefinedProperties));
    }
    return result;
  } finally {
    active.delete(value);
  }
}
function defineData(target, key, value) {
  DATA_DESCRIPTOR.value = value;
  Object.defineProperty(target, key, DATA_DESCRIPTOR);
  DATA_DESCRIPTOR.value = void 0;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/ids.js
function identityProblem(what, value) {
  if (value === "" && (what === "Request ID" || what === "Document key"))
    return `${what} must not be empty`;
  if (!value.isWellFormed() || value.includes("\0")) {
    return `${what} ${JSON.stringify(value)} contains a lone surrogate or NUL`;
  }
  return void 0;
}
function checkIdentity(what, value) {
  const problem = identityProblem(what, value);
  if (problem !== void 0)
    throw new TypeError(problem);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/documents.js
function defineDoc(definition) {
  validateDefinition(definition);
  return { definition };
}
function defineDocFamily(definition) {
  validateDefinition(definition);
  return { definition };
}
function validateDefinition(definition) {
  checkIdentity("Document kind", definition.kind);
  if (!Number.isSafeInteger(definition.version) || definition.version < 1) {
    throw new TypeError(`Document ${definition.kind} version must be a positive integer`);
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/entries.js
function defineEntry(kind) {
  if (typeof kind !== "string" || kind.length === 0)
    throw new TypeError("Entry kind must be a non-empty string");
  return {
    kind,
    is: (entry) => entry !== void 0 && entry.kind === kind
  };
}
var UserEntry = defineEntry("pi.user");
var AssistantEntry = defineEntry("pi.assistant");
var SystemEntry = defineEntry("pi.system");
var ToolResultEntry = defineEntry("pi.tool-result");
var ResetEntry = defineEntry("pi.reset");
var CompactionEntry = defineEntry("pi.compaction");

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/errors.js
function errorMessage(error) {
  if (error instanceof Error)
    return error.message;
  try {
    return String(error);
  } catch {
    return Object.prototype.toString.call(error);
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/chord/dist/delta/tracker.js
var NODE = /* @__PURE__ */ Symbol("chord.delta.overlay.node");
var RELEASED = {};
function appendText(draft, key, text) {
  const node = draft[NODE];
  if (node === void 0)
    throw new TypeError("appendText() needs a draft");
  assertWritable(node.context);
  const name = String(key);
  const current = Array.isArray(nodeBase(node)) || !objectHas(node, name) ? void 0 : objectValue(node, name);
  if (typeof current !== "string")
    throw new TypeError(`appendText() needs a string at ${JSON.stringify(name)}`);
  if (text.length === 0)
    return;
  const owned = ownedSlice(text, 0);
  const appended = node.appends?.get(name) ?? (hasObjectWrite(node, name) ? void 0 : "");
  setObjectWrite(node, name, current + owned);
  markDirty(node);
  if (appended !== void 0) {
    node.appends ??= /* @__PURE__ */ new Map();
    node.appends.set(name, appended + owned);
  }
}
function nodeBase(node) {
  return node.context.bases[node.baseIndex];
}
function nodeParent(node) {
  return node.parentIndex < 0 ? void 0 : node.context.nodes[node.parentIndex];
}
function storeValue(context, value) {
  if (!isContainer(value))
    return value;
  context.stored ??= [];
  const index = context.stored.length;
  context.stored.push(value);
  return { index };
}
function storedValue(context, reference) {
  return typeof reference === "object" && reference !== null ? context.stored[reference.index] : reference;
}
function replaceStoredValue(context, reference, value) {
  if (isContainer(value)) {
    if (typeof reference === "object" && reference !== null) {
      context.stored[reference.index] = value;
      return reference;
    }
    return storeValue(context, value);
  }
  if (typeof reference === "object" && reference !== null)
    context.stored[reference.index] = RELEASED;
  return value;
}
function isSettledContext(context) {
  return context.overlayReleased || context.status.value === "consumed" || context.status.value === "aborted" || context.status.value === "stale";
}
function assertReadable(context) {
  if (isSettledContext(context))
    throw new TypeError("Cannot use a settled overlay");
}
function assertWritable(context) {
  assertReadable(context);
  if (context.status.value !== "open")
    throw new TypeError("Prepared overlays are read-only");
}
function hasObjectWrite(node, key) {
  return node.writeKey === key || (node.writes?.has(key) ?? false);
}
function setObjectWrite(node, key, value) {
  if (node.writes !== void 0) {
    const reference = node.writes.get(key);
    node.writes.set(key, reference === void 0 ? storeValue(node.context, value) : replaceStoredValue(node.context, reference, value));
    return;
  }
  if (node.writeKey === void 0 || node.writeKey === key) {
    node.writeKey = key;
    node.writeValue = node.writeValue === void 0 ? storeValue(node.context, value) : replaceStoredValue(node.context, node.writeValue, value);
    return;
  }
  node.writes = /* @__PURE__ */ new Map();
  node.writes.set(node.writeKey, node.writeValue);
  node.writes.set(key, storeValue(node.context, value));
  node.writeKey = void 0;
  node.writeValue = void 0;
}
function isObjectDeleted(node, key) {
  return node.deleteKey === key || (node.deletes?.has(key) ?? false);
}
function objectHas(node, key) {
  if (isObjectDeleted(node, key))
    return false;
  return hasObjectWrite(node, key) || Object.hasOwn(nodeBase(node), key);
}
function objectValue(node, key) {
  if (node.writeKey === key)
    return storedValue(node.context, node.writeValue);
  const reference = node.writes?.get(key);
  if (reference !== void 0)
    return storedValue(node.context, reference);
  return nodeBase(node)[key];
}
function markDirty(node) {
  if (node.dirty)
    return;
  node.dirty = true;
  node.context.dirty.push(node);
  for (let parent = nodeParent(node); parent !== void 0; parent = nodeParent(parent))
    parent.subtreeDirty = true;
}
function isContainer(value) {
  return value !== null && typeof value === "object";
}

// ../../packs/proactive-ops/node_modules/@earendil-works/chord/dist/delta/index.js
function overlap(a, b, scan, probe = 64, maxCandidates = 8) {
  if (a.length === 0 || b.length === 0 || scan === 0)
    return 0;
  const tail = a.length > scan ? a.slice(a.length - scan) : a;
  for (const h of [Math.min(probe, b.length), 1]) {
    const head = b.slice(0, h);
    let tried = 0;
    for (let k = tail.indexOf(head); k !== -1; k = tail.indexOf(head, k + 1)) {
      if (++tried > maxCandidates)
        break;
      const n = tail.length - k;
      if (n <= b.length && tail.slice(k) === b.slice(0, n))
        return n;
    }
    if (h === 1)
      break;
  }
  return 0;
}
function ownedSlice(text, start, end = text.length) {
  return `${text.slice(start, end)} `.slice(0, -1);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/parks.js
function isPark(returned) {
  return returned.kind !== void 0;
}
var BASE_PARKS = /* @__PURE__ */ Symbol("pi.tool.baseParks");
var RESULT_FIELDS = ["output", "structuredOutput", "isError", "details", "diagnostics", "usage", "control"];
function parkError(tool, park2, api) {
  const kind = park2.kind;
  if (kind !== "sleep" && kind !== "wait")
    return `a park's kind is sleep or wait, not ${String(kind)}`;
  const field = RESULT_FIELDS.find((name) => name in park2);
  if (field !== void 0)
    return `a park has no result field, but this one has ${field}`;
  if (composites.has(tool) && api[BASE_PARKS]?.has(park2) !== true) {
    return "a wrapper returned a park its base did not return";
  }
  return void 0;
}
var composites = /* @__PURE__ */ new WeakSet();

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/agent.js
var AgentDoc = defineDoc({
  kind: "pi.agent",
  version: 1,
  scope: "conversation",
  history: "rewindable",
  fork: "asOf",
  initial: () => ({}),
  checkpointWhen: () => true
});
async function configure(tx, conversationId, change) {
  const state = await tx.doc(AgentDoc, conversationId);
  applyChange(state, change);
}
function applyChange(state, change) {
  const set = (key, value) => {
    if (value === void 0)
      return;
    if (value === null)
      delete state[key];
    else
      state[key] = value;
  };
  set("model", change.model === void 0 || change.model === null ? change.model : { ...change.model });
  set("thinkingLevel", change.thinkingLevel);
  const extensions = change.extensions;
  set("extensions", extensions === void 0 || extensions === null ? extensions : isList(extensions) ? names(extensions) : {
    ...extensions.add === void 0 ? {} : { add: names(extensions.add) },
    ...extensions.remove === void 0 ? {} : { remove: names(extensions.remove) }
  });
  const tools = change.tools;
  set("tools", tools === void 0 || tools === null ? tools : isList(tools) ? names(tools) : { remove: names(tools.remove) });
  const modelTools = change.modelTools;
  set("modelTools", modelTools === void 0 || modelTools === null ? modelTools : isList(modelTools) ? names(modelTools) : {
    ...modelTools.remove === void 0 ? {} : { remove: names(modelTools.remove) },
    ...modelTools.add === void 0 ? {} : { add: names(modelTools.add) }
  });
  set("instructions", change.instructions);
  set("cwd", change.cwd);
  const maxTurns = change.maxTurns;
  if (maxTurns !== void 0 && maxTurns !== null && !(Number.isSafeInteger(maxTurns) && maxTurns >= 1)) {
    throw new RangeError(`maxTurns must be an integer 1 or more, got ${String(maxTurns)}`);
  }
  set("maxTurns", maxTurns);
  const compaction = change.compaction;
  set("compaction", compaction === void 0 || compaction === null ? compaction : compactionSettings(compaction));
}
function compactionSettings(settings) {
  const { modelOverrides, ...policy } = settings;
  if (modelOverrides === void 0)
    return compactionFields(policy);
  const overrides = Object.entries(modelOverrides).map(([key, override]) => [key, compactionFields(override)]);
  return { ...compactionFields(policy), modelOverrides: Object.fromEntries(overrides) };
}
var TOKEN_FIELDS = ["reserveTokens", "keepRecentTokens", "backgroundTokens"];
function compactionFields(policy) {
  const fields = policy.enabled === void 0 ? {} : { enabled: policy.enabled };
  for (const key of TOKEN_FIELDS) {
    const value = policy[key];
    if (value === void 0)
      continue;
    if (!(Number.isSafeInteger(value) && value >= 0)) {
      throw new RangeError(`compaction.${key} must be an integer 0 or more, got ${String(value)}`);
    }
    fields[key] = value;
  }
  return fields;
}
function isList(value) {
  return Array.isArray(value);
}
function names(items) {
  return items.map((item) => item.name);
}
function toolExtension(agent, name) {
  let found;
  for (const extension of agent.extensions) {
    const provides = extension.tools?.some((tool) => tool.name === name) === true;
    const wraps = extension.wraps?.some((wrap) => wrap.kind === "tool" && wrap.tool === name) === true;
    if (provides || wraps)
      found = extension.name;
  }
  return found;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/tasks.js
function defineTask(definition) {
  checkIdentity("Task kind", definition.name);
  return { definition };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/json.js
function assignJson(target, key, value, plan) {
  if (plan?.kind === "keep")
    return;
  const slots = target;
  const current = key === "__proto__" && !Object.hasOwn(slots, key) ? void 0 : slots[key];
  const fields = plan?.kind === "fields" ? plan.fields : void 0;
  if (isRecord(current) && isRecord(value)) {
    for (const name of Object.keys(current))
      if (!Object.hasOwn(value, name))
        delete current[name];
    for (const [name, child] of Object.entries(value))
      assignJson(current, name, child, fields?.get(name));
    return;
  }
  if (Array.isArray(current) && Array.isArray(value) && current.length <= value.length) {
    const items = current;
    for (let index = 0; index < value.length; index++) {
      if (index < items.length)
        assignJson(items, index, value[index], fields?.get(index));
      else
        items.push(value[index]);
    }
    return;
  }
  if (plan?.kind === "append" && typeof current === "string" && typeof value === "string" && !Array.isArray(target) && current.length + plan.text.length === value.length) {
    appendText(target, String(key), plan.text);
    return;
  }
  if (current !== value)
    slots[key] = value;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/util.js
function optionalExtension(extension) {
  return extension === void 0 ? {} : { extension };
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/scheduler.js
var closeSignals = /* @__PURE__ */ new WeakMap();
function closeSignal(runtime) {
  return closeSignals.get(runtime);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/date.js
var DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
var DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
function IsLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
function IsDate(value) {
  const matches = DATE.exec(value);
  if (!matches)
    return false;
  const year = +matches[1];
  const month = +matches[2];
  const day = +matches[3];
  return month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 && IsLeapYear(year) ? 29 : DAYS[month]);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/time.js
var TIME = /^(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:([Zz])|([+-])(\d\d):(\d\d))?$/;
function IsTime(value, strictTimeZone = true) {
  const matches = TIME.exec(value);
  if (!matches)
    return false;
  if (strictTimeZone && !matches[4] && !matches[5])
    return false;
  const hr = +matches[1];
  const min = +matches[2];
  const sec = +matches[3];
  if (hr > 23 || min > 59 || sec > 60)
    return false;
  if (matches[5]) {
    const tzH2 = +matches[6];
    const tzM2 = +matches[7];
    if (tzH2 > 23 || tzM2 > 59)
      return false;
  }
  if (sec < 60)
    return true;
  const tzSign = matches[5] === "-" ? -1 : 1;
  const tzH = +(matches[6] || 0);
  const tzM = +(matches[7] || 0);
  const totalUtcMin = hr * 60 + min - tzSign * (tzH * 60 + tzM);
  return (totalUtcMin % 1440 + 1440) % 1440 === 1439;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/date_time.js
function IsDateTime(value) {
  const dateTime = value.split(/T/i);
  return dateTime.length === 2 && IsDate(dateTime[0]) && IsTime(dateTime[1]);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/duration.js
var Duration = /^P((\d+Y(\d+M(\d+D)?)?|\d+M(\d+D)?|\d+D)(T(\d+H(\d+M(\d+S)?)?|\d+M(\d+S)?|\d+S))?|T(\d+H(\d+M(\d+S)?)?|\d+M(\d+S)?|\d+S)|\d+W)$/;
function IsDuration(value) {
  return Duration.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/email.js
var Email = /^(?:[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*|"(?:[^"\\]|\\[\x20-\x7e])*")@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[(?:IPv6:[a-f0-9:]+|(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3})\])$/i;
function IsEmail(value) {
  return Email.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/pattern/pattern.js
var RE_RULE_HYPHEN_PLACEMENT = /^(?!-).*(?<!-)$/;
var RE_RULE_NOT_RESERVED_ACE = /^(?!..--)/;
var RE_ASCII_LDH = /^[a-zA-Z0-9-]*$/;
var RE_ASCII = new RegExp("^\\p{ASCII}*$", "u");
var RE_NON_ASCII = /[^\p{ASCII}]/u;
var RE_ASCII_DIGIT = /[0-9]/;
var RE_ARABIC_INDIC_DIGIT = /[\u{0660}-\u{0669}]/u;
var RE_EXT_ARABIC_INDIC_DIGIT = /[\u{06f0}-\u{06f9}]/u;
var RE_COMMON_SEPARATOR = /[\u{002e}\u{002c}\u{003a}\u{002f}]/u;
var RE_EUROPEAN_SEPARATOR = /[\u{002d}\u{002b}]/u;
var RE_MARK_NONSPACING = new RegExp("\\p{Mn}", "u");
var RE_MARK_SPACING_COMBINING = new RegExp("\\p{Mc}", "u");
var RE_MARK_ENCLOSING = new RegExp("\\p{Me}", "u");
var RE_COMBINING_MARK = /[\p{Mn}\p{Mc}\p{Me}]/u;
var RE_LETTER = new RegExp("\\p{L}", "u");
var RE_NUMBER_DECIMAL = new RegExp("\\p{Nd}", "u");
var RE_SCRIPT_GREEK = new RegExp("\\p{Script=Greek}", "u");
var RE_SCRIPT_HEBREW = new RegExp("\\p{Script=Hebrew}", "u");
var RE_SCRIPT_JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
var RE_SCRIPT_ARABIC_LETTER = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Mandaic}]/u;
var RE_VIRAMA = /[\u{094d}\u{09cd}\u{0a4d}\u{0acd}\u{0b4d}\u{0bcd}\u{0c4d}\u{0ccd}\u{0d3b}\u{0d3c}\u{0d4d}\u{0dca}\u{1b44}\u{1baa}\u{1bab}\u{a9c0}\u{11046}\u{1107f}\u{110b9}\u{11133}\u{11134}\u{111c0}\u{11235}\u{1134d}\u{11442}\u{114c2}\u{115bf}\u{1163f}\u{116b6}\u{11c3f}\u{11d44}\u{11d45}]/u;
var RE_RFC5892_DISALLOWED = /[\u{0640}\u{07fa}\u{302e}\u{302f}\u{3031}\u{3032}\u{3033}\u{3034}\u{3035}\u{303b}]/u;
var RE_CONTEXTO_EXCEPTIONS = /[\u{00b7}\u{0375}\u{05f3}\u{05f4}\u{200c}\u{200d}\u{30fb}]/u;
var RE_PVALID_EXCEPTIONS = /[\u{00df}\u{03c2}\u{06fd}\u{06fe}\u{0f0b}\u{3007}]/u;
var RE_EUROPEAN_NUMBER = new RegExp([RE_ASCII_DIGIT, RE_EXT_ARABIC_INDIC_DIGIT].map((regexp) => regexp.source).join("|"), "u");
var RE_PERMITTED_CATEGORY = new RegExp([
  RE_LETTER,
  RE_EUROPEAN_SEPARATOR,
  RE_COMMON_SEPARATOR,
  RE_NUMBER_DECIMAL,
  RE_MARK_NONSPACING,
  RE_MARK_SPACING_COMBINING,
  RE_CONTEXTO_EXCEPTIONS,
  RE_PVALID_EXCEPTIONS
].map((regexp) => regexp.source).join("|"), "u");

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/label/ascii.js
function IsAsciiLabel(value) {
  return RE_RULE_HYPHEN_PLACEMENT.test(value) && RE_RULE_NOT_RESERVED_ACE.test(value) && RE_ASCII_LDH.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/format/puny.js
var PUNYCODE_BASE = 36;
var PUNYCODE_TMIN = 1;
var PUNYCODE_TMAX = 26;
var PUNYCODE_SKEW = 38;
var PUNYCODE_DAMP = 700;
var PUNYCODE_INITIAL_BIAS = 72;
var PUNYCODE_INITIAL_N = 128;
function ThrowDontCare() {
  throw null;
}
function IsAcePrefixed(value) {
  return value.toLowerCase().startsWith("xn--");
}
function Adapt(delta, numPoints, firstTime) {
  delta = firstTime ? Math.floor(delta / PUNYCODE_DAMP) : delta >> 1;
  delta += Math.floor(delta / numPoints);
  let k = 0;
  while (delta > (PUNYCODE_BASE - PUNYCODE_TMIN) * PUNYCODE_TMAX >> 1) {
    delta = Math.floor(delta / (PUNYCODE_BASE - PUNYCODE_TMIN));
    k += PUNYCODE_BASE;
  }
  return k + Math.floor((PUNYCODE_BASE - PUNYCODE_TMIN + 1) * delta / (delta + PUNYCODE_SKEW));
}
function Decode(value) {
  const output = [];
  let n = PUNYCODE_INITIAL_N;
  let i = 0;
  let bias = PUNYCODE_INITIAL_BIAS;
  const delimIdx = value.lastIndexOf("-");
  if (delimIdx > 0) {
    for (let j = 0; j < delimIdx; j++) {
      const cp = value.charCodeAt(j);
      if (cp >= 128)
        ThrowDontCare();
      output.push(cp);
    }
  }
  let inIdx = delimIdx < 0 ? 0 : delimIdx + 1;
  while (inIdx < value.length) {
    const oldi = i;
    let w = 1;
    let k = PUNYCODE_BASE;
    while (true) {
      if (inIdx >= value.length)
        ThrowDontCare();
      const ch = value.charCodeAt(inIdx++);
      let digit;
      if (ch >= 97 && ch <= 122)
        digit = ch - 97;
      else if (ch >= 48 && ch <= 57)
        digit = ch - 48 + 26;
      else
        ThrowDontCare();
      i += digit * w;
      const t = k <= bias ? PUNYCODE_TMIN : k >= bias + PUNYCODE_TMAX ? PUNYCODE_TMAX : k - bias;
      if (digit < t)
        break;
      w *= PUNYCODE_BASE - t;
      k += PUNYCODE_BASE;
    }
    const outLen = output.length + 1;
    bias = Adapt(i - oldi, outLen, oldi === 0);
    n += Math.floor(i / outLen);
    i %= outLen;
    output.splice(i, 0, n);
    i++;
  }
  return String.fromCodePoint(...output);
}
function DigitToChar(digit) {
  return digit < 26 ? String.fromCharCode(digit + 97) : String.fromCharCode(digit - 26 + 48);
}
var RE_REPLACE_NON_ASCII = new RegExp(RE_NON_ASCII.source, "gu");
function Encode(input) {
  const basic = input.replace(RE_REPLACE_NON_ASCII, "");
  const basicLength = basic.length;
  const result = basicLength > 0 ? [basic, "-"] : [];
  const codePoints2 = Array.from(input, (char) => char.codePointAt(0));
  let n = PUNYCODE_INITIAL_N;
  let delta = 0;
  let bias = PUNYCODE_INITIAL_BIAS;
  let handledCPCount = basicLength;
  while (handledCPCount < codePoints2.length) {
    let m = Infinity;
    for (const cp of codePoints2) {
      if (cp >= n && cp < m)
        m = cp;
    }
    delta += (m - n) * (handledCPCount + 1);
    n = m;
    for (const cp of codePoints2) {
      if (cp < n)
        delta++;
      if (cp === n) {
        let q = delta;
        for (let k = PUNYCODE_BASE; ; k += PUNYCODE_BASE) {
          const t = k <= bias ? PUNYCODE_TMIN : k >= bias + PUNYCODE_TMAX ? PUNYCODE_TMAX : k - bias;
          if (q < t)
            break;
          const digit = t + (q - t) % (PUNYCODE_BASE - t);
          result.push(DigitToChar(digit));
          q = Math.floor((q - t) / (PUNYCODE_BASE - t));
        }
        result.push(DigitToChar(q));
        bias = Adapt(delta, handledCPCount + 1, handledCPCount === basicLength);
        delta = 0;
        handledCPCount++;
      }
    }
    delta++;
    n++;
  }
  return result.join("");
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/format/bidi.js
var RE_RTL_ALLOWED = /^(?:R|AL|AN|EN|ES|CS|ET|ON|BN|NSM)$/;
var RE_LTR_ALLOWED = /^(?:L|EN|ES|CS|ET|ON|BN|NSM)$/;
var RE_RTL_CLASSES = /^(?:R|AL|AN)$/;
function HasBidiChars(value) {
  if (IsAcePrefixed(value)) {
    try {
      return HasRightToLeftCharacters(Decode(value.slice(4).toLowerCase()));
    } catch {
      return false;
    }
  }
  return HasRightToLeftCharacters(value);
}
function GetBidiClass(codePoint) {
  const char = String.fromCodePoint(codePoint);
  return RE_EUROPEAN_NUMBER.test(char) ? "EN" : RE_ARABIC_INDIC_DIGIT.test(char) ? "AN" : (
    // Pattern.RE_EUROPEAN_SEPARATOR.test(char) ? 'ES' : // (no-spec-coverage)
    // Pattern.RE_COMMON_SEPARATOR.test(char) ? 'CS' : // (no-spec-coverage)
    RE_MARK_NONSPACING.test(char) ? "NSM" : RE_SCRIPT_HEBREW.test(char) ? "R" : RE_SCRIPT_ARABIC_LETTER.test(char) ? "AL" : RE_LETTER.test(char) ? "L" : "ON"
  );
}
function HasRightToLeftCharacters(value) {
  for (const ch of value)
    if (RE_RTL_CLASSES.test(GetBidiClass(ch.codePointAt(0))))
      return true;
  return false;
}
function SatisfiesBidiRule(value) {
  let isRtl = false;
  let allowed = RE_LTR_ALLOWED;
  let sawEN = false;
  let sawAN = false;
  let isFirst = true;
  for (const ch of value) {
    const bidiClass = GetBidiClass(ch.codePointAt(0));
    if (isFirst) {
      if (bidiClass !== "L" && bidiClass !== "R" && bidiClass !== "AL")
        return false;
      isRtl = bidiClass === "R" || bidiClass === "AL";
      allowed = isRtl ? RE_RTL_ALLOWED : RE_LTR_ALLOWED;
      isFirst = false;
    }
    if (!allowed.test(bidiClass))
      return false;
    if (bidiClass === "EN")
      sawEN = true;
    else if (bidiClass === "AN")
      sawAN = true;
  }
  if (isRtl && sawEN && sawAN)
    return false;
  return true;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/label/unicode.js
function ExceedsMaxALabelLength(value) {
  return RE_NON_ASCII.test(value) && Encode(value).length + 4 > 63;
}
function HasInvalidHyphens(chars) {
  if (chars[0] === "-" || chars[chars.length - 1] === "-")
    return true;
  return chars.slice(2).join("").startsWith("--");
}
function IsUnicodeLabel(value) {
  if (ExceedsMaxALabelLength(value))
    return false;
  if (HasRightToLeftCharacters(value) && !SatisfiesBidiRule(value))
    return false;
  const chars = [...value];
  const codePoints2 = chars.map((c) => c.codePointAt(0));
  const length = codePoints2.length;
  if (HasInvalidHyphens(chars))
    return false;
  if (RE_COMBINING_MARK.test(chars[0]))
    return false;
  let hasJapanese = false;
  for (let i = 0; i < length; i++) {
    const codePoint = codePoints2[i];
    const char = chars[i];
    if (RE_RFC5892_DISALLOWED.test(char))
      return false;
    if (!RE_PERMITTED_CATEGORY.test(char))
      return false;
    if (RE_SCRIPT_JAPANESE.test(char))
      hasJapanese = true;
    const prev = codePoints2[i - 1], next = codePoints2[i + 1];
    switch (codePoint) {
      case 183:
        if (prev !== 108 || next !== 108)
          return false;
        break;
      // MIDDLE DOT (Catalan)
      case 885:
        if (!next || !RE_SCRIPT_GREEK.test(chars[i + 1]))
          return false;
        break;
      // Greek KERAIA
      case 1523:
      case 1524:
        if (!prev || !RE_SCRIPT_HEBREW.test(chars[i - 1]))
          return false;
        break;
      // Hebrew GERESH
      case 8204:
        if (!prev || prev < 128 && !RE_VIRAMA.test(chars[i - 1]))
          return false;
        break;
      case 8205:
        if (!prev || !RE_VIRAMA.test(chars[i - 1]))
          return false;
        break;
      case 12539:
        break;
    }
  }
  if (value.includes("\u30FB") && !hasJapanese)
    return false;
  return true;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/label/puny.js
function IsPunyLabel(value) {
  if (!IsAcePrefixed(value))
    return false;
  try {
    const body = value.slice(4).toLowerCase();
    if (body.lastIndexOf("-") === 0)
      return false;
    const decoded = Decode(body);
    if (!RE_NON_ASCII.test(decoded))
      return false;
    return IsUnicodeLabel(decoded);
  } catch {
    return false;
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/hostname.js
function IsValidLabelLength(value) {
  return value.length > 0 && value.length <= 63;
}
function IsLabel(value) {
  return IsValidLabelLength(value) && (IsPunyLabel(value) || IsAsciiLabel(value));
}
function IsHostname(value) {
  if (value.length === 0 || value.length > 253)
    return false;
  if (value.charCodeAt(value.length - 1) === 46)
    return false;
  return value.split(".").every((label) => IsLabel(label));
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idna/idn-hostname.js
function IsValidLabelLength2(value) {
  return value.length > 0 && value.length <= 63;
}
function IsLabel2(value) {
  return IsValidLabelLength2(value) && (IsPunyLabel(value) || IsUnicodeLabel(value));
}
function NormalizeHostname(value) {
  return value.replace(/[\uff01-\uff5e]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 65248)).normalize("NFC").replace(/[\u00ad\u034f\u180b-\u180d\u200b\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu, "").replace(/[\u002E\u3002\uFF0E\uFF61]/g, ".");
}
function IsIdnHostname(value) {
  if (value.length === 0 || value.includes(" "))
    return false;
  const normalized = NormalizeHostname(value);
  if (normalized.length > 253)
    return false;
  const labels = normalized.split(".");
  const hasBidiChars = labels.some((label) => HasBidiChars(label));
  return labels.every((label) => IsLabel2(label) && (!hasBidiChars || SatisfiesBidiRule(label)));
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/hostname.js
function IsHostname2(value) {
  return IsHostname(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idn_email.js
var IdnEmail = /^(?:[A-Za-z0-9!#$%&'*+/=?^_`{|}~\u{0080}-\u{10FFFF}-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~\u{0080}-\u{10FFFF}-]+)*|"(?:[^"\\]|\\.)*")@[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62})(?<!-)(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62})(?<!-))*$/iu;
function IsIdnEmail(value) {
  return IdnEmail.test(value.normalize("NFC"));
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/idn_hostname.js
function IsIdnHostname2(value) {
  return IsIdnHostname(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/ipv4.js
var IPv4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
function IsIPv4(value) {
  return IPv4.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/ipv6.js
var IPv6 = /^(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:)?[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)$/i;
function IsIPv6(value) {
  return IPv6.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/iri.js
var IpvFutureMatchMaxLength = 2048;
var IpvFutureMatch = /\[[vV][0-9a-fA-F]+\.[^\]]+\]/;
var InvalidIriChars = /[\x00-\x20<>^`{|}\\]/;
var InvalidPercentEncoding = /%(?![0-9a-fA-F]{2})/;
function NarrowIpvFuture(value) {
  return value.length < IpvFutureMatchMaxLength ? value.replace(IpvFutureMatch, "[::1]") : value;
}
function IsIri(value) {
  if (InvalidIriChars.test(value))
    return false;
  if (InvalidPercentEncoding.test(value))
    return false;
  return URL.canParse(NarrowIpvFuture(value));
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/iri_reference.js
var InvalidIriChars2 = /[\x00-\x20\x7F\\]|%(?![0-9a-fA-F]{2})/;
var MalformedScheme = /^[a-zA-Z][a-zA-Z0-9+\-.]*\/\//;
function IsIriReference(value) {
  return !InvalidIriChars2.test(value) && !MalformedScheme.test(value) && URL.canParse(value, "http://example.com");
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/json_pointer.js
var JsonPointer = /^(?:\/(?:[^~/]|~0|~1)*)*$/;
function IsJsonPointer(value) {
  return JsonPointer.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/json_pointer_uri_fragment.js
var JsonPointerUriFragment = /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i;
function IsJsonPointerUriFragment(value) {
  return JsonPointerUriFragment.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/regex.js
function IsRegex(value) {
  try {
    new RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/relative_json_pointer.js
var RelativeJsonPointer = /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/;
function IsRelativeJsonPointer(value) {
  return RelativeJsonPointer.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/uri.js
var Uri = /^[a-z][a-z0-9+\-.]*:(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?(?:\?(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function IsUri(value) {
  return Uri.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/uri_reference.js
var UriReference = /^(?:[a-z][a-z0-9+\-.]*:(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?)(?:\?(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function IsUriReference(value) {
  return UriReference.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/uri_template.js
var UriTemplate = /^(?:(?:[^\x00-\x20"<>%\\^`{|}\x7f]|%[0-9a-f]{2})|\{[+#./;?&=,!@|]?(?:[a-z0-9_]|%[0-9a-f]{2})+(?:\.(?:[a-z0-9_]|%[0-9a-f]{2})+)*(?::[1-9]\d{0,3}|\*)?(?:,(?:[a-z0-9_]|%[0-9a-f]{2})+(?:\.(?:[a-z0-9_]|%[0-9a-f]{2})+)*(?::[1-9]\d{0,3}|\*)?)*\})*$/i;
function IsUriTemplate(value) {
  return UriTemplate.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/url.js
function IsUrl(value) {
  return URL.canParse(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/typebox/uuid.js
var Uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function IsUuid(value) {
  return Uuid.test(value);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-schema/dist/formats/index.js
var formats = Object.freeze({
  date: IsDate,
  "date-time": IsDateTime,
  duration: IsDuration,
  email: IsEmail,
  hostname: IsHostname2,
  "idn-email": IsIdnEmail,
  "idn-hostname": IsIdnHostname2,
  ipv4: IsIPv4,
  ipv6: IsIPv6,
  iri: IsIri,
  "iri-reference": IsIriReference,
  "json-pointer": IsJsonPointer,
  "json-pointer-uri-fragment": IsJsonPointerUriFragment,
  regex: IsRegex,
  "relative-json-pointer": IsRelativeJsonPointer,
  time: IsTime,
  uri: IsUri,
  "uri-reference": IsUriReference,
  "uri-template": IsUriTemplate,
  url: IsUrl,
  uuid: IsUuid
});

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-ai/dist/utils/validation.js
var validatorCache = /* @__PURE__ */ new WeakMap();
function getValidator(schema) {
  const cached = validatorCache.get(schema);
  if (cached) {
    return cached;
  }
  const validator = compile(schema, { formats, coerce: true, unresolvedRefs: "reject" });
  validatorCache.set(schema, validator);
  return validator;
}
function formatValidationPath(pointer2) {
  if (pointer2 === "")
    return "root";
  return pointer2.slice(1).split("/").map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~")).join(".");
}
function validateToolArguments(tool, toolCall) {
  if (toolCall.argumentsError) {
    throw new Error(`Invalid arguments for tool "${toolCall.name}": ${toolCall.argumentsError}`);
  }
  const result = getValidator(tool.parameters).parse(structuredClone(toolCall.arguments));
  if (result.ok) {
    return result.value;
  }
  const errors = result.errors.map((error) => `  - ${formatValidationPath(error.path)}: ${error.message}`).join("\n");
  const errorMessage2 = `Validation failed for tool "${toolCall.name}":
${errors}

Received arguments:
${JSON.stringify(toolCall.arguments, null, 2)}`;
  throw new Error(errorMessage2);
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/usage.js
var UsageDoc = defineDoc({
  kind: "pi.usage",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ models: {}, tools: {} }),
  checkpointWhen: () => true
});
async function recordUsage(tx, conversationId, bucket, key, usage) {
  const totals = (await tx.doc(UsageDoc, conversationId))[bucket];
  const total = Object.hasOwn(totals, key) ? totals[key] : void 0;
  if (total === void 0)
    totals[key] = copyJson(usage, { omitUndefinedProperties: true });
  else
    addUsage(total, usage);
}
function addUsage(total, usage) {
  total.input += usage.input;
  total.output += usage.output;
  total.cacheRead += usage.cacheRead;
  total.cacheWrite += usage.cacheWrite;
  total.totalTokens += usage.totalTokens;
  if (usage.cacheWrite1h !== void 0)
    total.cacheWrite1h = (total.cacheWrite1h ?? 0) + usage.cacheWrite1h;
  if (usage.reasoning !== void 0)
    total.reasoning = (total.reasoning ?? 0) + usage.reasoning;
  if (usage.imageOutput !== void 0)
    total.imageOutput = (total.imageOutput ?? 0) + usage.imageOutput;
  total.cost.input += usage.cost.input;
  total.cost.output += usage.cost.output;
  total.cost.cacheRead += usage.cost.cacheRead;
  total.cost.cacheWrite += usage.cost.cacheWrite;
  total.cost.total += usage.cost.total;
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/tool.js
var MADE_NESTED_CALLS = "pi.tool.madeNestedCalls";
var NestedCallDoc = defineDocFamily({
  kind: "pi.tool.nested-call",
  version: 1,
  scope: "task",
  family: true,
  initial: () => ({}),
  // The document retires with its task.
  checkpointWhen: () => false
});
var ToolTask = defineTask({
  name: "pi.tool",
  version: 4,
  initial: () => ({ phase: "call" }),
  // Version 1 had only model-issued calls, without `kind`; version 3 added `unoffered`, absent in version 2 inputs;
  // version 4 added `parked` and the optional fields of `execute`, absent in older checkpoints.
  migrate: (input, checkpoint, fromVersion) => ({
    input: fromVersion === 1 ? { kind: "model", ...input } : input,
    checkpoint
  }),
  phases: {
    call: async (task, runtime, context) => {
      const call = await readCall(runtime, task.input, context);
      if (cutOffTooOften(task, runtime))
        return endCutOff(runtime, task, call, context);
      const tool = isUnoffered(task.input) ? void 0 : await resolveTool(runtime, task.input, call.name, context);
      if (tool === void 0) {
        const error = harnessError("tool_unavailable", `Tool ${call.name} is not available`);
        return reject(runtime, task.input, call, void 0, error, context);
      }
      const prepared = prepare(tool, call.arguments);
      const checked = prepared.kind === "invalid" ? prepared : validate(tool, call, prepared.args);
      if (checked.kind === "invalid")
        return reject(runtime, task.input, call, tool, invalid2(checked.error), context);
      let args = checked.args;
      let block;
      let sleep;
      await runtime.hooks.each("beforeTool", async (hook2) => {
        if (block !== void 0 || sleep !== void 0)
          return;
        try {
          const decision = await hook2({ ...call, arguments: args }, runtime, context);
          if (decision?.block !== void 0)
            block = decision.block;
          else if (decision?.sleep !== void 0)
            sleep = decision.sleep;
          else if (decision?.arguments !== void 0)
            args = decision.arguments;
        } catch (error) {
          if (runtime.signal.aborted)
            throw error;
          block = errorMessage(error);
        }
      });
      if (block !== void 0) {
        const blocked = harnessError("blocked", `Tool call blocked: ${block}`);
        return reject(runtime, task.input, call, tool, blocked, context);
      }
      if (sleep !== void 0)
        return parkAtGate(runtime, task.input, call, tool, sleep, context);
      const validated = validate(tool, call, args);
      if (validated.kind === "invalid")
        return reject(runtime, task.input, call, tool, invalid2(validated.error), context);
      const final = copyJson(validated.args, { omitUndefinedProperties: true });
      await commitIntent(runtime, { phase: "execute", arguments: final, replay: tool.replay ?? "unsafe" }, context);
      await run(runtime, task.input, call, tool, final, {}, context);
    },
    /**
     * Woken from a park: resolve the tool again, record intent with the wake, and run `execute()` again. A tool that
     * no longer resolves cannot run or clean up; the call ends `failed`, so what it owns is aborted.
     */
    parked: async (task, runtime, context) => {
      const { arguments: args, checkpoint } = task.state.checkpoint;
      const wake = task.state.wake;
      const call = await readCall(runtime, task.input, context);
      if (cutOffTooOften(task, runtime))
        return endCutOff(runtime, task, call, context);
      const tool = await resolveTool(runtime, task.input, call.name, context);
      if (tool === void 0) {
        const message = `Tool ${call.name} is not available`;
        runtime.report(new Error(`${message}: its parked call ${call.id} cannot run again`));
        const ending = { status: "failed", message };
        return settleFromSlot(runtime, task.input, call, { tool }, ending, "tool_unavailable", message, context);
      }
      const intent = {
        phase: "execute",
        arguments: args,
        replay: tool.replay ?? "unsafe",
        ...wake === void 0 ? {} : { wake },
        ...checkpoint === void 0 ? {} : { checkpoint }
      };
      await commitIntent(runtime, intent, context);
      await run(runtime, task.input, call, tool, args, { wake, checkpoint }, context);
    },
    /** Recovery after intent: rerun only when the stored and the current policy both say `safe`. */
    execute: async (task, runtime, context) => {
      const { arguments: args, replay, wake, checkpoint } = task.state.checkpoint;
      const call = await readCall(runtime, task.input, context);
      if (cutOffTooOften(task, runtime))
        return endCutOff(runtime, task, call, context);
      const tool = await resolveTool(runtime, task.input, call.name, context);
      if (replay === "safe" && tool?.replay === "safe") {
        await runtime.commit(async (tx) => {
          const found = findSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
          if (found !== void 0) {
            if (wake === void 0)
              clearProgress(found.slot);
            else
              clearOutput(found.slot);
            found.slot.status = "running";
            if (found.kind === "nested")
              found.slot.arguments = args;
          }
          return void 0;
        }, context);
        return run(runtime, task.input, call, tool, args, { wake, checkpoint }, context);
      }
      if (wake !== void 0 && tool !== void 0)
        await cancel(runtime, task.input, call, tool, args, checkpoint, context);
      const message = `Tool ${call.name} was interrupted and may have partially run`;
      const ending = { status: "failed", message };
      await settleFromSlot(runtime, task.input, call, { tool }, ending, "interrupted", message, context);
    }
  },
  abort: async (task, runtime, context) => {
    const call = await readCall(runtime, task.input, context);
    const checkpoint = task.state.checkpoint;
    const [code, message] = isUnoffered(task.input) ? ["tool_unavailable", `Tool ${call.name} is not available`] : task.abortReason !== "restart" ? ["aborted", `Tool ${call.name} was aborted`] : checkpoint.phase === "execute" ? ["interrupted", `Tool ${call.name} was interrupted by a restart and may have partially run`] : checkpoint.phase === "parked" ? ["abandoned", `Tool ${call.name} was parked: its caller ended with a restart`] : ["abandoned", `Tool ${call.name} was not started: its caller ended with a restart`];
    const tool = await toolForLimits(runtime, task.input, call.name, context);
    if (checkpoint.phase === "parked" || checkpoint.phase === "execute" && checkpoint.wake !== void 0) {
      if (tool !== void 0) {
        await cancel(runtime, task.input, call, tool, checkpoint.arguments, checkpoint.checkpoint, context);
      } else {
        runtime.report(new Error(`Tool ${call.name} is not available: its parked call ${call.id} was not cancelled`));
      }
    }
    const hooks = (task.restarts ?? 0) < runtime.settings.restartLimit - 1 ? { tool } : void 0;
    await settleFromSlot(runtime, task.input, call, hooks, { status: "aborted" }, code, message, context);
  }
});
async function parkAtGate(runtime, input, call, tool, { until, signals }, context) {
  try {
    await runtime.commit(async (tx) => {
      const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
      if (slot !== void 0)
        slot.status = "sleeping";
      return {
        status: "sleeping",
        checkpoint: { phase: "call" },
        ...until === void 0 ? {} : { until },
        ...signals === void 0 ? {} : { signals }
      };
    }, context);
  } catch (error) {
    if (runtime.signal.aborted || closeSignal(runtime).aborted)
      throw error;
    const invalid3 = harnessError("invalid_park", `Tool call ${call.id} cannot wait at its gates: ${errorMessage(error)}`);
    await reject(runtime, input, call, tool, invalid3, context);
  }
}
async function commitIntent(runtime, intent, context) {
  await runtime.commit(async (tx) => {
    const found = findSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
    if (found !== void 0)
      found.slot.status = "running";
    if (found?.kind === "nested")
      found.slot.arguments = intent.arguments;
    return void 0;
  }, context, PROGRESS_COMMIT);
  await runtime.commit(() => ({ status: "running", checkpoint: intent }), context);
}
async function endCutOff(runtime, task, call, context) {
  const message = `Tool ${call.name} was interrupted ${cutOffCount(task)}; it is not run again`;
  const ending = { status: "failed", message, reason: "restart_limit" };
  const hooks = salvageable(task, runtime) ? { tool: await toolForLimits(runtime, task.input, call.name, context) } : void 0;
  await settleFromSlot(runtime, task.input, call, hooks, ending, "restart_limit", message, context);
}
async function reject(runtime, input, call, tool, result, context) {
  const settled = await afterHarnessResult(runtime, input, call, tool, result, void 0, context);
  await settle(runtime, input, call, COMPLETED, settled, context);
}
async function settleFromSlot(runtime, input, call, hooks, ending, code, message, context) {
  const live = await runtime.snapshot(LiveDoc, runtime.conversationId, context);
  const { result, truncation } = fromSlot(live === void 0 ? void 0 : toolSlot(live, runtime.taskId), code, message);
  const settled = hooks !== void 0 ? await afterHarnessResult(runtime, input, call, hooks.tool, result, truncation, context) : truncation === void 0 ? result : { ...result, diagnostics: [...result.diagnostics ?? [], truncation] };
  await settle(runtime, input, call, ending, settled, context);
}
async function toolForLimits(runtime, input, name, context) {
  if (isUnoffered(input))
    return void 0;
  return resolveTool(runtime, input, name, context).catch(() => void 0);
}
function isUnoffered(input) {
  return input.kind === "model" && input.unoffered === true;
}
async function resolveTool(runtime, input, name, context) {
  const agent = await runtime.agent(context);
  return (input.kind === "model" ? agent.tools : agent.callable).find((tool) => tool.name === name);
}
function outputLimits(tool) {
  return {
    maxBytes: tool?.outputLimits?.maxBytes ?? DEFAULT_MAX_BYTES,
    maxLines: tool?.outputLimits?.maxLines ?? DEFAULT_MAX_LINES,
    retain: tool?.outputLimits?.retain ?? "head"
  };
}
async function readCall(runtime, input, context) {
  if (input.kind === "nested") {
    context.telemetry.setAttributes({
      "tool.name": input.call.name,
      "tool.call_id": input.call.id
    });
    return { ...input.call, parent: { taskId: input.parent, callId: input.parentCallId } };
  }
  const entry = await runtime.entry(AssistantEntry, input.assistant, context);
  const message = entry?.model?.[0];
  const call = message?.role === "assistant" ? message.content.find((content) => content.type === "toolCall" && content.id === input.callId) : void 0;
  if (call === void 0)
    throw new Error(`Entry ${input.assistant} has no tool call ${input.callId}`);
  context.telemetry.setAttributes({
    "tool.name": call.name,
    "tool.call_id": call.id
  });
  return call;
}
function prepare(tool, args) {
  if (tool.prepareArguments === void 0)
    return { kind: "valid", args };
  try {
    return { kind: "valid", args: tool.prepareArguments(args) };
  } catch (error) {
    return { kind: "invalid", error: errorMessage(error) };
  }
}
function validate(tool, call, args) {
  try {
    return { kind: "valid", args: validateToolArguments(tool, { ...call, arguments: args }) };
  } catch (error) {
    return { kind: "invalid", error: errorMessage(error) };
  }
}
function invalid2(message) {
  return harnessError("invalid_arguments", message);
}
async function run(runtime, input, call, tool, args, resumed, context) {
  const attempt = await startAttempt(runtime, input, call, tool, resumed, context);
  let returned;
  let ending = COMPLETED;
  let measured;
  try {
    attempt.env = await runtime.env(context);
    const startedAt = performance.now();
    try {
      returned = await tool.execute(args, attempt.api, context);
    } finally {
      measured = Math.round(performance.now() - startedAt);
    }
  } catch (error) {
    if (runtime.signal.aborted) {
      attempt.ended = true;
      for (const waiter of await attempt.progress.stop())
        waiter.reject(error);
      throw error;
    }
    returned = { isError: true, diagnostics: [toolDiagnostic("tool_error", errorMessage(error))] };
    ending = { status: "failed", message: `Tool ${call.name} threw` };
  }
  const pending = await attempt.end();
  try {
    if (isPark(returned)) {
      const invalid3 = await park(runtime, input, call, tool, args, returned, attempt, context);
      if (invalid3 === void 0) {
        for (const waiter of pending)
          waiter.resolve();
        return;
      }
      returned = harnessError("invalid_park", `Tool ${call.name} returned an invalid park: ${invalid3}`);
      ending = { status: "failed", message: `Tool ${call.name} returned an invalid park` };
    }
    const settled = await finalResult(runtime, input, call, tool, returned, attempt.reported, context);
    await settle(runtime, input, call, ending, settled, context, measured);
  } catch (error) {
    for (const waiter of pending)
      waiter.reject(error);
    throw error;
  }
  for (const waiter of pending)
    waiter.resolve();
}
async function startAttempt(runtime, input, call, tool, resumed, context) {
  const limits = outputLimits(tool);
  const streams = input.kind === "model" || input.progress !== false;
  const live = resumed.wake !== void 0 && streams ? await runtime.snapshot(LiveDoc, runtime.conversationId, context) : void 0;
  const kept = live === void 0 ? void 0 : toolSlot(live, runtime.taskId);
  const reported = {
    output: new OutputBuffer(limits),
    limits,
    diagnostics: [...kept?.diagnostics ?? []],
    details: kept?.details
  };
  const progress = publishProgress(runtime, reported, streams, context);
  const admissions = [];
  const resumes = tool.replay === "safe";
  let sequence = 0;
  let madeNestedMemo;
  const assertLive = () => {
    if (attempt.ended)
      throw new Error(`Tool call ${call.id} has settled`);
  };
  const defaultKey = () => {
    if (resumed.wake !== void 0)
      throw new Error(`Tool call ${call.id} needs explicit keys after a wake`);
    return String(++sequence);
  };
  const api = {
    [BASE_PARKS]: /* @__PURE__ */ new Set(),
    taskId: runtime.taskId,
    conversationId: runtime.conversationId,
    callId: call.id,
    wake: resumed.wake,
    checkpoint: resumed.checkpoint,
    registry: runtime.registry,
    agent: runtime.agent,
    get models() {
      return runtime.models;
    },
    get env() {
      return attempt.env;
    },
    now: () => runtime.now(),
    output: (chunk, skipped) => {
      assertLive();
      if (reported.output.push(chunk, skipped))
        progress.mark();
    },
    outputWindow: limits.retain === "tail" ? {
      maxBytes: limits.maxBytes,
      maxLines: limits.maxLines,
      minIntervalMs: runtime.settings.progress.outputIntervalMs,
      bytesPerSecond: PROGRESS_BYTES_PER_SECOND
    } : void 0,
    retainedOutput: () => {
      assertLive();
      const retained = reported.output.snapshot();
      return { text: retained.text, truncated: retained.droppedBytes > 0 };
    },
    diagnostic: (diagnostic) => {
      assertLive();
      reported.diagnostics.push(copyJson(diagnostic, { omitUndefinedProperties: true }));
      progress.mark();
    },
    details: async (value, detailsContext) => {
      assertLive();
      detailsContext.abortSignal?.throwIfAborted();
      reported.details = copyJson(value, { omitUndefinedProperties: true });
      const committed = progress.markAndWait();
      committed.catch(() => {
      });
      return awaitWithContext(committed, detailsContext);
    },
    commit: async (change, commitContext, options) => {
      let result;
      await runtime.commit(async (tx) => {
        result = await change(tx);
        return void 0;
      }, commitContext, options);
      return result;
    },
    memo: runtime.memo,
    readSignal: runtime.readSignal,
    createTask: async (task, taskInput, { key, ...options }, taskContext) => {
      if (key !== void 0)
        checkKey(key);
      else if (resumed.wake !== void 0)
        throw new Error(`Tool call ${call.id} needs explicit keys after a wake`);
      const child = options.ownership.kind === "task" && !resumes ? { abandonOnRestart: true, ...options } : options;
      let id;
      await runtime.commit(async (tx) => {
        if (key === void 0) {
          id = await tx.createTask(task, taskInput, child);
          return void 0;
        }
        const member = await tx.doc(NestedCallDoc, runtime.taskId, key, null);
        if (member.taskId !== void 0) {
          const existing = member.kind === "task" ? await tx.task(member.taskId) : void 0;
          const same = existing?.kind === task.definition.name && jsonEqual(existing.input, copyJson(taskInput, { omitUndefinedProperties: true }));
          if (!same)
            throw new Error(`Key ${key} of tool call ${call.id} was already used for another call or task`);
          id = member.taskId;
          return void 0;
        }
        id = await tx.createTask(task, taskInput, child);
        member.kind = "task";
        member.taskId = id;
        return void 0;
      }, taskContext);
      return id;
    },
    getTask: runtime.getTask,
    waitForTask: runtime.waitForTask,
    conversation: runtime.conversation,
    snapshot: runtime.snapshot,
    snapshotAsOf: runtime.snapshotAsOf,
    watchDoc: runtime.watchDoc,
    executeTool: (async (name, toolArgs, callContext, options = {}) => {
      assertLive();
      const key = options.key ?? defaultKey();
      if (options.key !== void 0)
        checkKey(options.key);
      madeNestedMemo ??= runtime.memo(MADE_NESTED_CALLS, true, callContext).catch((error) => {
        madeNestedMemo = void 0;
        throw error;
      });
      const admission = madeNestedMemo.then(() => startNestedCall(runtime, call.id, name, toolArgs, { key, progress: options.progress, abandonOnRestart: !resumes }, callContext));
      admissions.push(admission);
      const id = await admission;
      const nested = {
        taskId: id,
        result: async (resultContext) => {
          const settled = await runtime.waitForTask(id, resultContext);
          const stored = (await runtime.snapshot(NestedCallDoc, runtime.taskId, key, resultContext))?.result;
          return stored === void 0 ? fallbackResult(id, name, settled.state.outcome) : copyJson(stored);
        }
      };
      return options.wait === false ? nested : nested.result(callContext);
    })
  };
  const attempt = {
    api,
    reported,
    progress,
    env: void 0,
    ended: false,
    end: async () => {
      attempt.ended = true;
      await Promise.allSettled(admissions);
      reported.output.end();
      return progress.stop();
    }
  };
  return attempt;
}
async function park(runtime, input, call, tool, args, returned, attempt, context) {
  const { api, reported } = attempt;
  const shape = parkError(tool, returned, api);
  if (shape !== void 0)
    return shape;
  if (returned.kind === "wait") {
    for (const id of returned.on) {
      if ((await runtime.getTask(id, context))?.owner !== runtime.taskId)
        return `task ${id} is not owned by the call`;
    }
  }
  const { checkpoint } = returned;
  const parked = {
    phase: "parked",
    arguments: args,
    replay: tool.replay ?? "unsafe",
    ...checkpoint === void 0 ? {} : { checkpoint }
  };
  const streams = input.kind === "model" || input.progress !== false;
  try {
    await runtime.commit(async (tx) => {
      const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
      if (slot !== void 0) {
        if (streams && reported.details !== void 0)
          assignJson(slot, "details", reported.details);
        if (streams && reported.diagnostics.length > 0)
          assignJson(slot, "diagnostics", reported.diagnostics);
        clearOutput(slot);
        slot.status = returned.kind === "sleep" ? "sleeping" : "waiting";
      }
      if (returned.kind === "sleep") {
        const { until, signals } = returned;
        return {
          status: "sleeping",
          checkpoint: parked,
          ...until === void 0 ? {} : { until },
          ...signals === void 0 ? {} : { signals }
        };
      }
      return { status: "waiting", checkpoint: parked, on: returned.on, policy: returned.policy };
    }, context);
  } catch (error) {
    if (!runtime.signal.aborted && !closeSignal(runtime).aborted)
      return errorMessage(error);
    const cleanup = withAbortSignal(closeSignal(runtime), withoutAbortSignal(context));
    if ((await runtime.getTask(runtime.taskId, cleanup))?.abortRequested === true) {
      await cancel(runtime, input, call, tool, args, checkpoint, cleanup);
    }
    throw error;
  }
  return void 0;
}
async function cancel(runtime, input, call, tool, args, checkpoint, context) {
  if (tool.cancel === void 0)
    return;
  const attempt = await startAttempt(runtime, input, call, tool, checkpoint === void 0 ? {} : { checkpoint }, context);
  const refused = () => {
    throw new Error(`Tool ${call.name} cannot start nested calls or tasks in cancel`);
  };
  try {
    attempt.env = await runtime.env(context);
    await tool.cancel(args, { ...attempt.api, executeTool: refused, createTask: refused }, context);
  } catch (error) {
    if (context.abortSignal?.aborted === true)
      throw error;
    await reportToolError(runtime, tool, error, context);
  }
  for (const waiter of await attempt.end())
    waiter.resolve();
}
function progressClock(runtime) {
  let last = 0;
  return {
    now: () => {
      try {
        last = runtime.now();
      } catch {
      }
      return last;
    },
    setTimer: (callback, delayMs) => runtime.setTimer(callback, delayMs)
  };
}
function publishProgress(runtime, reported, enabled, context) {
  let written = { text: "", details: reported.details, diagnostics: reported.diagnostics.length };
  return new Progress(async () => {
    if (!enabled)
      return 0;
    const snapshot = reported.output.snapshot();
    const current = { text: snapshot.text, details: reported.details, diagnostics: reported.diagnostics.length };
    const added = reported.diagnostics.slice(written.diagnostics, current.diagnostics);
    const detailsChanged = current.details !== written.details;
    let bytes2 = 0;
    if (snapshot.text !== written.text) {
      const shared = snapshot.text.startsWith(written.text) ? written.text.length : overlap(written.text, snapshot.text, 65536);
      bytes2 += utf8ByteLength(snapshot.text.slice(shared));
    }
    if (detailsChanged)
      bytes2 += utf8ByteLength(JSON.stringify(current.details ?? null));
    if (added.length > 0)
      bytes2 += utf8ByteLength(JSON.stringify(added));
    await runtime.commit(async (tx) => {
      const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
      if (slot === void 0)
        return void 0;
      if ((slot.output ?? "") !== snapshot.text)
        slot.output = snapshot.text;
      if (snapshot.droppedBytes > 0)
        slot.droppedBytes = snapshot.droppedBytes;
      if (snapshot.droppedLines > 0)
        slot.droppedLines = snapshot.droppedLines;
      if (detailsChanged && current.details !== void 0) {
        assignJson(slot, "details", current.details);
      }
      if (added.length > 0) {
        if (slot.diagnostics === void 0)
          slot.diagnostics = [];
        for (const diagnostic of added)
          slot.diagnostics.push(diagnostic);
      }
      return void 0;
    }, context, PROGRESS_COMMIT);
    written = current;
    return bytes2;
  }, (error) => {
    if (!runtime.signal.aborted)
      runtime.report(error);
  }, runtime.settings.progress.outputIntervalMs, progressClock(runtime));
}
async function finalResult(runtime, input, call, tool, result, reported, context) {
  const harness = [];
  const retained = result.output === void 0 ? reported.output.snapshot() : void 0;
  const output = retained === void 0 ? result.output : retained.text === "" ? [] : [{ type: "text", text: retained.text }];
  let final = {
    ...result,
    output,
    details: result.details === void 0 ? reported.details : result.details,
    diagnostics: [...reported.diagnostics, ...result.diagnostics ?? []]
  };
  await runtime.hooks.each("afterTool", async (hook2) => {
    final = await hook2(call, final, runtime, context) ?? final;
  });
  if (retained !== void 0 && retained.droppedBytes > 0 && final.output === output) {
    harness.push(truncated(retained, reported.limits.retain));
  }
  const bounded = boundContent(final.output ?? [], reported.limits);
  if (bounded.droppedBytes > 0)
    harness.push(truncated(bounded, reported.limits.retain));
  const broken = structuredOutputError(tool, final);
  if (broken !== void 0) {
    const { structuredOutput: _dropped, ...rest } = final;
    if (input.kind === "nested") {
      final = { ...rest, isError: true };
      harness.push(toolDiagnostic("invalid_structured_output", broken));
    } else {
      final = rest;
      await reportToolError(runtime, tool, new Error(broken), context);
    }
  }
  if (input.kind === "nested" && tool.structuredOutputSchema === void 0) {
    final = { ...final, structuredOutput: outputValue(bounded.content) };
  }
  if (input.kind === "nested" && tool.structuredOutputSchema !== void 0 && final.isError === true && final.structuredOutput === void 0 && ![...final.diagnostics ?? [], ...harness].some((diagnostic) => diagnostic.severity === "error")) {
    const text = bounded.content.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
    if (text !== "")
      harness.push(toolDiagnostic("tool_error", text));
  }
  return { ...final, output: bounded.content, diagnostics: [...final.diagnostics ?? [], ...harness] };
}
async function reportToolError(runtime, tool, error, context) {
  const extension = await runtime.agent(context).then((agent) => toolExtension(agent, tool.name), () => void 0);
  runtime.report(error, { kind: "extension", ...optionalExtension(extension) });
}
async function afterHarnessResult(runtime, input, call, tool, result, truncation, context) {
  let final = result;
  await runtime.hooks.each("afterTool", async (hook2) => {
    final = await hook2(call, final, runtime, context) ?? final;
  });
  const harness = [];
  if (truncation !== void 0 && final.output === result.output)
    harness.push(truncation);
  const limits = outputLimits(tool);
  const bounded = boundContent(final.output ?? [], limits);
  if (bounded.droppedBytes > 0)
    harness.push(truncated(bounded, limits.retain));
  const { structuredOutput: _dropped, ...rest } = final;
  const value = input.kind === "nested" && final.isError !== true && tool?.structuredOutputSchema === void 0 ? { structuredOutput: outputValue(bounded.content) } : {};
  return { ...rest, ...value, output: bounded.content, diagnostics: [...rest.diagnostics ?? [], ...harness] };
}
var structuredValidators = /* @__PURE__ */ new WeakMap();
function structuredOutputError(tool, result) {
  const schema = tool.structuredOutputSchema;
  const value = result.structuredOutput;
  if (schema === void 0) {
    return value === void 0 ? void 0 : `Tool ${tool.name} returned structuredOutput but declares no structuredOutputSchema`;
  }
  if (value === void 0) {
    return result.isError === true ? void 0 : `Tool ${tool.name} returned no structuredOutput`;
  }
  let validator = structuredValidators.get(schema);
  if (validator === void 0) {
    validator = compile(schema, { formats, unresolvedRefs: "reject" });
    structuredValidators.set(schema, validator);
  }
  if (validator.check(value))
    return void 0;
  const [first] = validator.errors(value);
  const path = first?.path.slice(1).split("/").map((segment) => segment.replace(/~1/g, "/").replace(/~0/g, "~")).join(".") || "root";
  return `Tool ${tool.name} returned structuredOutput that does not match its schema: ${path}: ${first?.message ?? "invalid"}`;
}
async function settle(runtime, input, call, ending, result, context, measured) {
  const nestedIds = (await runtime.ownedTasks(context)).filter((record) => record.kind === ToolTask.definition.name && record.input.kind === "nested").map((record) => record.id);
  const madeNested = await runtime.memo(MADE_NESTED_CALLS, context) === true;
  await Promise.all(nestedIds.map((id) => runtime.abortOwned(id, context)));
  await runtime.commit(async (tx, current) => {
    const conversationId = runtime.conversationId;
    const durationMs = current.startedAt === void 0 ? measured : runtime.now() - current.startedAt;
    const live = await tx.doc(LiveDoc, conversationId);
    const found = findSlot(live, runtime.taskId);
    let settled;
    if (input.kind === "nested") {
      const nested = nestedResult(runtime.taskId, result, durationMs);
      if (nested.usage !== void 0)
        await recordUsage(tx, conversationId, "tools", call.name, nested.usage);
      const state = await tx.doc(NestedCallDoc, input.parent, input.key, null);
      if (state.taskId !== runtime.taskId)
        throw new Error(`Nested call ${call.id} is not in its caller's index`);
      state.result = nested;
      if (found?.kind === "nested") {
        finishSlot(found.slot);
        found.slot.summary = summaryOf(nested, result.output ?? []);
      }
      settled = { kind: "nested" };
    } else {
      const timing = { timestamp: runtime.now(), durationMs };
      const entry = await appendToolResult(tx, conversationId, call, result, timing);
      if (found?.kind === "model") {
        finishSlot(found.slot);
        found.slot.entry = entry.id;
      }
      const control = result.control === void 0 || ending.status !== "completed" ? {} : { control: copyJson(result.control, { omitUndefinedProperties: true }) };
      settled = { kind: "model", entryId: entry.id, ...control };
    }
    if (madeNested)
      removeNestedSlots(live, runtime.taskId);
    if (ending.status === "aborted")
      return { status: "terminal", outcome: { status: "aborted", result: settled } };
    if (ending.status === "failed") {
      const error = {
        message: ending.message,
        ...ending.reason === void 0 ? {} : { detail: { reason: ending.reason } }
      };
      return { status: "terminal", outcome: { status: "failed", error, result: settled } };
    }
    return { status: "terminal", outcome: { status: "completed", result: settled } };
  }, context);
}
function nestedResult(taskId, result, durationMs) {
  const nested = {
    taskId,
    structuredOutput: result.structuredOutput,
    isError: result.isError ?? false,
    details: result.details,
    diagnostics: result.diagnostics ?? [],
    usage: result.usage,
    durationMs
  };
  return copyJson(nested, {
    omitUndefinedProperties: true
  });
}
async function startNestedCall(runtime, parentCallId, name, args, options, context) {
  const key = options.key;
  const call = {
    type: "toolCall",
    id: `${parentCallId}/${key}`,
    name,
    arguments: copyJson(args, { omitUndefinedProperties: true })
  };
  let id;
  let replayed = false;
  await runtime.commit(async (tx) => {
    const state = await tx.doc(NestedCallDoc, runtime.taskId, key, null);
    const existing = state.taskId;
    if (existing !== void 0) {
      const input2 = state.kind === "task" ? void 0 : (await tx.task(existing))?.input;
      const same = input2?.kind === "nested" && input2.call.name === name && jsonEqual(input2.call.arguments, call.arguments);
      if (!same)
        throw new Error(`Nested call ${call.id} was already made with another tool or other arguments`);
      id = existing;
      replayed = state.result !== void 0;
      return void 0;
    }
    const input = {
      kind: "nested",
      parent: runtime.taskId,
      parentCallId,
      key,
      call,
      ...options.progress === false ? { progress: false } : {}
    };
    const created = await tx.createTask(ToolTask, input, {
      ownership: { kind: "task", taskId: runtime.taskId },
      abandonOnRestart: options.abandonOnRestart
    });
    state.kind = "nested";
    state.taskId = created;
    const live = await tx.doc(LiveDoc, runtime.conversationId);
    live.nestedTools ??= [];
    const slot = {
      callId: call.id,
      parentCallId,
      parentTaskId: runtime.taskId,
      name,
      taskId: created,
      arguments: call.arguments,
      status: "pending"
    };
    live.nestedTools.push(slot);
    id = created;
    return void 0;
  }, context);
  if (replayed) {
    context.telemetry.addEvent("pi.durable.replay", { "tool.name": name });
  }
  return id;
}
function outputValue(output) {
  if (output.length === 0)
    return "";
  if (output.length > 1)
    return output;
  const [only] = output;
  return only.type === "text" ? only.text : only;
}
function fallbackResult(taskId, name, outcome) {
  const message = outcome.status === "faulted" ? `Tool ${name} failed: ${outcome.error.message}` : outcome.status === "orphaned" ? `Tool ${name} could not resume: ${outcome.reason}` : `Tool ${name} ended without a result`;
  const error = harnessError(outcome.status, message);
  return { taskId, isError: true, diagnostics: error.diagnostics ?? [] };
}
var COMPLETED = { status: "completed" };
function fromSlot(slot, code, message) {
  const droppedBytes = slot?.droppedBytes ?? 0;
  const result = {
    output: slot?.output === void 0 || slot.output === "" ? [] : [{ type: "text", text: slot.output }],
    isError: true,
    ...slot?.details === void 0 ? {} : { details: slot.details },
    diagnostics: [...slot?.diagnostics ?? [], toolDiagnostic(code, message)]
  };
  if (droppedBytes === 0)
    return { result };
  return { result, truncation: truncated({ droppedBytes, droppedLines: slot?.droppedLines ?? 0 }) };
}
function harnessError(code, message) {
  return { output: [], isError: true, diagnostics: [toolDiagnostic(code, message)] };
}
function toolDiagnostic(code, message) {
  return { severity: "error", code, message };
}
function truncated(dropped, retain) {
  const kept = retain === void 0 ? "" : ` to its ${retain === "head" ? "beginning" : "end"}`;
  return {
    severity: "warn",
    code: "truncated",
    message: `Output truncated${kept}: ${dropped.droppedLines} lines, ${dropped.droppedBytes} bytes dropped`
  };
}
var MAX_SUMMARY_ERROR_CHARS = 500;
function summaryOf(result, output) {
  const error = result.isError ? ownedSlice(errorTextOf(result, output), 0, MAX_SUMMARY_ERROR_CHARS) : "";
  return {
    isError: result.isError,
    ...result.durationMs === void 0 ? {} : { durationMs: result.durationMs },
    ...result.usage === void 0 ? {} : { usage: result.usage },
    ...error === "" ? {} : { error }
  };
}
function errorTextOf(result, output) {
  const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  if (errors.length > 0)
    return errors.map((diagnostic) => diagnostic.message).join("\n");
  return output.flatMap((item) => item.type === "text" ? [item.text] : []).join("\n");
}
async function appendToolResult(tx, conversationId, call, result, meta) {
  const { timestamp, durationMs } = meta;
  const diagnostics = [...result.diagnostics ?? []];
  const content = [...result.output ?? []];
  if (diagnostics.length > 0)
    content.push({ type: "text", text: renderDiagnostics(diagnostics) });
  const message = {
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content,
    ...result.details === void 0 ? {} : { details: result.details },
    ...result.usage === void 0 ? {} : { usage: result.usage },
    isError: result.isError ?? false,
    ...durationMs === void 0 ? {} : { durationMs },
    timestamp
  };
  if (result.usage !== void 0)
    await recordUsage(tx, conversationId, "tools", call.name, result.usage);
  return tx.appendEntry(ToolResultEntry, conversationId, { model: [message], data: { diagnostics } });
}
function renderDiagnostics(diagnostics) {
  return `<harness>
${diagnostics.map((diagnostic) => `[${diagnostic.severity}] ${diagnostic.message}`).join("\n")}
</harness>`;
}
function boundContent(content, limits) {
  const texts = content.filter((item) => item.type === "text");
  const bounded = boundOutput(texts.map((item) => item.text).join(""), limits);
  if (bounded.droppedBytes === 0)
    return { content, droppedBytes: 0, droppedLines: 0 };
  const keep = limits.retain === "head" ? texts[0] : texts.at(-1);
  const result = [];
  for (const item of content) {
    if (item.type !== "text")
      result.push(item);
    else if (item === keep)
      result.push({ ...item, text: bounded.text });
  }
  return { content: result, droppedBytes: bounded.droppedBytes, droppedLines: bounded.droppedLines };
}
function checkKey(key) {
  if (key === "" || key.includes("/") || key === "__proto__" || /^[1-9][0-9]*$/.test(key)) {
    throw new Error(`Nested call key ${JSON.stringify(key)} must be non-empty, without "/", not "__proto__", and not a positive integer`);
  }
}
function jsonEqual(a, b) {
  if (a === b)
    return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null)
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => jsonEqual(item, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && jsonEqual(a[key], b[key]));
}

// ../../packs/proactive-ops/node_modules/@earendil-works/pi-durable/dist/harness/live.js
var LiveDoc = defineDoc({
  kind: "pi.live",
  version: 4,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({}),
  // Version 1 named a compaction's trigger `reason`, in `compactions` and `compactionFailure`. Versions 1 and 2 (as
  // builds before `run.turns` stored it) may lack `run.turns`: a run in flight across the upgrade counts its turns
  // from 0. Version 2 already names the trigger `trigger`, so renaming leaves it alone. Versions 1 to 3 stored a
  // retry backoff without its start `from`: a pending one gets `from = at`, a backoff of unknown length shown as due.
  migrate: (value) => {
    const live = value;
    const { run: run2, generation, compactions, compactionFailure } = live;
    return {
      ...value,
      ...run2 === void 0 ? {} : { run: { ...run2, turns: typeof run2.turns === "number" ? run2.turns : 0 } },
      ...generation === void 0 ? {} : { generation: startRetry(generation) },
      ...compactions === void 0 ? {} : { compactions: compactions.map((status) => startRetry(renameReason(status))) },
      ...compactionFailure === void 0 ? {} : { compactionFailure: renameReason(compactionFailure) }
    };
  },
  // REMINDER: a complete base whenever nothing runs (spec §8.2): no generation and no running tool slot. That holds
  // while idle, in the commit handing a generation over to its tool round, and between tools, so the delta chain
  // spans at most one generation or the overlapping execution of one round's tools. A slot holds output only while
  // running, so every base is small; a nested call's result lives in its caller's task documents, never here. Do not
  // add a delta-count bound; the tool output benchmark checks this rule.
  checkpointWhen: (value) => value.generation === void 0 && !(value.tools ?? []).some((slot) => slot.status === "running") && !(value.nestedTools ?? []).some((slot) => slot.status === "running")
});
function renameReason(value) {
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key === "reason" ? "trigger" : key, field]));
}
function startRetry(value) {
  const retry = value.retry;
  if (retry === void 0)
    return value;
  return { ...value, retry: { from: retry.at, ...retry } };
}
var PROGRESS_COMMIT = { persistence: { kind: "deferred" } };
var RUN_TASK_KINDS = /* @__PURE__ */ new Set(["pi.generation"]);
var TOOL_TASK_KIND = "pi.tool";
var COMPACTION_TASK_KIND = "pi.compaction";
var LIMITS_RESTARTS = /* @__PURE__ */ new Set([...RUN_TASK_KINDS, TOOL_TASK_KIND, COMPACTION_TASK_KIND]);
function cutOffTooOften(task, runtime) {
  return task.restarts !== void 0 && task.restarts >= runtime.settings.restartLimit;
}
function salvageable(task, runtime) {
  return (task.restarts ?? 0) <= runtime.settings.restartLimit;
}
function cutOffCount(task) {
  const restarts = task.restarts ?? 0;
  return restarts === 1 ? "once" : `${restarts} times in a row`;
}
function toolSlot(live, taskId) {
  return live.tools?.find((each) => each.taskId === taskId) ?? nestedSlot(live, taskId);
}
function findSlot(live, taskId) {
  const slot = live.tools?.find((each) => each.taskId === taskId);
  if (slot !== void 0)
    return { kind: "model", slot };
  const nested = nestedSlot(live, taskId);
  return nested === void 0 ? void 0 : { kind: "nested", slot: nested };
}
function nestedSlot(live, taskId) {
  const nested = live.nestedTools;
  if (nested === void 0)
    return void 0;
  let low = 0;
  let high = nested.length - 1;
  while (low <= high) {
    const middle = low + high >>> 1;
    const candidate = nested[middle];
    if (candidate.taskId === taskId)
      return candidate;
    if (candidate.taskId < taskId)
      low = middle + 1;
    else
      high = middle - 1;
  }
  return void 0;
}
function finishSlot(slot) {
  slot.status = "done";
  clearProgress(slot);
}
function removeNestedSlots(live, taskId) {
  const nested = live.nestedTools;
  if (nested === void 0)
    return;
  const removed = /* @__PURE__ */ new Set([taskId]);
  for (const slot of nested)
    if (removed.has(slot.parentTaskId))
      removed.add(slot.taskId);
  for (let index = nested.length - 1; index >= 0; index--) {
    if (removed.has(nested[index].parentTaskId))
      nested.splice(index, 1);
  }
  if (nested.length === 0)
    delete live.nestedTools;
}
function clearProgress(slot) {
  clearOutput(slot);
  delete slot.details;
  delete slot.diagnostics;
}
function clearOutput(slot) {
  delete slot.output;
  delete slot.droppedBytes;
  delete slot.droppedLines;
}

// ../fleet-sdk/node_modules/@earendil-works/pi-durable/dist/ids.js
function identityProblem2(what, value) {
  if (value === "" && (what === "Request ID" || what === "Document key"))
    return `${what} must not be empty`;
  if (!value.isWellFormed() || value.includes("\0")) {
    return `${what} ${JSON.stringify(value)} contains a lone surrogate or NUL`;
  }
  return void 0;
}
function checkIdentity2(what, value) {
  const problem = identityProblem2(what, value);
  if (problem !== void 0)
    throw new TypeError(problem);
}

// ../fleet-sdk/node_modules/@earendil-works/pi-durable/dist/documents.js
function defineDoc2(definition) {
  validateDefinition2(definition);
  return { definition };
}
function validateDefinition2(definition) {
  checkIdentity2("Document kind", definition.kind);
  if (!Number.isSafeInteger(definition.version) || definition.version < 1) {
    throw new TypeError(`Document ${definition.kind} version must be a positive integer`);
  }
}

// ../fleet-sdk/src/jobs.ts
var JOB_RUNS_DOC = "demo.job-runs";
var jobRunDone = (run2) => run2.status !== "running" && run2.status !== "waiting";

// ../fleet-sdk/src/node/job-runtime.ts
var JOB_RUNS_FULL_RUNS = 30;
var JOB_RUNS_RETENTION = 120;
function tombstone(run2) {
  return {
    id: run2.id,
    job: run2.job,
    ...run2.version === void 0 ? {} : { version: run2.version },
    title: run2.title,
    run: run2.run,
    input: {},
    startedBy: run2.startedBy,
    background: run2.background,
    status: run2.status,
    phases: [],
    resumed: run2.resumed,
    ...run2.childConversationId === void 0 ? {} : { childConversationId: run2.childConversationId },
    ...run2.error === void 0 ? {} : { error: run2.error },
    startedAt: run2.startedAt,
    updatedAt: run2.updatedAt,
    ...run2.endedAt === void 0 ? {} : { endedAt: run2.endedAt },
    tombstone: true
  };
}
function retainRuns(items) {
  const all = Object.values(items).sort((a, b) => a.id - b.id);
  for (const old of all.slice(0, Math.max(0, all.length - JOB_RUNS_FULL_RUNS)))
    if (jobRunDone(old) && !old.tombstone) items[String(old.id)] = tombstone(old);
  for (const old of all.filter(jobRunDone).slice(0, Math.max(0, all.length - JOB_RUNS_RETENTION)))
    delete items[String(old.id)];
}
var JobRuns = defineDoc2({ kind: JOB_RUNS_DOC, version: 1, scope: "conversation", history: "latest", fork: "initial", initial: () => ({ counts: {}, items: {} }), checkpointWhen: () => false });
async function startJobRun(tx, options) {
  const { definition: def, now } = options;
  if (!def.phases.length) throw new Error(`Job ${def.id} has no phases`);
  const background = options.owner === void 0;
  const id = await tx.createTask(options.task, options.input ?? { job: def.id, input: options.values }, {
    conversationId: options.conversationId,
    ownership: options.owner === void 0 ? { kind: "conversation" } : { kind: "task", taskId: options.owner },
    background
  });
  const doc = await tx.doc(JobRuns, options.conversationId);
  const n = (doc.counts[def.id] ?? 0) + 1;
  doc.counts[def.id] = n;
  doc.items[String(id)] = {
    id,
    job: def.id,
    version: def.version,
    title: def.title,
    run: n,
    input: options.values,
    startedBy: options.startedBy,
    ...options.toolCallId ? { toolCallId: options.toolCallId } : {},
    background,
    status: "running",
    phase: def.phases[0].id,
    phases: def.phases.map((phase) => ({ id: phase.id, label: phase.label, status: "pending", steps: [] })),
    resumed: 0,
    startedAt: now,
    updatedAt: now
  };
  retainRuns(doc.items);
  return id;
}

// ../../packs/proactive-ops/backend/proactive-harness.ts
var Deploys = defineDoc({
  kind: "fleet.proactive.deploys",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64
});
var IncidentConversations = defineDoc({
  kind: "fleet.proactive.incident-conversations",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64
});
var IncidentReviewCards = defineDoc({
  kind: "fleet.proactive.incident-review-cards",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} }),
  checkpointWhen: (_value, _ops, { deltasSinceBase }) => deltasSinceBase >= 64
});
var STAGES = ["starting", "investigating", "root_cause_found", "fix_in_progress", "ready_for_review", "deployed"];
var DeployJob = {
  id: "ops.deploy",
  version: 1,
  packId: "fleet-proactive-ops",
  title: "Simulated incident deployment",
  summary: "Approval, simulated rollout, and verification with durable checkpoints.",
  phases: [
    { id: "approval", label: "Approval", summary: "Wait for explicit human approval", kind: "approval" },
    { id: "rollout", label: "Rollout", summary: "Simulate rollout without external deployment" },
    { id: "verify", label: "Verify", summary: "Verify the simulated health check" }
  ],
  inputs: [],
  approval: true,
  resultPath: "/proactive/deploy",
  seconds: 3
};
var git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trim();
function ensureMockRepo(repo, template) {
  if (existsSync2(join2(repo, ".git"))) return;
  mkdirSync2(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Proactive DPI Agent");
  git(repo, "config", "user.email", "agent@lumen.market");
  const commits = JSON.parse(readFileSync2(join2(template, "commits.json"), "utf8"));
  for (const commit of commits) {
    cpSync(join2(template, commit.dir), repo, { recursive: true });
    const [, name, email] = /^(.*) <(.*)>$/.exec(commit.author);
    const date = new Date(Date.now() - commit.hoursAgo * 36e5).toISOString();
    git(repo, "add", "-A");
    execFileSync("git", ["commit", "-q", "-m", commit.message], { cwd: repo, env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date } });
  }
}
function ensureWorktree(repo, branch, path) {
  if (existsSync2(join2(path, ".git"))) return;
  mkdirSync2(dirname(path), { recursive: true });
  try {
    git(repo, "worktree", "prune");
  } catch {
  }
  let exists = true;
  try {
    git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`);
  } catch {
    exists = false;
  }
  if (exists) git(repo, "worktree", "add", "-q", path, branch);
  else git(repo, "worktree", "add", "-q", "-b", branch, path, "main");
}
function branchReview(path) {
  if (!existsSync2(join2(path, ".git"))) return { ahead: 0, head: null, log: "", diffStat: "", diff: "" };
  return { ahead: Number(git(path, "rev-list", "--count", "main..HEAD")), head: git(path, "rev-parse", "--short", "HEAD"), log: git(path, "log", "--format=%h %an: %s", "main..HEAD"), diffStat: git(path, "diff", "--stat", "main...HEAD"), diff: git(path, "diff", "main...HEAD") };
}
function verifyAndCommit(worktree, message) {
  git(worktree, "add", "-A");
  const changed = git(worktree, "diff", "--cached", "--name-only", "main").split("\n").filter(Boolean);
  if (!changed.length) throw Error("Nothing differs from main yet. Make the fix and a regression test first.");
  const tests = changed.filter((path) => /^test\/.+\.test\.(?:ts|js|mjs|cjs)$/.test(path) && existsSync2(join2(worktree, path)));
  if (!tests.length) throw Error("Add a regression test under test/ that reproduces the failure.");
  const scratch = mkdtempSync(join2(tmpdir(), "fleet-proactive-verify-"));
  let before;
  try {
    const archive = execFileSync("git", ["archive", "main"], { cwd: worktree, maxBuffer: 8 * 1024 * 1024 });
    const extract = spawnSync("tar", ["-x", "-C", scratch], { input: archive });
    if (extract.status !== 0) throw Error("Could not extract baseline repository");
    for (const test of tests) {
      mkdirSync2(dirname(join2(scratch, test)), { recursive: true });
      copyFileSync(join2(worktree, test), join2(scratch, test));
    }
    before = runTests(scratch, tests);
  } finally {
    rmSync2(scratch, { recursive: true, force: true });
  }
  if (before.ok) throw Error(`The regression test passes on main, so it does not reproduce the failure.
${before.summary}`);
  const after = runTests(worktree);
  if (!after.ok) throw Error(`The suite fails with the fix.
${after.summary}`);
  if (spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: worktree }).status !== 0) git(worktree, "commit", "-q", "-m", message);
  return { head: git(worktree, "rev-parse", "--short", "HEAD"), diffStat: git(worktree, "diff", "--stat", "main...HEAD"), before: before.summary, after: after.summary };
}
function runTests(cwd, files = []) {
  const result = spawnSync("node", ["--test", ...files], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 6e4 });
  const lines2 = `${result.stdout}${result.stderr}`.split("\n");
  const counts = lines2.filter((line) => /^ℹ (tests|pass|fail) /.test(line)).map((line) => line.slice(2));
  const failed = [...new Set(lines2.filter((line) => line.startsWith("\u2716") && !line.startsWith("\u2716 failing tests")))].slice(0, 5);
  return { ok: result.status === 0, summary: [counts.join(", "), ...failed].filter(Boolean).join("\n") };
}
var ProactiveHarness = class _ProactiveHarness {
  constructor(harness, root, host, repo, worktrees, ops, extension, deployTask) {
    this.harness = harness;
    this.root = root;
    this.host = host;
    this.repo = repo;
    this.worktrees = worktrees;
    this.ops = ops;
    this.extension = extension;
    this.deployTask = deployTask;
  }
  harness;
  root;
  host;
  repo;
  worktrees;
  ops;
  extension;
  deployTask;
  pendingBriefs = /* @__PURE__ */ new Map();
  static async open(host, ops, template, rootDir) {
    mkdirSync2(rootDir, { recursive: true, mode: 448 });
    const repo = join2(rootDir, "repo");
    const worktrees = join2(rootDir, "worktrees");
    ensureMockRepo(repo, template);
    mkdirSync2(worktrees, { recursive: true });
    const legacyPath = join2(host.legacyDataDir, "proactive-ops-agent.sqlite");
    const deployTask = createDeployTask(ops);
    const extension = createIncidentExtension(ops, deployTask);
    const harness = await host.durable.open("proactive-ops-agent", {
      cwd: repo,
      extensions: [CodingTools, extension.opsDesk, extension.incidentAgent],
      tasks: [deployTask],
      ...existsSync2(legacyPath) ? { legacyPath } : {}
    }, BACKGROUND_CONTEXT);
    const root = await harness.root(BACKGROUND_CONTEXT, { agent: { model: host.models.resolve(), cwd: repo, extensions: [extension.opsDesk] } });
    const service = new _ProactiveHarness(harness, root, host, repo, worktrees, ops, extension, deployTask);
    await service.recover();
    return service;
  }
  sessionContributions(session) {
    const extensions = createIncidentExtension(this.ops, this.deployTask, (conversationId) => {
      const incident = this.ops.managedIncidentForAgent(session.id, conversationId);
      if (!incident) throw Error("This session agent does not own a managed incident");
      return incident;
    });
    return {
      readOnlyTools: ["query_logs", "log_summary", "list_incidents"],
      extensions: [
        { extension: extensions.opsDesk, selection: "managed", title: "Ops Desk", description: "Reviewed logs and incident summaries." },
        { extension: extensions.incidentAgent, selection: "managed", title: "Incident agent", description: "Isolated investigation and approval-gated simulated rollout." }
      ],
      jobs: [{
        definition: DeployJob,
        task: this.deployTask,
        start: async (tx, input) => {
          this.ops.requireAdmission();
          const incident = this.ops.managedIncidentForAgent(session.id, Number(input.conversationId));
          if (!incident || incident.status !== "ready_for_review" || !incident.report.commit)
            throw Error("Only the canonical agent's reviewed incident commit can be deployed");
          return createDeployRun(tx, this.ops, this.deployTask, incident, { ...input, summary: incident.summary });
        }
      }],
      documents: [Deploys, IncidentConversations, IncidentReviewCards].map((token) => ({ token, expose: "none" }))
    };
  }
  async ready(session) {
    for (const incident of this.ops.incidentRecords()) {
      const managed = await session.findAgent(`incident:${incident.id}`, BACKGROUND_CONTEXT);
      const mapped = this.ops.managedAgentForIncident(session.id, incident.id);
      if (mapped !== void 0 && (!managed || managed.summary.id !== mapped)) throw Error(`Canonical incident identity missing for ${session.id}/${incident.id}`);
      if (managed) {
        this.ops.bindManagedIncidentAgent(session.id, managed.summary.id, incident.id);
        if ((await managed.conversation.agent(BACKGROUND_CONTEXT)).cwd !== incident.worktree)
          await session.configureAgent(`incident:${incident.id}`, { cwd: incident.worktree }, BACKGROUND_CONTEXT);
      }
    }
    await this.recoverDeploys(session.harness);
    for (const [id, pending] of this.pendingBriefs) {
      if (!this.ops.acceptingWork) break;
      await pending.conversation.submit({
        type: "input",
        content: incidentPlaybook(pending.incident),
        requestId: `incident-${id}-brief`,
        whenBusy: "followUp"
      }, BACKGROUND_CONTEXT);
      this.pendingBriefs.delete(id);
    }
  }
  async recover() {
    await this.recoverDeploys();
    const conversations = await this.harness.snapshot(IncidentConversations, BACKGROUND_CONTEXT);
    for (const incident of this.ops.incidentRecords()) {
      ensureWorktree(this.repo, incident.branch, incident.worktree);
      if (incident.conversationId || conversations?.items[incident.id]) await this.restoreIncident(incident);
    }
  }
  prepareIncidentWorktree(incident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
  }
  async recoverDeploys(harness = this.harness) {
    const deploys = await harness.snapshot(Deploys, BACKGROUND_CONTEXT);
    for (const request of Object.values(deploys?.items ?? {})) {
      const incident = this.ops.incidentRecords().find((item) => item.id === request.incidentId);
      if (!incident || incident.deploy.status === request.status) continue;
      incident.deploy = { status: request.status, ...request.note ? { note: request.note } : {}, updatedAt: Date.now() };
      if (request.status === "deployed") {
        incident.status = "closed";
        incident.report.deployedRevision = request.revision;
        incident.summary = `${request.revision} passed simulated verification; incident closed.`;
      } else if (request.status === "declined" || request.status === "failed" || request.status === "cancelled") {
        incident.status = "blocked";
        incident.summary = `Simulated deployment ${request.status}.`;
      } else if (["awaiting_approval", "deploying", "verifying"].includes(request.status)) {
        incident.status = request.status === "awaiting_approval" ? "ready_for_review" : "fix_in_progress";
        incident.summary = `Simulated deployment is ${request.status}.`;
      }
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      this.ops.saveIncident(incident);
    }
  }
  async restoreIncident(incident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
    let conversation;
    if (incident.conversationId) conversation = await this.harness.conversation(incident.conversationId, BACKGROUND_CONTEXT);
    if (incident.conversationId && !conversation) throw Error(`Missing legacy incident conversation ${incident.conversationId}`);
    if (!conversation) {
      const model = this.host.models.resolve();
      const conversationId = await this.harness.commit(async (tx) => {
        const conversations = await tx.doc(IncidentConversations);
        const existing = conversations.items[incident.id];
        if (existing) return existing;
        const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
        await configure(tx, created.id, {
          model,
          thinkingLevel: "low",
          extensions: [CodingTools, this.extension.incidentAgent],
          cwd: incident.worktree,
          instructions: `You own ${incident.id}: ${incident.title}. Worktree ${incident.worktree}, branch ${incident.branch}. All deployment is simulated and approval-gated.`
        });
        const id = created.id;
        conversations.items[incident.id] = id;
        return id;
      }, BACKGROUND_CONTEXT);
      incident.conversationId = conversationId;
      this.ops.saveIncident(incident);
      conversation = await this.harness.conversation(conversationId, BACKGROUND_CONTEXT);
    }
    if (!conversation) throw Error(`Missing legacy incident conversation for ${incident.id}`);
    this.pendingBriefs.set(incident.id, { incident, conversation });
    return incident.conversationId;
  }
  async requestDeploy(incidentId, commit, summary) {
    this.ops.requireAdmission();
    const incident = this.ops.incident(incidentId);
    if (incident.status !== "ready_for_review" || incident.report.commit !== commit)
      throw new Error("Only the reviewed incident commit can be deployed.");
    const taskId = await this.harness.commit(async (tx) => {
      const deploys = await tx.doc(Deploys);
      const existing = Object.values(deploys.items).find((entry) => entry.incidentId === incidentId && entry.status !== "declined");
      if (existing) return existing.id;
      const id = await createDeployRun(tx, this.ops, this.deployTask, incident, {
        conversationId: this.root.id,
        summary,
        startedBy: "you",
        now: Date.now()
      });
      incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
      incident.updatedAt = Date.now();
      this.ops.saveIncident(incident);
      return id;
    }, BACKGROUND_CONTEXT);
    this.harness.resume();
    return Number(taskId);
  }
  async decide(incidentId, approved, note) {
    const deploys = await this.harness.snapshot(Deploys, BACKGROUND_CONTEXT);
    const row = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!row) throw new Error("Incident has no pending deploy approval");
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const request = doc.items[String(row.id)];
      if (request.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      request.status = approved ? "deploying" : "declined";
      request.decidedAt = Date.now();
      request.note = note;
      return void 0;
    }, BACKGROUND_CONTEXT);
    const incident = this.ops.incident(incidentId);
    incident.deploy = { status: approved ? "deploying" : "declined", ...note ? { note } : {}, updatedAt: Date.now() };
    incident.status = approved ? "fix_in_progress" : "blocked";
    incident.updatedAt = Date.now();
    incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: approved ? "Approved; durable simulated rollout started" : "Deployment declined" });
    this.ops.saveIncident(incident);
    this.harness.resume();
    return incident;
  }
  async decideManaged(row, incidentId, approved, note) {
    const incident = this.ops.incident(incidentId);
    const h = row.harness;
    const deploys = await h.snapshot(Deploys, BACKGROUND_CONTEXT);
    const request = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!request) throw new Error("Incident has no pending deploy approval in this session");
    const currentTask = await h.getTask(request.id, BACKGROUND_CONTEXT);
    const replace = !currentTask || currentTask.state.status === "terminal" && currentTask.state.outcome.status !== "completed";
    const agentId = this.ops.managedAgentForIncident(row.id, incidentId);
    if (agentId === void 0) throw new Error("Incident agent is not mapped in this session");
    await h.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const pending = doc.items[String(request.id)];
      if (!pending || pending.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      if (approved && replace) {
        const id = await createDeployRun(tx, this.ops, this.deployTask, incident, {
          conversationId: agentId,
          summary: pending.summary,
          startedBy: "you",
          now: Date.now(),
          replace: true
        });
        pending.status = "failed";
        pending.note = "Previous durable task was orphaned; restarted after approval.";
        doc.items[String(id)] = { ...pending, id: Number(id), status: "deploying", decidedAt: Date.now(), note };
        await setDeployJobState(tx, agentId, id, "running", "rollout", Date.now());
      } else {
        pending.status = approved ? "deploying" : "declined";
        pending.decidedAt = Date.now();
        pending.note = note;
        await setDeployJobState(tx, agentId, request.id, approved ? "running" : "declined", approved ? "rollout" : "approval", Date.now());
      }
    }, BACKGROUND_CONTEXT);
    incident.deploy = { status: approved ? "deploying" : "declined", ...note ? { note } : {}, updatedAt: Date.now() };
    incident.status = approved ? "fix_in_progress" : "blocked";
    incident.updatedAt = Date.now();
    incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: approved ? replace ? "Approved; replaced interrupted durable rollout and restarted simulation" : "Approved; durable simulated rollout started" : "Deployment declined" });
    this.ops.saveIncident(incident);
    h.resume();
    return incident;
  }
  review(incidentId) {
    const incident = this.ops.incident(incidentId);
    return { ...incident, ...branchReview(incident.worktree), report: incident.report };
  }
};
async function createDeployRun(tx, ops, task, incident, input) {
  const doc = await tx.doc(Deploys);
  if (!input.replace) {
    const existing = Object.values(doc.items).find((item) => item.incidentId === incident.id && item.commit === incident.report.commit && ["awaiting_approval", "deploying", "verifying", "deployed"].includes(item.status));
    if (existing) return existing.id;
    ops.requireAdmission();
    if (incident.status !== "ready_for_review") throw Error("Nothing to deploy yet. Run submit_fix first.");
  }
  if (!incident.report.commit) throw Error("Incident has no reviewed commit");
  const id = await startJobRun(tx, {
    ...input,
    definition: DeployJob,
    task,
    values: {},
    input: { incidentId: incident.id, commit: incident.report.commit }
  });
  doc.items[String(id)] = {
    id: Number(id),
    incidentId: incident.id,
    commit: incident.report.commit,
    summary: input.summary,
    status: "awaiting_approval",
    revision: null,
    requestedAt: input.now,
    decidedAt: null,
    note: null,
    verification: null
  };
  await setDeployJobState(tx, input.conversationId, id, "waiting", "approval", input.now);
  return id;
}
async function setDeployJobState(tx, conversationId, id, status, phase, now) {
  const run2 = (await tx.doc(JobRuns, conversationId)).items[String(id)];
  if (!run2) return;
  run2.status = status;
  run2.phase = phase;
  run2.updatedAt = now;
  run2.approval = status === "waiting" ? "pending" : status === "declined" ? "declined" : status === "aborted" ? "cancelled" : "approved";
  const active = run2.phases.findIndex((item) => item.id === phase);
  run2.phases.forEach((item, index) => {
    item.status = index < active || status === "completed" ? "done" : index > active ? "pending" : status === "waiting" ? "waiting" : status === "aborted" || status === "declined" ? "aborted" : "running";
    if (index === active && item.startedAt === void 0) item.startedAt = now;
    if (item.status === "done" || item.status === "aborted") item.endedAt = now;
  });
  if (status === "completed" || status === "declined" || status === "aborted") run2.endedAt = now;
}
function createDeployTask(ops) {
  return defineTask({
    name: "ops.deploy",
    version: 1,
    initial: () => ({ phase: "approval" }),
    phases: {
      approval: async (task, runtime, context) => {
        for (; ; ) {
          let request = (await runtime.snapshot(Deploys, context))?.items[String(task.id)];
          if (!request) throw Error("Durable deploy request is missing");
          const run2 = (await runtime.snapshot(JobRuns, runtime.conversationId, context))?.items[String(task.id)];
          if (request.status === "awaiting_approval" && (run2?.approval === "approved" || run2?.approval === "declined")) {
            await runtime.commit(async (tx) => {
              const pending = (await tx.doc(Deploys)).items[String(task.id)];
              if (pending.status === "awaiting_approval") {
                pending.status = run2.approval === "approved" ? "deploying" : "declined";
                pending.decidedAt = runtime.now();
              }
              return void 0;
            }, context);
            request = (await runtime.snapshot(Deploys, context)).items[String(task.id)];
          }
          if (request.status === "declined") {
            await runtime.commit(async (tx) => {
              await setDeployJobState(tx, runtime.conversationId, task.id, "declined", "approval", runtime.now());
              return { status: "terminal", outcome: { status: "completed", result: { approved: false, note: request.note, revision: null, checkouts: 0, errors: 0 } } };
            }, context);
            return;
          }
          if (request?.status === "deploying") {
            const revision = `sim-${task.input.incidentId.toLowerCase()}-${task.input.commit.slice(0, 7)}`;
            await runtime.commit(async (tx) => {
              (await tx.doc(Deploys)).items[String(task.id)].revision = revision;
              await setDeployJobState(tx, runtime.conversationId, task.id, "running", "rollout", runtime.now());
              return { status: "running", checkpoint: { phase: "rollout", revision } };
            }, context);
            return;
          }
          await runtime.sleepUntil(runtime.now() + 400, task.state.checkpoint, context);
          return;
        }
      },
      rollout: async (task, runtime, context) => {
        const revision = task.state.checkpoint.revision;
        const wakeAt = task.state.checkpoint.wakeAt ?? runtime.now() + 1e3;
        if (runtime.now() < wakeAt) {
          await runtime.sleepUntil(wakeAt, { ...task.state.checkpoint, wakeAt }, context);
          return;
        }
        await runtime.commit(async (tx) => {
          (await tx.doc(Deploys)).items[String(task.id)].status = "verifying";
          await setDeployJobState(tx, runtime.conversationId, task.id, "running", "verify", runtime.now());
          return { status: "running", checkpoint: { phase: "verify", revision, liveAt: runtime.now() } };
        }, context);
      },
      verify: async (task, runtime, context) => {
        const checkpoint = task.state.checkpoint;
        const wakeAt = checkpoint.wakeAt ?? (checkpoint.liveAt ?? runtime.now()) + 1e3;
        if (runtime.now() < wakeAt) {
          await runtime.sleepUntil(wakeAt, { ...checkpoint, wakeAt }, context);
          return;
        }
        const checkouts = 3;
        const errors = 0;
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const request = doc.items[String(task.id)];
          request.status = errors === 0 ? "deployed" : "failed";
          request.verification = { checkouts, errors };
          await setDeployJobState(tx, runtime.conversationId, task.id, "completed", "verify", runtime.now());
          const incident = ops.incident(request.incidentId);
          incident.status = errors === 0 ? "closed" : "blocked";
          incident.deploy = { status: request.status, updatedAt: runtime.now() };
          incident.report.deployedRevision = errors === 0 ? checkpoint.revision : null;
          incident.summary = errors === 0 ? `${checkpoint.revision} passed simulated verification: ${checkouts} checkouts, ${errors} errors; incident closed.` : "Simulated verification failed.";
          incident.updatedAt = runtime.now();
          incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
          ops.saveIncident(incident);
          return { status: "terminal", outcome: errors === 0 ? { status: "completed", result: { approved: true, note: request.note, revision: checkpoint.revision, checkouts, errors } } : { status: "failed", error: { message: "Simulated verification failed" } } };
        }, context);
      }
    },
    abort: async (task, runtime, context) => {
      await runtime.commit(async (tx) => {
        const request = (await tx.doc(Deploys)).items[String(task.id)];
        if (request && ["awaiting_approval", "deploying", "verifying"].includes(request.status)) request.status = "cancelled";
        await setDeployJobState(tx, runtime.conversationId, task.id, "aborted", "approval", runtime.now());
        return { status: "terminal", outcome: { status: "aborted" } };
      }, context);
    }
  });
}
function createIncidentExtension(ops, deployTask, resolveIncident = (conversationId) => ops.incidentByConversation(conversationId)) {
  const ownIncident = (api) => resolveIncident(Number(api.conversationId));
  const queryLogs = defineTool({
    name: "query_logs",
    description: "Search the reviewed mock production log stream. Returns newest first, with Jev verdicts. Use full=true to inspect the complete reviewed entry.",
    parameters: obj({
      since_minutes: opt(int({ minimum: 1, maximum: 1440 })),
      service: opt(str()),
      route: opt(str()),
      status: opt(int()),
      revision: opt(str()),
      text: opt(str()),
      jev: opt(oneOf(["normal", "suspicious", "incident"])),
      limit: opt(int({ minimum: 1, maximum: 100 })),
      full: opt(bool())
    }),
    replay: "safe",
    execute: async (args) => ({ output: [{ type: "text", text: JSON.stringify(ops.queryLogs(args), null, 2) }] })
  });
  const logSummary = defineTool({
    name: "log_summary",
    description: "Aggregate traffic, errors, Jev verdicts, revisions and flagged fingerprints in the mock stream.",
    parameters: obj({ since_minutes: opt(int({ minimum: 1, maximum: 1440 })), service: opt(str()) }),
    replay: "safe",
    execute: async (args) => ({ output: [{ type: "text", text: ops.logSummary(args) }] })
  });
  const listIncidents = defineTool({
    name: "list_incidents",
    description: "List incidents opened by the watcher, with status and branch.",
    parameters: obj({}),
    replay: "safe",
    execute: async () => ({ output: [{ type: "text", text: JSON.stringify(ops.incidentRecords(), null, 2) }] })
  });
  const updateIncident = defineTool({
    name: "update_incident",
    description: "Advance your incident through investigating, root_cause_found, and fix_in_progress, in order. Use blocked if progress is impossible.",
    parameters: obj({
      status: oneOf(["investigating", "root_cause_found", "fix_in_progress", "blocked"]),
      summary: str({ description: "One or two sentences for the on-call engineer" }),
      root_cause: opt(str())
    }),
    replay: "safe",
    execute: async (args, api) => {
      const incident = await ownIncident(api);
      const previous = [...incident.timeline].reverse().find((entry) => entry.status !== "blocked")?.status ?? "starting";
      const reached = STAGES.indexOf(previous);
      const next = STAGES.indexOf(args.status);
      if (args.status !== "blocked" && next > reached + 1)
        throw Error(`Report ${STAGES[reached + 1]} first. Stages go in order and none can be skipped.`);
      incident.status = args.status;
      incident.summary = args.summary;
      if (args.root_cause) incident.report.rootCause = args.root_cause;
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      ops.saveIncident(incident);
      return { output: [{ type: "text", text: `${incident.id} is now ${incident.status}.` }] };
    }
  });
  const submitFix = defineTool({
    name: "submit_fix",
    description: "Require a regression test that fails on main and the full test suite to pass on the incident branch; then commit the fix for review.",
    parameters: obj({
      summary: str(),
      root_cause: str(),
      fix: str(),
      commit_message: str({ description: "fix(<area>): <change> (<incident id>)" })
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      if (!["fix_in_progress", "ready_for_review"].includes(incident.status))
        throw Error("Report fix_in_progress with update_incident first.");
      const proof = verifyAndCommit(incident.worktree, args.commit_message);
      incident.status = "ready_for_review";
      incident.summary = args.summary;
      incident.report = {
        rootCause: args.root_cause,
        fix: args.fix,
        tests: `Regression test on main: ${proof.before}
Full suite with fix: ${proof.after}`,
        commit: proof.head,
        diffStat: proof.diffStat,
        deployedRevision: null
      };
      incident.updatedAt = Date.now();
      incident.timeline.push({ at: incident.updatedAt, status: incident.status, summary: incident.summary });
      ops.saveIncident(incident);
      const cardKey = `${incident.id}:${proof.head}`;
      await api.commit(async (tx) => {
        const cards = await tx.doc(IncidentReviewCards);
        if (cards.items[cardKey]) return;
        cards.items[cardKey] = true;
        await tx.appendEntry(api.conversationId, {
          kind: "fleet.proactive.incident-review",
          data: {
            incidentId: incident.id,
            title: incident.title,
            service: incident.service,
            branch: incident.branch,
            commit: proof.head,
            summary: incident.summary,
            rootCause: incident.report.rootCause,
            fix: incident.report.fix,
            tests: incident.report.tests,
            diffStat: incident.report.diffStat,
            text: `Review ${incident.id} \xB7 ${incident.title}`
          }
        });
      }, context);
      return { output: [{ type: "text", text: `${incident.id} committed ${proof.head} on ${incident.branch}; ready for review.
${incident.report.tests}
${proof.diffStat}` }] };
    }
  });
  const deploy = defineTool({
    name: "deploy",
    description: "Request on-call approval after submit_fix. Runs only the durable simulated rollout and verification task; it cannot deploy externally.",
    parameters: obj({ summary: str({ description: "Why this reviewed fix is safe to simulate" }) }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      let taskId = await api.commit(async (tx) => {
        const id = await createDeployRun(tx, ops, deployTask, incident, {
          conversationId: api.conversationId,
          summary: args.summary,
          startedBy: "agent",
          owner: api.taskId,
          toolCallId: api.callId,
          now: Date.now()
        });
        const request = (await tx.doc(Deploys)).items[String(id)];
        incident.deploy = { status: request.status, ...request.note ? { note: request.note } : {}, updatedAt: Date.now() };
        incident.updatedAt = Date.now();
        ops.saveIncident(incident);
        return id;
      }, context);
      const existingTask = await api.getTask(taskId, context);
      if (!existingTask || existingTask.state.status === "terminal" && existingTask.state.outcome.status !== "completed") {
        taskId = await api.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const previous = doc.items[String(taskId)];
          if (!previous) throw Error("The interrupted deploy request disappeared.");
          const approved = previous.status === "deploying" || previous.status === "verifying";
          const id = await createDeployRun(tx, ops, deployTask, incident, {
            conversationId: api.conversationId,
            summary: previous.summary,
            startedBy: "agent",
            owner: api.taskId,
            toolCallId: api.callId,
            now: Date.now(),
            replace: true
          });
          previous.status = "failed";
          previous.note = "Previous durable task was orphaned; a replacement was created.";
          doc.items[String(id)] = {
            ...previous,
            id: Number(id),
            status: approved ? "deploying" : "awaiting_approval",
            decidedAt: approved ? previous.decidedAt : null
          };
          await setDeployJobState(tx, api.conversationId, id, approved ? "running" : "waiting", approved ? "rollout" : "approval", Date.now());
          incident.deploy = { status: approved ? "deploying" : "awaiting_approval", updatedAt: Date.now() };
          incident.updatedAt = Date.now();
          ops.saveIncident(incident);
          return id;
        }, context);
      }
      await api.details({ deployTaskId: Number(taskId) }, context);
      const outcome = await api.waitForTask(taskId, context);
      if (outcome.state.outcome.status === "completed" && outcome.state.outcome.result.approved) {
        const result = outcome.state.outcome.result;
        return { output: [{ type: "text", text: `Simulated rollout ${result.revision} verified ${result.checkouts} checkouts with ${result.errors} errors. No external deployment occurred.` }] };
      }
      if (outcome.state.outcome.status === "completed") {
        const note = outcome.state.outcome.result.note;
        return { output: [{ type: "text", text: `The engineer declined${note ? `: ${note}` : ""}. Nothing was deployed.` }] };
      }
      throw Error(`Simulated rollout ${outcome.state.outcome.status}.`);
    }
  });
  const opsDesk = defineExtension({
    name: "proactive-ops-desk",
    tools: [queryLogs, logSummary, listIncidents],
    sections: [section("ops_desk", () => "You are the Fleet Ops desk for the Lumen Market mock service. Jev reviews bounded mock production logs. Use query_logs, log_summary, and list_incidents to answer the on-call engineer. You do not edit code or deploy.", { tag: false })]
  });
  const blockedGit = /\bgit\s+(push|merge|rebase|switch|worktree|reset\s+--hard|branch\s+-[dDmM]|checkout\s+(-b|-B|main\b|master\b))/;
  const incidentAgent = defineExtension({
    name: "proactive-incident-agent",
    tools: [queryLogs, logSummary, updateIncident, submitFix, deploy],
    sections: [section("incident_playbook", () => "You investigate a mock production incident in an isolated reviewed worktree. Follow the initial playbook; never push, merge, rebase, switch branches, or touch main. Use the Ops tools for logs. Deployment is simulator-only.", { tag: false })],
    hooks: [hook(ToolTask, {
      beforeTool: (call) => {
        if (call.name !== "bash") return void 0;
        const command = String(call.arguments.command ?? "");
        if (!blockedGit.test(command)) return void 0;
        return { block: "Incident guard: stay on your incident branch. Push, merge, rebase, branch switching, and worktree changes are forbidden; a human reviews the branch." };
      }
    })]
  });
  return { opsDesk, incidentAgent };
}
function incidentPlaybook(incident) {
  return `Investigate ${incident.id}: ${incident.title}. Jev observed repeated ${incident.service} failures near revision ${incident.revision}. Work only in this isolated worktree on branch ${incident.branch}; main is the production baseline. Host shell is available but may not push, merge, rebase, switch branch, or alter worktrees.

1. Report investigating; summarize logs and query the matching full log rows.
2. Use git log/show and read the top stack frame to establish root cause.
3. Report root_cause_found, then fix_in_progress. Make the smallest fix and add a regression test under test/.
4. Call submit_fix: the test must fail on main and the entire suite must pass on this branch.
5. Summarize impact/root cause/fix/proof and call deploy; it waits for human approval and performs only a simulated rollout.

Be concise. Never deploy externally.`;
}

// ../../packs/proactive-ops/backend/proactive.ts
var QUESTIONS = {
  verdict: {
    type: "choice",
    instructions: "Classify this production log from Lumen Market for an on-call engineer.",
    criteria: {
      normal: "Routine expected output or expected client failures.",
      suspicious: "Unusual warning, slow query, or recoverable upstream issue.",
      incident: "Our code is failing real customers: exceptions, data loss, or core-flow 5xx."
    }
  },
  impact: { type: "noul", instructions: "Score customer impact from 0 (none) to 1 (severe)." }
};
var SEVERITIES = /* @__PURE__ */ new Set(["DEBUG", "INFO", "NOTICE", "WARNING", "ERROR", "CRITICAL"]);
var isObject2 = (value) => !!value && typeof value === "object" && !Array.isArray(value);
var clipped = (value, max) => value.length > max ? value.slice(0, max) : value;
var ProactiveOps = class _ProactiveOps extends EventEmitter {
  constructor(host, dataDir, ask, resolveJevCredential) {
    super();
    this.host = host;
    this.resolveJevCredential = resolveJevCredential;
    mkdirSync3(dataDir, { recursive: true, mode: 448 });
    this.db = new DatabaseSync2(join3(dataDir, "proactive-ops.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS logs(
        id INTEGER PRIMARY KEY AUTOINCREMENT, insert_id TEXT NOT NULL UNIQUE, ts TEXT NOT NULL,
        severity TEXT NOT NULL, service TEXT NOT NULL, revision TEXT NOT NULL, method TEXT, route TEXT,
        status INTEGER, latency_ms INTEGER, message TEXT NOT NULL, error_type TEXT, entry TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS verdicts(
        log_id INTEGER PRIMARY KEY, status TEXT NOT NULL, fingerprint TEXT NOT NULL, decision TEXT,
        probability REAL, probabilities TEXT, impact REAL, model TEXT, error TEXT, judged_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS incidents(id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS managed_incident_agents(session_id TEXT NOT NULL, agent_id INTEGER NOT NULL, incident_id TEXT NOT NULL REFERENCES incidents(id), PRIMARY KEY(session_id,agent_id));
      CREATE INDEX IF NOT EXISTS logs_ts ON logs(ts);
    `);
    this.ask = ask;
  }
  host;
  resolveJevCredential;
  db;
  jevAvailable = false;
  ask;
  inflight = /* @__PURE__ */ new Set();
  triggering = /* @__PURE__ */ new Set();
  closedState = false;
  admitting = true;
  opsHarness;
  pollTimer;
  demoTimer;
  running = false;
  cursor = 0;
  activeJudgments = 0;
  queue = [];
  demoSequence = Date.now();
  static async open(host, ask = askJev, templateDir = join3(host.packDir, "assets/mock-repo-template")) {
    const migration = await migrateLegacyState(host);
    const service = new _ProactiveOps(host, host.dataDir, ask, (provider) => host.credentials.read(provider, BACKGROUND_CONTEXT));
    try {
      service.jevAvailable = await service.hasJevCredentials();
      service.opsHarness = await ProactiveHarness.open(host, service, templateDir, migration.root);
      if (service.enabled && service.jevAvailable) service.start();
      return service;
    } catch (error) {
      service.db.close();
      throw error;
    }
  }
  contributions(session) {
    if (!this.opsHarness) throw Error("Proactive harness is not open");
    return this.opsHarness.sessionContributions(session);
  }
  ready(session) {
    return this.opsHarness.ready(session);
  }
  get enabled() {
    const setting = this.db.prepare("SELECT value FROM settings WHERE key='enabled'").get();
    return setting?.value === "1";
  }
  async hasJevCredentials() {
    return Boolean(
      process.env.TYPESAFE_API_KEY || process.env.OPENROUTER_API_KEY || await this.resolveJevCredential("typesafe") || await this.resolveJevCredential("openrouter")
    );
  }
  setEnabled(enabled) {
    this.db.prepare("INSERT INTO settings(key,value) VALUES('enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(enabled ? "1" : "0");
  }
  async activate(value) {
    if (typeof value !== "boolean") throw invalid("enabled must be a boolean");
    if (value) this.requireAdmission();
    if (value) {
      this.jevAvailable = await this.hasJevCredentials();
      if (!this.jevAvailable) {
        this.setEnabled(false);
        this.stop();
        this.emit("state");
        throw new ApiFault(
          "unavailable",
          "Jev needs a Typesafe or OpenRouter API key/provider credential (API key or OAuth)."
        );
      }
    }
    this.setEnabled(value);
    if (value) this.start();
    else {
      this.stop();
      await Promise.allSettled(this.inflight);
    }
    this.emit("state");
    return this.snapshot();
  }
  start() {
    if (this.running) return;
    this.running = true;
    const judged = this.db.prepare("SELECT COALESCE(MAX(log_id),0) AS id FROM verdicts").get().id;
    this.cursor = Math.max(0, judged - 500);
    this.pollTimer = setInterval(() => this.poll(), 300);
    this.pollTimer.unref();
    this.demoTimer = setInterval(() => this.emitDemoLog(), 2500);
    this.demoTimer.unref();
    this.poll();
  }
  stop() {
    clearInterval(this.pollTimer);
    clearInterval(this.demoTimer);
    this.pollTimer = void 0;
    this.demoTimer = void 0;
    this.running = false;
    this.queue = [];
  }
  emitDemoLog() {
    const sequence = ++this.demoSequence;
    const failed = sequence % 7 >= 4;
    const entry = {
      insertId: `fleet-demo-${sequence}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      severity: failed ? "ERROR" : "INFO",
      resource: { type: "cloud_run_revision", labels: { service_name: "lumen-checkout", revision_name: "demo-r1" } },
      httpRequest: { requestMethod: "POST", requestUrl: "/checkout", status: failed ? 500 : 200 },
      jsonPayload: { message: failed ? "checkout database exception during payment" : "checkout completed", ...failed ? { errorType: "DatabaseUnavailable" } : {} }
    };
    void this.ingest([entry]).catch((error) => console.error("[proactive demo source]", error));
  }
  poll() {
    if (!this.running) return;
    const rows = this.db.prepare(`
      SELECT l.* FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id
      WHERE l.id>? AND v.log_id IS NULL ORDER BY l.id LIMIT 100
    `).all(this.cursor);
    for (const record of rows) {
      const row = this.toRow(record);
      this.cursor = row.id;
      this.emit("log", row);
      if (Date.now() - Date.parse(row.ts) > 15 * 6e4) this.record(row, { status: "skipped", error: "Older than backlog window" });
      else this.queue.push(row);
    }
    this.pump();
  }
  pump() {
    while (this.running && this.activeJudgments < 3 && this.queue.length) {
      const row = this.queue.shift();
      this.activeJudgments++;
      const task = this.judge(row).finally(() => {
        this.activeJudgments--;
        this.inflight.delete(task);
        this.pump();
      });
      this.inflight.add(task);
    }
  }
  toRow(record) {
    return {
      id: Number(record.id),
      ts: String(record.ts),
      severity: String(record.severity),
      service: String(record.service),
      revision: String(record.revision),
      method: record.method,
      route: record.route,
      status: record.status,
      latencyMs: record.latency_ms,
      message: String(record.message),
      errorType: record.error_type,
      entry: JSON.parse(String(record.entry))
    };
  }
  fingerprint(row) {
    const kind = row.errorType ?? (row.status !== null && row.status >= 400 ? `HTTP ${row.status}` : row.message.replace(/\b(sku|order|user|cart|key|client|category)=\S+/g, "$1=*").replace(/\d+/g, "#").slice(0, 64));
    return [row.service, row.method ? `${row.method} ${row.route}` : null, kind].filter(Boolean).join(" \xB7 ");
  }
  record(row, fields) {
    const verdict = { logId: row.id, status: "judged", fingerprint: this.fingerprint(row), judgedAt: Date.now(), ...fields };
    this.db.prepare(`
      INSERT OR REPLACE INTO verdicts(log_id,status,fingerprint,decision,probability,probabilities,impact,model,error,judged_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)
    `).run(
      row.id,
      verdict.status,
      verdict.fingerprint,
      verdict.decision ?? null,
      verdict.probability ?? null,
      verdict.probabilities ? JSON.stringify(verdict.probabilities) : null,
      verdict.impact ?? null,
      verdict.model ?? null,
      verdict.error ?? null,
      verdict.judgedAt
    );
    this.emit("verdict", verdict);
    return verdict;
  }
  async judge(row) {
    try {
      const answers = await this.ask({
        service: row.service,
        severity: row.severity,
        revision: row.revision,
        method: row.method,
        route: row.route,
        status: row.status,
        message: row.message,
        jsonPayload: row.entry.jsonPayload ?? { message: row.message }
      }, QUESTIONS, void 0, this.resolveJevCredential);
      const answer = answers.verdict;
      const impact = answers.impact;
      const verdict = this.record(row, {
        decision: answer.choice,
        probability: answer.probabilities[answer.choice] ?? answer.confidence,
        probabilities: answer.probabilities,
        impact: impact.noul
      });
      await this.evaluate(verdict);
    } catch (error) {
      if (!this.closed) this.record(row, { status: "error", error: clipped(error instanceof Error ? error.message : String(error), 500) });
    }
  }
  async evaluate(verdict) {
    if (!this.running || !verdict.decision || verdict.decision === "normal" || verdict.decision === "incident" && (verdict.probability ?? 0) < 0.6 || this.triggering.has(verdict.fingerprint)) return;
    const threshold = verdict.decision === "incident" ? 3 : 5;
    const since = new Date(Date.now() - 5 * 6e4).toISOString();
    const hits = this.db.prepare(`
      SELECT l.id FROM logs l JOIN verdicts v ON v.log_id=l.id
      WHERE v.fingerprint=? AND v.decision=? AND l.ts>=? ORDER BY l.id DESC LIMIT 100
    `).all(verdict.fingerprint, verdict.decision, since);
    if (hits.length < threshold) return;
    this.triggering.add(verdict.fingerprint);
    try {
      await this.openIncident({ fingerprint: verdict.fingerprint, decision: verdict.decision, logIds: hits.map((hit) => hit.id) });
    } finally {
      this.triggering.delete(verdict.fingerprint);
    }
  }
  get acceptingWork() {
    return this.admitting && !this.closedState;
  }
  requireAdmission() {
    if (!this.acceptingWork) throw new ApiFault("conflict", "Proactive Ops is draining; new work is disabled");
  }
  async openIncident(trigger) {
    this.requireAdmission();
    if (this.db.prepare("SELECT 1 FROM incidents WHERE fingerprint=?").get(trigger.fingerprint)) return;
    const logIds = trigger.logIds.slice(-12);
    const rows = this.db.prepare(`SELECT * FROM logs WHERE id IN (${logIds.map(() => "?").join(",")}) ORDER BY id`).all(...logIds);
    const latest = this.toRow(rows.at(-1));
    const first = this.toRow(rows[0]);
    const seq = this.nextIncidentSequence();
    const id = `INC-${String(seq).padStart(4, "0")}`;
    const branch = `incident/${id.toLowerCase()}`;
    const worktree = join3(this.opsHarness.worktrees, id.toLowerCase());
    const title = `${latest.service}${latest.route ? ` ${latest.method} ${latest.route}` : ""}: ${latest.errorType ?? `HTTP ${latest.status ?? "anomaly"}`} ${trigger.decision} events`;
    const now = Date.now();
    const incident = {
      id,
      title,
      fingerprint: trigger.fingerprint,
      service: latest.service,
      status: "starting",
      summary: `Jev labeled ${logIds.length} rows ${trigger.decision}. Waiting for a session to start the managed incident agent.`,
      conversationId: null,
      branch,
      worktree,
      revision: latest.revision,
      openedAt: now,
      updatedAt: now,
      timeline: [{ at: now, status: "starting", summary: `Opened by the watcher: ${trigger.fingerprint}` }],
      report: { rootCause: null, fix: null, tests: null, commit: null, diffStat: null, deployedRevision: null },
      trigger: trigger.decision,
      evidence: { logIds, firstSeen: first.ts, revision: latest.revision, commit: null },
      deploy: { status: "not_requested", updatedAt: now }
    };
    incident.summary += ` Evidence ${first.ts}\u2013${latest.ts}; ${logIds.length} log rows.`;
    this.saveIncident(incident);
  }
  nextIncidentSequence() {
    const previous = Number(this.db.prepare("SELECT value FROM settings WHERE key='incident_seq'").get()?.value ?? 0);
    const next = previous + 1;
    this.db.prepare("INSERT INTO settings(key,value) VALUES('incident_seq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(next));
    return next;
  }
  async ingest(entries2) {
    this.requireAdmission();
    if (!Array.isArray(entries2) || entries2.length < 1 || entries2.length > 100) throw invalid("entries must contain 1 to 100 log entries");
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO logs(insert_id,ts,severity,service,revision,method,route,status,latency_ms,message,error_type,entry)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    let accepted = 0;
    this.db.exec("BEGIN");
    try {
      for (const raw of entries2) {
        if (!isObject2(raw) || typeof raw.insertId !== "string" || !raw.insertId || raw.insertId.length > 200 || typeof raw.timestamp !== "string" || !Number.isFinite(Date.parse(raw.timestamp)) || typeof raw.severity !== "string" || !SEVERITIES.has(raw.severity) || !isObject2(raw.resource) || typeof raw.resource.type !== "string" || !isObject2(raw.resource.labels) || raw.jsonPayload !== void 0 && !isObject2(raw.jsonPayload) || raw.labels !== void 0 && !isObject2(raw.labels) || raw.httpRequest !== void 0 && !isObject2(raw.httpRequest) || (JSON.stringify(raw) ?? "").length > 32e3)
          throw invalid("Each entry must be a bounded log entry with insertId, timestamp, severity, resource.labels, and object payloads");
        const entry = raw;
        const request = entry.httpRequest;
        if (request?.requestMethod !== void 0 && typeof request.requestMethod !== "string" || request?.requestUrl !== void 0 && typeof request.requestUrl !== "string" || request?.status !== void 0 && (!Number.isSafeInteger(request.status) || request.status < 100 || request.status > 599) || entry.jsonPayload?.message !== void 0 && typeof entry.jsonPayload.message !== "string")
          throw invalid("Log message or HTTP request fields have an invalid shape");
        const labels = entry.resource.labels;
        const result = insert.run(
          entry.insertId,
          entry.timestamp,
          entry.severity,
          clipped(String(labels.service_name ?? labels.service ?? "unknown"), 200),
          clipped(String(labels.revision_name ?? labels.revision ?? "unknown"), 200),
          request?.requestMethod ? clipped(request.requestMethod, 20) : null,
          request?.requestUrl ? clipped(request.requestUrl, 500) : null,
          request?.status ?? null,
          null,
          clipped(String(entry.jsonPayload?.message ?? ""), 4e3),
          typeof entry.jsonPayload?.errorType === "string" ? clipped(entry.jsonPayload.errorType, 200) : null,
          JSON.stringify(entry)
        );
        accepted += Number(result.changes);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    this.db.exec(`
      DELETE FROM verdicts WHERE log_id <= (SELECT COALESCE(MAX(id),0)-5000 FROM logs);
      DELETE FROM logs WHERE id <= (SELECT COALESCE(MAX(id),0)-5000 FROM logs);
    `);
    this.poll();
    return { accepted };
  }
  incidentRecords() {
    return this.db.prepare("SELECT value FROM incidents ORDER BY rowid DESC").all().map((row) => JSON.parse(row.value));
  }
  incident(id) {
    const incident = this.incidentRecords().find((item) => item.id === id);
    if (!incident) throw notFound(`No incident ${id}`);
    return incident;
  }
  incidentByConversation(conversationId) {
    const incident = this.incidentRecords().find((item) => item.conversationId === conversationId);
    if (!incident) throw notFound("This durable conversation does not own an incident");
    return incident;
  }
  bindManagedIncidentAgent(sessionId, agentId, incidentId) {
    const existing = this.db.prepare("SELECT incident_id FROM managed_incident_agents WHERE session_id=? AND agent_id=?").get(sessionId, agentId);
    if (existing && existing.incident_id !== incidentId)
      throw new ApiFault("conflict", "Agent is already mapped to a different incident");
    this.db.prepare("INSERT OR IGNORE INTO managed_incident_agents(session_id,agent_id,incident_id) VALUES(?,?,?)").run(sessionId, agentId, incidentId);
  }
  managedIncidentForAgent(sessionId, agentId) {
    const row = this.db.prepare("SELECT incident_id FROM managed_incident_agents WHERE session_id=? AND agent_id=?").get(sessionId, agentId);
    return row ? this.incident(row.incident_id) : void 0;
  }
  managedAgentForIncident(sessionId, incidentId) {
    const row = this.db.prepare("SELECT agent_id FROM managed_incident_agents WHERE session_id=? AND incident_id=?").get(sessionId, incidentId);
    return row?.agent_id;
  }
  saveIncident(incident) {
    this.db.prepare("INSERT INTO incidents(id,fingerprint,value) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(incident.id, incident.fingerprint, JSON.stringify(incident));
    this.emit("incident", incident);
  }
  queryLogs(raw) {
    const limit = Number.isSafeInteger(raw.limit) ? Math.max(1, Math.min(100, Number(raw.limit))) : 30;
    const since = new Date(Date.now() - Math.max(1, Math.min(1440, Number(raw.since_minutes) || 30)) * 6e4).toISOString();
    const rows = this.db.prepare(`
      SELECT l.*,v.status AS v_status,v.decision AS v_decision,v.probability AS v_probability,v.fingerprint AS v_fingerprint,v.error AS v_error
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id
      WHERE l.ts>=? AND (?='' OR l.service=?) AND (?='' OR l.route=?) AND (?=0 OR l.status=?)
        AND (?='' OR l.revision=?) AND (?='' OR l.message LIKE '%' || ? || '%') AND (?='' OR v.decision=?)
      ORDER BY l.id DESC LIMIT ?
    `).all(
      since,
      String(raw.service ?? ""),
      String(raw.service ?? ""),
      String(raw.route ?? ""),
      String(raw.route ?? ""),
      Number(raw.status ?? 0),
      Number(raw.status ?? 0),
      String(raw.revision ?? ""),
      String(raw.revision ?? ""),
      String(raw.text ?? ""),
      String(raw.text ?? ""),
      String(raw.jev ?? ""),
      String(raw.jev ?? ""),
      limit
    );
    return rows.map((record) => {
      const row = this.toRow(record);
      if (record.v_status) row.verdict = { logId: row.id, status: String(record.v_status), fingerprint: String(record.v_fingerprint), decision: record.v_decision, probability: record.v_probability, error: record.v_error, judgedAt: 0 };
      return raw.full === true ? row : { ...row, entry: void 0 };
    });
  }
  logSummary(raw) {
    const sinceMinutes = Math.max(1, Math.min(1440, Number(raw.since_minutes) || 15));
    const since = new Date(Date.now() - sinceMinutes * 6e4).toISOString();
    const service = String(raw.service ?? "");
    const rows = this.db.prepare(`
      SELECT COUNT(*) AS rows, SUM(CASE WHEN l.status>=500 THEN 1 ELSE 0 END) AS errors,
        SUM(CASE WHEN v.decision='incident' THEN 1 ELSE 0 END) AS incidents,
        SUM(CASE WHEN v.decision='suspicious' THEN 1 ELSE 0 END) AS suspicious
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id WHERE l.ts>=? AND (?='' OR l.service=?)
    `).get(since, service, service);
    const revisions = this.db.prepare(`SELECT revision,COUNT(*) AS rows FROM logs WHERE ts>=? AND (?='' OR service=?) GROUP BY revision ORDER BY rows DESC`).all(since, service, service);
    const fingerprints = this.db.prepare(`SELECT fingerprint,COUNT(*) AS rows FROM verdicts v JOIN logs l ON l.id=v.log_id WHERE l.ts>=? AND v.decision!='normal' GROUP BY fingerprint ORDER BY rows DESC LIMIT 20`).all(since);
    return JSON.stringify({ sinceMinutes, service: service || null, ...rows, revisions, fingerprints }, null, 2);
  }
  snapshot() {
    const records = this.db.prepare(`
      SELECT l.*,v.status AS v_status,v.fingerprint AS v_fingerprint,v.decision AS v_decision,
        v.probability AS v_probability,v.probabilities AS v_probabilities,v.impact AS v_impact,
        v.model AS v_model,v.error AS v_error,v.judged_at AS v_judged_at
      FROM logs l LEFT JOIN verdicts v ON v.log_id=l.id ORDER BY l.id DESC LIMIT 200
    `).all();
    const missingAuth = !this.jevAvailable;
    return {
      enabled: this.enabled,
      status: this.enabled && missingAuth ? "error" : this.enabled ? "active" : missingAuth ? "missing_jev_credentials" : "inactive",
      ...missingAuth ? { error: "Jev needs a Typesafe or OpenRouter API key/provider credential (API key or OAuth)." } : {},
      logs: records.reverse().map((record) => {
        const row = this.toRow(record);
        if (record.v_status) row.verdict = {
          logId: row.id,
          status: String(record.v_status),
          fingerprint: String(record.v_fingerprint),
          decision: record.v_decision,
          probability: record.v_probability,
          probabilities: record.v_probabilities ? JSON.parse(String(record.v_probabilities)) : void 0,
          impact: record.v_impact,
          model: record.v_model,
          error: record.v_error,
          judgedAt: Number(record.v_judged_at)
        };
        return row;
      }),
      incidents: this.incidentRecords()
    };
  }
  async requestDeploy(incidentId, summary) {
    this.requireAdmission();
    const incident = this.incident(incidentId);
    if (!incident.report.commit) throw new ApiFault("conflict", "Incident has no reviewed commit");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.requestDeploy(incidentId, incident.report.commit, summary);
  }
  async decide(id, approved, note) {
    if (typeof approved !== "boolean" || note !== void 0 && typeof note !== "string") throw invalid("approved must be boolean and note must be a string");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decide(id, approved, typeof note === "string" ? clipped(note, 2e3) : null);
  }
  async decideManaged(row, incidentId, approved, note) {
    if (typeof approved !== "boolean" || note !== void 0 && typeof note !== "string")
      throw invalid("approved must be a boolean and note must be a string");
    const agentId = this.managedAgentForIncident(row.id, incidentId);
    if (agentId === void 0) throw new ApiFault("conflict", "No incident agent exists in this session");
    if (!this.managedIncidentForAgent(row.id, agentId)) throw new ApiFault("conflict", "Incident agent ownership is invalid");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decideManaged(row, incidentId, approved, typeof note === "string" ? clipped(note, 2e3) : null);
  }
  async ensureAgent(row, request) {
    this.requireAdmission();
    if (request.kind === "ops-desk") {
      const managed2 = await row.ensureAgent({
        key: "ops-desk",
        name: "Proactive Ops Desk",
        agent: { instructions: "You are the Fleet Ops desk for the Lumen Market mock service. Use the proactive tools to answer the on-call engineer. You do not edit code or deploy." },
        policy: { requiredExtensions: ["proactive-ops-desk"], derivedAgent: "detach" }
      }, BACKGROUND_CONTEXT);
      return managed2.summary;
    }
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    const incident = this.incident(request.incidentId);
    this.opsHarness.prepareIncidentWorktree(incident);
    const key = `incident:${incident.id}`;
    const mapped = this.managedAgentForIncident(row.id, incident.id);
    if (mapped !== void 0) {
      const existing = await row.findAgent(key, BACKGROUND_CONTEXT);
      if (!existing || existing.summary.id !== mapped) throw new ApiFault("conflict", "Canonical incident identity is missing; recovery must reconcile it before creating agents");
    }
    const managed = await row.ensureAgent({
      key,
      name: `Incident ${incident.id}`,
      agent: {
        extensions: [CodingTools],
        cwd: incident.worktree,
        instructions: `Investigate ${incident.id}: ${incident.title}. Work only in isolated worktree ${incident.worktree} on branch ${incident.branch}. Never push, merge, rebase, switch branches, alter worktrees, or deploy externally. Deployment is simulated and approval-gated.`
      },
      policy: { lockCwd: true, requiredExtensions: ["proactive-incident-agent"], derivedAgent: "detach" }
    }, BACKGROUND_CONTEXT);
    const { conversation: agent, summary } = managed;
    this.bindManagedIncidentAgent(row.id, summary.id, incident.id);
    await agent.submit({
      type: "input",
      content: incidentPlaybook(incident),
      requestId: `managed-incident-${row.id}-${incident.id}-brief`,
      whenBusy: "followUp"
    }, BACKGROUND_CONTEXT);
    if (incident.report.commit) {
      const cardKey = `${incident.id}:${incident.report.commit}`;
      await agent.commit(async (tx) => {
        const cards = await tx.doc(IncidentReviewCards);
        if (cards.items[cardKey]) return;
        cards.items[cardKey] = true;
        await tx.appendEntry(agent.id, {
          kind: "fleet.proactive.incident-review",
          data: {
            incidentId: incident.id,
            title: incident.title,
            service: incident.service,
            branch: incident.branch,
            commit: incident.report.commit,
            summary: incident.summary,
            rootCause: incident.report.rootCause,
            fix: incident.report.fix,
            tests: incident.report.tests,
            diffStat: incident.report.diffStat,
            text: `Review ${incident.id} \xB7 ${incident.title}`
          }
        });
      }, BACKGROUND_CONTEXT);
    }
    return summary;
  }
  review(id) {
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.review(id);
  }
  async quiesce() {
    this.admitting = false;
    this.stop();
    await Promise.allSettled(this.inflight);
  }
  get closed() {
    return this.closedState;
  }
  async close() {
    if (this.closedState) return;
    await this.quiesce();
    this.closedState = true;
    this.db.close();
  }
};

// ../../packs/proactive-ops/backend/index.ts
var object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
var route = (fn) => (req, res, next) => {
  void Promise.resolve().then(() => fn(req, res)).catch(next);
};
async function register(host, context) {
  const proactive = await ProactiveOps.open(host);
  const streams = /* @__PURE__ */ new Set();
  const notify = () => host.events.notify();
  proactive.on("log", notify);
  proactive.on("verdict", notify);
  proactive.on("incident", notify);
  proactive.on("state", notify);
  const recovery = host.recoveryRouter;
  recovery.get("/proactive/state", (_req, res) => res.json(proactive.snapshot()));
  recovery.get("/proactive/events", (_req, res) => {
    streams.add(res);
    res.status(200).set({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    const send = (event, value) => res.write(`event: ${event}
data: ${JSON.stringify(value)}

`);
    send("snapshot", proactive.snapshot());
    const log = (row) => send("log", row);
    const verdict = (value) => send("verdict", value);
    const incident = (value) => send("incident", value);
    const state = () => send("snapshot", proactive.snapshot());
    proactive.on("log", log);
    proactive.on("verdict", verdict);
    proactive.on("incident", incident);
    proactive.on("state", state);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15e3);
    heartbeat.unref();
    res.on("close", () => {
      streams.delete(res);
      clearInterval(heartbeat);
      proactive.off("log", log);
      proactive.off("verdict", verdict);
      proactive.off("incident", incident);
      proactive.off("state", state);
    });
  });
  recovery.post("/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    res.json(await proactive.decide(req.params.id, body.approved, body.note));
  }));
  recovery.get("/proactive/incidents/:id", route(async (req, res) => res.json(proactive.incident(req.params.id))));
  recovery.get("/proactive/incidents/:id/review", route(async (req, res) => res.json(proactive.review(req.params.id))));
  recovery.post("/sessions/:s/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    const session = await host.sessions.resolve(req.params.s, context);
    res.json(await proactive.decideManaged(session, req.params.id, body.approved, body.note));
  }));
  host.router.post("/proactive/logs", route(async (req, res) => res.json(await proactive.ingest(object(req.body).entries))));
  host.router.patch("/packs/proactive-ops", route(async (req, res) => res.json(await proactive.activate(object(req.body).enabled))));
  host.router.post("/sessions/:s/proactive/agents", route(async (req, res) => {
    const body = object(req.body);
    if (body.kind !== "ops-desk" && body.kind !== "incident") throw invalid('kind must be "ops-desk" or "incident"');
    const incidentId = body.incidentId;
    if (body.kind === "incident" && (typeof incidentId !== "string" || !incidentId)) throw invalid("incidentId is required for incident agents");
    const session = await host.sessions.resolve(req.params.s, context);
    res.json(await proactive.ensureAgent(session, body.kind === "incident" ? { kind: "incident", incidentId } : { kind: "ops-desk" }));
  }));
  return {
    session: async (session) => proactive.contributions(session),
    ready: async (session) => proactive.ready(session),
    quiesce: async () => proactive.quiesce(),
    dispose: async () => {
      for (const response of streams) response.end();
      streams.clear();
      await proactive.close();
      proactive.removeAllListeners();
    }
  };
}
export {
  register
};
