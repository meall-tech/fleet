var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../../packs/proactive-ops/backend/index.ts
import { join as join4 } from "node:path";

// src/proactive.ts
import { EventEmitter } from "node:events";

// node_modules/@earendil-works/chord/dist/context/index.js
var ABORT_SIGNAL_CONTEXT_KEY = Object.freeze({
  token: /* @__PURE__ */ Symbol("chord.abortSignal")
});
var BaseContext = class {
  get abortSignal() {
    return this.value(ABORT_SIGNAL_CONTEXT_KEY);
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
  if (signal.aborted)
    return Promise.reject(abortError(signal));
  return new Promise((resolve5, reject) => {
    const onAbort = () => reject(abortError(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then((value) => {
      signal.removeEventListener("abort", onAbort);
      resolve5(value);
    }, (error) => {
      signal.removeEventListener("abort", onAbort);
      reject(error);
    });
  });
}
function abortError(signal) {
  const reason = signal.reason;
  return reason instanceof Error ? reason : new DOMException("The operation was aborted", "AbortError");
}

// src/proactive.ts
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import { mkdirSync as mkdirSync3 } from "node:fs";
import { join as join3, resolve as resolve4 } from "node:path";

// src/jev.ts
var RETRY = /* @__PURE__ */ new Set([429, 502, 503, 529]);
async function askJev(state2, questions, signal, resolveCredential) {
  const typesafeKey = process.env.TYPESAFE_API_KEY || await resolveCredential?.("typesafe");
  const openrouterKey = process.env.OPENROUTER_API_KEY || await resolveCredential?.("openrouter");
  const [endpoint, key, model] = typesafeKey ? ["https://api.typesafe.ai/v1/systemone", typesafeKey, "jev-latest"] : openrouterKey ? ["https://openrouter.ai/api/alpha/decisions", openrouterKey, "~typesafe/jev-latest"] : [];
  if (!endpoint) throw Error("Jev needs a TypeSafe/OpenRouter API key or provider credential");
  const body = JSON.stringify({ model, state: state2, questions });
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

// node_modules/@earendil-works/chord/dist/json.js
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
      for (let index3 = 0; index3 < value.length; index3++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index3);
        if (descriptor === void 0 || !descriptor.enumerable || !("value" in descriptor)) {
          throw new TypeError("Value must contain strict JSON enumerable indexed data properties");
        }
        defineData(result2, String(index3), copy(descriptor.value, active, omitUndefinedProperties));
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

// node_modules/@earendil-works/chord/dist/delta/apply-immutable-trusted.js
var DATA_DESCRIPTOR2 = {
  value: void 0,
  writable: true,
  enumerable: true,
  configurable: true
};
function applyImmutableTrusted(target, operations) {
  let root = target;
  const owned = /* @__PURE__ */ new WeakSet();
  for (const operation of operations) {
    if (operation[0] === "r") {
      root = operation[1];
      continue;
    }
    if (operation[0] === "p" || operation[0] === "m") {
      const copied2 = copyPath(root, operation[1], operation[1].length, owned);
      root = copied2.root;
      if (!Array.isArray(copied2.target))
        throw new TypeError("Trusted array operation target is not an array");
      if (operation[0] === "p")
        spliceTrusted(copied2.target, operation[2], operation[3], operation[4]);
      else
        permuteTrusted(copied2.target, operation[2]);
      continue;
    }
    const path = operation[1];
    const copied = copyPath(root, path, path.length - 1, owned);
    root = copied.root;
    const key = path[path.length - 1];
    switch (operation[0]) {
      case "s":
        defineData2(copied.target, key, operation[2]);
        break;
      case "d":
        if (Array.isArray(copied.target)) {
          if (typeof key !== "number")
            throw new TypeError("Trusted array deletion key is not numeric");
          spliceTrusted(copied.target, key, 1, []);
        } else
          Reflect.deleteProperty(copied.target, key);
        break;
      case "a": {
        const current = read(copied.target, key);
        if (typeof current !== "string")
          throw new TypeError("Trusted append target is not a string");
        defineData2(copied.target, key, `${current}${operation[2]}`);
        break;
      }
      case "t": {
        const current = read(copied.target, key);
        if (typeof current !== "string")
          throw new TypeError("Trusted truncate target is not a string");
        defineData2(copied.target, key, current.slice(operation[2]));
        break;
      }
    }
  }
  return root;
}
function copyPath(root, path, length, owned) {
  if (!isContainer(root))
    throw new TypeError("Trusted operation root is not a container");
  let copiedRoot = root;
  if (!owned.has(root)) {
    copiedRoot = shallowCopy(root);
    owned.add(copiedRoot);
  }
  let destination = copiedRoot;
  for (let index3 = 0; index3 < length; index3++) {
    const segment = path[index3];
    const child = read(destination, segment);
    if (!isContainer(child))
      throw new TypeError("Trusted operation path is not a container");
    if (owned.has(child)) {
      destination = child;
      continue;
    }
    const copy2 = shallowCopy(child);
    defineData2(destination, segment, copy2);
    owned.add(copy2);
    destination = copy2;
  }
  return { root: copiedRoot, target: destination };
}
function shallowCopy(value) {
  if (Array.isArray(value))
    return Array.from(value);
  const result = Object.create(Object.getPrototypeOf(value) === null ? null : Object.prototype);
  for (const key of Object.keys(value))
    defineData2(result, key, value[key]);
  return result;
}
function read(target, key) {
  return target[key];
}
function defineData2(target, key, value) {
  DATA_DESCRIPTOR2.value = value;
  Object.defineProperty(target, key, DATA_DESCRIPTOR2);
  DATA_DESCRIPTOR2.value = void 0;
}
function spliceTrusted(target, start, remove, items) {
  const oldLength = target.length;
  const delta = items.length - remove;
  if (delta > 0) {
    target.length = oldLength + delta;
    target.copyWithin(start + items.length, start + remove, oldLength);
  } else if (delta < 0) {
    target.copyWithin(start + items.length, start + remove, oldLength);
    target.length = oldLength + delta;
  }
  for (let index3 = 0; index3 < items.length; index3++)
    defineData2(target, start + index3, items[index3]);
}
function permuteTrusted(target, permutation) {
  if (target.length !== permutation.length)
    throw new TypeError("Trusted permutation length mismatch");
  const previous = target.slice();
  for (let index3 = 0; index3 < permutation.length; index3++)
    target[index3] = previous[permutation[index3]];
}
function isContainer(value) {
  return value !== null && typeof value === "object";
}

// node_modules/@earendil-works/chord/dist/delta/tracker.js
var NODE = /* @__PURE__ */ Symbol("chord.delta.overlay.node");
var PREPARED = /* @__PURE__ */ new WeakMap();
var RELEASED = {};
var ARRAY_MUTATORS = /* @__PURE__ */ new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "reverse",
  "sort",
  "fill",
  "copyWithin"
]);
var MAX_DELTA_OPERATIONS = 4096;
var MAX_SIMPLE_OBJECT_NODES = 128;
var DATA_DESCRIPTOR3 = {
  value: void 0,
  writable: true,
  enumerable: true,
  configurable: true
};
var PreparedImpl = class {
  #context;
  value;
  base;
  ops;
  constructor(context, value, operations) {
    this.#context = context;
    this.value = value;
    this.base = context.baseValue;
    this.ops = operations;
    PREPARED.set(this, context);
  }
  get baseRevision() {
    return this.#context.baseRevision;
  }
  abort() {
    abortContext(this.#context);
  }
};
var ChangeImpl = class {
  #context;
  #preparedStatus;
  #settled = false;
  constructor(context) {
    this.#context = context;
  }
  get state() {
    const state2 = this.#context?.root?.proxy;
    if (state2 === void 0)
      throw new TypeError("Cannot use a settled overlay");
    return state2;
  }
  prepare() {
    if (this.#settled)
      throw new Error("Change has already been settled");
    const context = this.#context;
    assertWritable(context);
    context.status.value = "prepared";
    try {
      if (!context.replacement)
        context.ops = context.dirty.length === 0 ? [] : emitOperations(context);
      const prepared = materializePrepared(context);
      this.#preparedStatus = context.status;
      this.#settled = true;
      return prepared;
    } catch (error) {
      context.status.value = "aborted";
      clearContext(context);
      this.#settled = true;
      throw error;
    } finally {
      this.#context = void 0;
    }
  }
  abort() {
    if (this.#settled) {
      if (this.#preparedStatus?.value === "prepared")
        this.#preparedStatus.value = "aborted";
      this.#preparedStatus = void 0;
      return;
    }
    this.#settled = true;
    abortContext(this.#context);
    this.#context = void 0;
  }
};
var TrackerImpl = class {
  #owner = {};
  #contexts = /* @__PURE__ */ new Set();
  #selfRef;
  #value;
  #revision = 0;
  #pruneBudget = 256;
  constructor(initial) {
    this.#value = initial;
    this.#selfRef = new WeakRef(this);
  }
  get value() {
    return this.#value;
  }
  get revision() {
    return this.#revision;
  }
  beginChange() {
    const context = createContext(this.#selfRef, this.#owner, this.#revision, this.#value, false, this.#value);
    this.#register(context);
    return new ChangeImpl(context);
  }
  prepareReplace(value) {
    const context = createContext(this.#selfRef, this.#owner, this.#revision, value, true, this.#value);
    context.status.value = "prepared";
    this.#register(context);
    try {
      return materializePrepared(context);
    } catch (error) {
      context.status.value = "aborted";
      clearContext(context);
      throw error;
    }
  }
  adopt(prepared) {
    const context = PREPARED.get(prepared);
    if (context?.owner !== this.#owner)
      throw new Error("Prepared change belongs to a different tracker");
    if (context.status.value === "consumed")
      throw new Error("Prepared change has already been used");
    if (context.status.value === "aborted")
      throw new Error("Prepared change has been aborted");
    if (context.status.value === "stale")
      throw new Error("Prepared change is stale");
    if (context.status.value !== "prepared")
      throw new Error("Prepared change is not ready");
    if (context.baseRevision !== this.#revision) {
      context.status.value = "stale";
      clearContext(context);
      throw new Error("Prepared change is stale");
    }
    if (this.#value !== prepared.base) {
      context.status.value = "stale";
      throw new Error("Prepared change is stale");
    }
    this.#value = prepared.value;
    context.status.value = "consumed";
    this.#revision += 1;
    this.#invalidate(context);
  }
  releaseContext(context) {
    if (context.registryRef !== void 0)
      this.#contexts.delete(context.registryRef);
    context.registryRef = void 0;
  }
  #register(context) {
    const reference = new WeakRef(context);
    context.registryRef = reference;
    this.#contexts.add(reference);
    this.#pruneBudget -= 1;
    if (this.#pruneBudget === 0) {
      this.#prune();
      this.#pruneBudget = Math.max(256, this.#contexts.size);
    }
  }
  #prune() {
    for (const reference of this.#contexts) {
      if (reference.deref() === void 0)
        this.#contexts.delete(reference);
    }
  }
  #invalidate(winner) {
    for (const reference of this.#contexts) {
      const context = reference.deref();
      if (context === void 0 || context === winner)
        continue;
      if (context.status.value === "open" || context.status.value === "prepared")
        context.status.value = "stale";
      releaseOverlayReferences(context);
    }
    this.#contexts.clear();
    this.#pruneBudget = 256;
  }
  replacementBase(context) {
    return context.baseRevision === this.#revision ? this.#value : void 0;
  }
};
function track(initial) {
  return new TrackerImpl(initial);
}
function materializePrepared(context) {
  const operations = ensureOperations(context);
  const base = context.baseValue;
  const value = operations.length === 0 ? base : context.simpleObjectMaterialization ? cloneNode(context.root) : materializeOperations(base, operations);
  const prepared = new PreparedImpl(context, value, operations);
  if (context.nodes.length > 4096)
    releaseOverlayReferences(context);
  else
    clearContext(context);
  return prepared;
}
function materializeOperations(base, operations) {
  for (const operation of operations) {
    if (operation[0] === "p" || operation[0] === "m")
      return applyImmutable(base, operations);
  }
  return applyImmutableTrusted(base, operations);
}
function createContext(tracker, owner, baseRevision, root, replacement, base) {
  const context = {
    owner,
    tracker,
    baseRevision,
    status: { value: "open" },
    root: void 0,
    bases: [],
    stored: [],
    dirty: [],
    nodes: [],
    rawNodes: /* @__PURE__ */ new WeakMap(),
    ops: void 0,
    replacement,
    replacementNoop: false,
    baseValue: base,
    overlayReleased: false,
    simpleObjectMaterialization: false,
    registryRef: void 0
  };
  context.root = createNode(context, root, void 0);
  return context;
}
var sharedObjectHandler = {
  deleteProperty(target, property) {
    return deleteProperty(nodeForTarget(target), property);
  },
  defineProperty(target) {
    assertWritable(nodeForTarget(target).context);
    throw new TypeError("Defining overlay properties is not supported");
  },
  get(target, property) {
    if (property === "then") {
      const node2 = target[NODE];
      if (node2 === void 0 || isSettledContext(node2.context))
        return void 0;
    }
    const node = nodeForTarget(target);
    if (property === NODE)
      return node;
    return getProperty(node, property);
  },
  getOwnPropertyDescriptor(target, property) {
    return getDescriptor(nodeForTarget(target), property);
  },
  getPrototypeOf(target) {
    const node = nodeForTarget(target);
    assertReadable(node.context);
    return Object.getPrototypeOf(nodeBase(node));
  },
  has(target, property) {
    return hasProperty(nodeForTarget(target), property);
  },
  isExtensible(target) {
    assertReadable(nodeForTarget(target).context);
    return true;
  },
  ownKeys(target) {
    return ownKeys(nodeForTarget(target));
  },
  preventExtensions(target) {
    assertWritable(nodeForTarget(target).context);
    throw new TypeError("Overlays cannot be made non-extensible");
  },
  set(target, property, value) {
    return setProperty(nodeForTarget(target), property, value);
  },
  setPrototypeOf(target) {
    assertWritable(nodeForTarget(target).context);
    throw new TypeError("Changing an overlay prototype is not supported");
  }
};
var sharedArrayHandler = sharedObjectHandler;
function createNode(context, base, parent, parentKind = 0, parentKey = "", parentSource = void 0, parentPlacement = false) {
  const existing = context.rawNodes.get(base);
  if (existing !== void 0)
    return existing;
  const target = Array.isArray(base) ? [] : {};
  const baseIndex = context.bases.length;
  const parentIndex = parent?.baseIndex ?? -1;
  context.bases.push(base);
  const node = {
    context,
    baseIndex,
    parentIndex,
    parentKind,
    parentKey,
    parentPlacement,
    target,
    proxy: target
  };
  if (parentSource !== void 0)
    node.parentSource = parentSource;
  target[NODE] = node;
  node.proxy = new Proxy(target, Array.isArray(base) ? sharedArrayHandler : sharedObjectHandler);
  context.rawNodes.set(base, node);
  context.nodes.push(node);
  return node;
}
function nodeBase(node) {
  return node.context.bases[node.baseIndex];
}
function nodeParent(node) {
  return node.parentIndex < 0 ? void 0 : node.context.nodes[node.parentIndex];
}
function storeValue(context, value) {
  if (!isContainer2(value))
    return value;
  const index3 = context.stored.length;
  context.stored.push(value);
  return { index: index3 };
}
function storedValue(context, reference) {
  return typeof reference === "object" && reference !== null ? context.stored[reference.index] : reference;
}
function replaceStoredValue(context, reference, value) {
  if (isContainer2(value)) {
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
function releaseStoredValue(context, reference) {
  if (typeof reference === "object" && reference !== null)
    context.stored[reference.index] = RELEASED;
}
function nodeForTarget(target) {
  const node = target[NODE];
  if (node === void 0)
    throw new TypeError("Cannot use a settled overlay");
  return node;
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
function getProperty(node, property) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    const overlay = arrayOverlay(node);
    if (property === "length")
      return arrayLength(overlay);
    if (ARRAY_MUTATORS.has(property))
      return arrayMutators[property];
    const index3 = arrayIndex(property);
    if (index3 !== void 0)
      return getArrayIndex(node, index3);
    return Reflect.get(Array.prototype, property, node.proxy);
  }
  if (typeof property === "symbol")
    return Reflect.get(nodeBase(node), property, node.proxy);
  const key = String(property);
  if (!objectHas(node, key)) {
    if (isObjectDeleted(node, key) || Object.hasOwn(nodeBase(node), key))
      return void 0;
    return Reflect.get(nodeBase(node), property, node.proxy);
  }
  const value = objectValue(node, key);
  if (!isContainer2(value))
    return value;
  return createNode(node.context, value, node, 0, key, void 0, hasObjectWrite(node, key)).proxy;
}
function getArrayIndex(node, index3) {
  const overlay = arrayOverlay(node);
  if (index3 >= arrayLength(overlay))
    return void 0;
  const piece = locatePiece(overlay, index3);
  const sourceIndex = piece.start + piece.step * overlay.locatedOffset;
  const value = entryValueAt(node, piece, sourceIndex);
  if (!isContainer2(value))
    return value;
  return createNode(node.context, value, node, piece.kind === "base" ? 1 : 2, sourceIndex, piece.kind === "insert" ? piece.source : void 0, piece.kind === "insert" || hasEntryOverrideAt(overlay, piece, sourceIndex)).proxy;
}
function setProperty(node, property, supplied) {
  assertWritable(node.context);
  if (typeof property === "symbol")
    throw new TypeError("Symbol writes are not supported");
  if (Array.isArray(nodeBase(node))) {
    if (property === "length") {
      setArrayLength(node, toArrayLength(supplied));
      return true;
    }
    const index3 = arrayIndex(property);
    if (index3 === void 0)
      throw new TypeError("Only array indices and length can be written");
    if (index3 > arrayLength(arrayOverlay(node)))
      throw new TypeError("Overlay arrays cannot contain holes");
    setArrayIndex(node, index3, clonePlacement(supplied));
    return true;
  }
  const key = String(property);
  if (supplied === void 0)
    return deleteProperty(node, key);
  const stored = clonePlacement(supplied);
  const current = objectValue(node, key);
  const wasDeleted = isObjectDeleted(node, key);
  if (!wasDeleted && !isContainer2(stored) && current === stored)
    return true;
  setObjectWrite(node, key, stored);
  if (wasDeleted && Object.hasOwn(nodeBase(node), key)) {
    if (node.readded === void 0)
      node.readded = /* @__PURE__ */ new Set();
    node.readded.add(key);
  }
  deleteObjectDeletion(node, key);
  markDirty(node);
  return true;
}
function deleteProperty(node, property) {
  assertWritable(node.context);
  if (typeof property === "symbol")
    throw new TypeError("Symbol writes are not supported");
  if (Array.isArray(nodeBase(node)))
    throw new TypeError("Overlay arrays cannot contain holes");
  const key = String(property);
  if (!objectHas(node, key))
    return true;
  deleteObjectWrite(node, key);
  node.readded?.delete(key);
  setObjectDeletion(node, key);
  markDirty(node);
  return true;
}
function hasProperty(node, property) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    if (property === "length")
      return true;
    const index3 = arrayIndex(property);
    if (index3 !== void 0)
      return index3 < arrayLength(arrayOverlay(node));
    return property in Array.prototype;
  }
  return typeof property === "symbol" ? property in nodeBase(node) : objectHas(node, String(property));
}
function ownKeys(node) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    const length = arrayLength(arrayOverlay(node));
    const keys2 = new Array(length + 1);
    for (let index3 = 0; index3 < length; index3++)
      keys2[index3] = String(index3);
    keys2[length] = "length";
    return keys2;
  }
  let existingKeysOnly = node.deleteKey === void 0 && node.deletes === void 0 && node.readded === void 0 && (node.writeKey === void 0 || Object.hasOwn(nodeBase(node), node.writeKey));
  if (existingKeysOnly && node.writes !== void 0) {
    for (const key of node.writes.keys()) {
      if (!Object.hasOwn(nodeBase(node), key)) {
        existingKeysOnly = false;
        break;
      }
    }
  }
  if (existingKeysOnly)
    return Object.keys(nodeBase(node));
  const keys = Object.keys(nodeBase(node)).filter((key) => !isObjectDeleted(node, key) && !node.readded?.has(key));
  const seen = new Set(keys);
  if (node.writeKey !== void 0 && !seen.has(node.writeKey)) {
    keys.push(node.writeKey);
    seen.add(node.writeKey);
  }
  if (node.writes !== void 0) {
    for (const key of node.writes.keys()) {
      if (seen.has(key))
        continue;
      keys.push(key);
      seen.add(key);
    }
  }
  const indices = [];
  const strings = [];
  for (const key of keys) {
    const index3 = arrayIndex(key);
    if (index3 === void 0)
      strings.push(key);
    else
      indices.push(index3);
  }
  indices.sort((left, right) => left - right);
  return [...indices.map(String), ...strings];
}
function getDescriptor(node, property) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    if (property === "length") {
      const length = arrayLength(arrayOverlay(node));
      node.target.length = length;
      return Reflect.getOwnPropertyDescriptor(node.target, "length");
    }
    const index3 = arrayIndex(property);
    if (index3 === void 0 || index3 >= arrayLength(arrayOverlay(node)))
      return void 0;
  } else {
    if (typeof property === "symbol" || !objectHas(node, String(property)))
      return void 0;
  }
  return {
    configurable: true,
    enumerable: true,
    writable: node.context.status.value === "open",
    value: getProperty(node, property)
  };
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
function deleteObjectWrite(node, key) {
  if (node.writeKey === key) {
    node.writeKey = void 0;
    releaseStoredValue(node.context, node.writeValue);
    node.writeValue = void 0;
  } else {
    const reference = node.writes?.get(key);
    if (reference !== void 0)
      releaseStoredValue(node.context, reference);
    node.writes?.delete(key);
  }
}
function isObjectDeleted(node, key) {
  return node.deleteKey === key || (node.deletes?.has(key) ?? false);
}
function setObjectDeletion(node, key) {
  if (node.deletes !== void 0) {
    node.deletes.add(key);
    return;
  }
  if (node.deleteKey === void 0 || node.deleteKey === key) {
    node.deleteKey = key;
    return;
  }
  node.deletes = /* @__PURE__ */ new Set();
  node.deletes.add(node.deleteKey);
  node.deletes.add(key);
  node.deleteKey = void 0;
}
function deleteObjectDeletion(node, key) {
  if (node.deleteKey === key)
    node.deleteKey = void 0;
  else
    node.deletes?.delete(key);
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
function arrayOverlay(node) {
  if (node.array !== void 0)
    return node.array;
  const base = nodeBase(node);
  const overlay = {
    root: void 0,
    pieces: void 0,
    baseOverrides: void 0,
    insertOverrides: void 0,
    structural: false,
    generation: 0,
    plan: void 0,
    seed: 2654435769,
    locatedOffset: 0,
    baseLocations: void 0,
    insertLocations: void 0
  };
  if (base.length > 0)
    overlay.root = createPieceNode(overlay, { kind: "base", start: 0, length: base.length, step: 1 });
  node.array = overlay;
  return overlay;
}
function baseOverridesForWrite(overlay) {
  if (overlay.baseOverrides === void 0)
    overlay.baseOverrides = /* @__PURE__ */ new Map();
  return overlay.baseOverrides;
}
function insertOverridesForWrite(overlay) {
  if (overlay.insertOverrides === void 0)
    overlay.insertOverrides = /* @__PURE__ */ new Map();
  return overlay.insertOverrides;
}
function nextPiecePriority(overlay) {
  let value = overlay.seed;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  overlay.seed = value >>> 0;
  return overlay.seed;
}
function treeElements(node) {
  return node?.elements ?? 0;
}
function updatePieceNode(node) {
  node.elements = treeElements(node.left) + node.piece.length + treeElements(node.right);
}
function createPieceNode(overlay, piece) {
  return { piece, left: void 0, right: void 0, priority: nextPiecePriority(overlay), elements: piece.length };
}
function mergePieceTrees(left, right) {
  if (left === void 0)
    return right;
  if (right === void 0)
    return left;
  if (left.priority >= right.priority) {
    left.right = mergePieceTrees(left.right, right);
    updatePieceNode(left);
    return left;
  }
  right.left = mergePieceTrees(left, right.left);
  updatePieceNode(right);
  return right;
}
function splitPieceTree(overlay, root, index3) {
  if (root === void 0)
    return [void 0, void 0];
  const leftLength = treeElements(root.left);
  if (index3 < leftLength) {
    const [left, right] = splitPieceTree(overlay, root.left, index3);
    root.left = right;
    updatePieceNode(root);
    return [left, root];
  }
  const pieceEnd = leftLength + root.piece.length;
  if (index3 > pieceEnd) {
    const [left, right] = splitPieceTree(overlay, root.right, index3 - pieceEnd);
    root.right = left;
    updatePieceNode(root);
    return [root, right];
  }
  if (index3 === leftLength) {
    const left = root.left;
    root.left = void 0;
    updatePieceNode(root);
    return [left, root];
  }
  if (index3 === pieceEnd) {
    const right = root.right;
    root.right = void 0;
    updatePieceNode(root);
    return [root, right];
  }
  const offset = index3 - leftLength;
  const first = { ...root.piece, length: offset };
  const second = {
    ...root.piece,
    start: root.piece.start + root.piece.step * offset,
    length: root.piece.length - offset
  };
  return [
    mergePieceTrees(root.left, createPieceNode(overlay, first)),
    mergePieceTrees(createPieceNode(overlay, second), root.right)
  ];
}
function leftmostPieceNode(node) {
  while (node.left !== void 0)
    node = node.left;
  return node;
}
function rightmostPieceNode(node) {
  while (node.right !== void 0)
    node = node.right;
  return node;
}
function mergeablePieces(left, right) {
  if (left.kind !== right.kind)
    return false;
  if (left.kind === "insert" && left.source !== right.source)
    return false;
  if (left.length === 1 && right.length === 1)
    return Math.abs(right.start - left.start) === 1;
  return left.step === right.step && left.start + left.step * left.length === right.start;
}
function joinNormalized(overlay, left, right) {
  if (left === void 0)
    return right;
  if (right === void 0)
    return left;
  const leftPiece = rightmostPieceNode(left).piece;
  const rightPiece = leftmostPieceNode(right).piece;
  if (!mergeablePieces(leftPiece, rightPiece))
    return mergePieceTrees(left, right);
  const [leftRest] = splitPieceTree(overlay, left, treeElements(left) - leftPiece.length);
  const [, rightRest] = splitPieceTree(overlay, right, rightPiece.length);
  const step = leftPiece.length === 1 ? rightPiece.start - leftPiece.start : leftPiece.step;
  const combined = leftPiece.kind === "base" ? { kind: "base", start: leftPiece.start, length: leftPiece.length + rightPiece.length, step } : {
    kind: "insert",
    source: leftPiece.source,
    start: leftPiece.start,
    length: leftPiece.length + rightPiece.length,
    step
  };
  return joinNormalized(overlay, joinNormalized(overlay, leftRest, createPieceNode(overlay, combined)), rightRest);
}
function flattenPieceTree(node, output) {
  if (node === void 0)
    return;
  flattenPieceTree(node.left, output);
  output.push(node.piece);
  flattenPieceTree(node.right, output);
}
function piecesOf(overlay) {
  if (overlay.pieces === void 0) {
    overlay.pieces = [];
    flattenPieceTree(overlay.root, overlay.pieces);
  }
  return overlay.pieces;
}
function treeFromPieces(overlay, pieces) {
  mergePieces(pieces);
  let root;
  for (const piece of pieces)
    root = mergePieceTrees(root, createPieceNode(overlay, piece));
  return root;
}
function replaceAllPieces(overlay, pieces) {
  overlay.root = treeFromPieces(overlay, pieces);
  overlay.pieces = void 0;
  overlay.baseLocations = void 0;
  overlay.insertLocations = void 0;
}
function arrayLength(overlay) {
  return treeElements(overlay.root);
}
function locatePiece(overlay, index3) {
  let node = overlay.root;
  while (node !== void 0) {
    const leftLength = treeElements(node.left);
    if (index3 < leftLength)
      node = node.left;
    else if (index3 >= leftLength + node.piece.length) {
      index3 -= leftLength + node.piece.length;
      node = node.right;
    } else {
      overlay.locatedOffset = index3 - leftLength;
      return node.piece;
    }
  }
  throw new RangeError("Array overlay index is out of range");
}
function arrayIndex(property) {
  if (typeof property !== "string" || property.length === 0 || property.length > 10)
    return void 0;
  if (property === "0")
    return 0;
  const first = property.charCodeAt(0);
  if (first < 49 || first > 57)
    return void 0;
  let index3 = first - 48;
  for (let offset = 1; offset < property.length; offset++) {
    const digit = property.charCodeAt(offset) - 48;
    if (digit < 0 || digit > 9)
      return void 0;
    index3 = index3 * 10 + digit;
    if (index3 >= 4294967295)
      return void 0;
  }
  return index3;
}
function entryValueAt(node, piece, sourceIndex) {
  const overlay = arrayOverlay(node);
  if (piece.kind === "base") {
    const valueIndex = overlay.baseOverrides?.get(sourceIndex);
    return valueIndex === void 0 ? nodeBase(node)[sourceIndex] : storedValue(node.context, valueIndex);
  }
  const overrides = overlay.insertOverrides?.get(piece.source);
  const reference = overrides?.has(sourceIndex) ? overrides.get(sourceIndex) : piece.source.refs[sourceIndex];
  return storedValue(node.context, reference);
}
function hasEntryOverrideAt(overlay, piece, sourceIndex) {
  return piece.kind === "base" ? overlay.baseOverrides?.has(sourceIndex) ?? false : overlay.insertOverrides?.get(piece.source)?.has(sourceIndex) ?? false;
}
function extendRightmostPiece(node, amount) {
  if (node.right !== void 0)
    extendRightmostPiece(node.right, amount);
  else
    node.piece.length += amount;
  updatePieceNode(node);
}
function invalidatePieceCaches(overlay) {
  overlay.pieces = void 0;
  overlay.baseLocations = void 0;
  overlay.insertLocations = void 0;
  overlay.plan = void 0;
}
function replacePieceRange(node, index3, remove, inserted) {
  if (remove === 0 && inserted.length === 0)
    return;
  const overlay = arrayOverlay(node);
  if (remove === 0 && index3 === arrayLength(overlay) && inserted.length === 1 && overlay.root !== void 0) {
    const addition = inserted[0];
    const tail = rightmostPieceNode(overlay.root).piece;
    if (addition.kind === "insert" && tail.kind === "insert" && tail.step === 1 && tail.start + tail.length === tail.source.refs.length) {
      for (let offset = 0; offset < addition.length; offset++) {
        tail.source.refs.push(addition.source.refs[addition.start + offset]);
      }
      extendRightmostPiece(overlay.root, addition.length);
      invalidatePieceCaches(overlay);
      overlay.structural = true;
      overlay.generation += 1;
      markDirty(node);
      return;
    }
  }
  const [left, rest] = splitPieceTree(overlay, overlay.root, index3);
  const [, right] = splitPieceTree(overlay, rest, remove);
  const middle = treeFromPieces(overlay, inserted);
  overlay.root = joinNormalized(overlay, joinNormalized(overlay, left, middle), right);
  invalidatePieceCaches(overlay);
  overlay.structural = true;
  overlay.generation += 1;
  markDirty(node);
}
function mergePieces(pieces) {
  for (let index3 = 1; index3 < pieces.length; ) {
    const left = pieces[index3 - 1];
    const right = pieces[index3];
    const sameSource = left.kind === right.kind && (left.kind === "base" || left.source === right.source);
    if (sameSource && left.length === 1 && right.length === 1 && Math.abs(right.start - left.start) === 1) {
      left.step = right.start - left.start;
      left.length = 2;
      pieces.splice(index3, 1);
    } else if (sameSource && left.step === right.step && left.start + left.step * left.length === right.start) {
      left.length += right.length;
      pieces.splice(index3, 1);
    } else
      index3 += 1;
  }
}
function insertPiece(node, items, start = 0) {
  if (items.length === start)
    return [];
  const refs = [];
  for (let index3 = start; index3 < items.length; index3++)
    refs.push(storeValue(node.context, items[index3]));
  return [{ kind: "insert", source: { refs }, start: 0, length: refs.length, step: 1 }];
}
function insertPlacementPiece(node, values, start = 0) {
  if (values.length === start)
    return [];
  const storedLength = node.context.stored.length;
  try {
    for (let index3 = start; index3 < values.length; index3++)
      values[index3] = storeValue(node.context, clonePlacement(values[index3]));
  } catch (error) {
    node.context.stored.length = storedLength;
    throw error;
  }
  return [
    {
      kind: "insert",
      source: { refs: values },
      start,
      length: values.length - start,
      step: 1
    }
  ];
}
function setArrayIndex(node, index3, stored) {
  const overlay = arrayOverlay(node);
  const length = arrayLength(overlay);
  if (index3 === length) {
    replacePieceRange(node, length, 0, insertPiece(node, [stored]));
    return;
  }
  const piece = locatePiece(overlay, index3);
  const sourceIndex = piece.start + piece.step * overlay.locatedOffset;
  const current = entryValueAt(node, piece, sourceIndex);
  if (!isContainer2(stored) && current === stored)
    return;
  if (piece.kind === "base") {
    const existingIndex = overlay.baseOverrides?.get(sourceIndex);
    if (!isContainer2(stored) && stored === nodeBase(node)[sourceIndex]) {
      if (existingIndex !== void 0)
        releaseStoredValue(node.context, existingIndex);
      overlay.baseOverrides?.delete(sourceIndex);
    } else if (existingIndex === void 0) {
      baseOverridesForWrite(overlay).set(sourceIndex, storeValue(node.context, stored));
    } else
      overlay.baseOverrides.set(sourceIndex, replaceStoredValue(node.context, existingIndex, stored));
  } else {
    let overrides = overlay.insertOverrides?.get(piece.source);
    const existingIndex = overrides?.get(sourceIndex);
    if (!isContainer2(stored) && stored === storedValue(node.context, piece.source.refs[sourceIndex])) {
      if (existingIndex !== void 0)
        releaseStoredValue(node.context, existingIndex);
      overrides?.delete(sourceIndex);
      if (overrides?.size === 0)
        overlay.insertOverrides?.delete(piece.source);
    } else {
      if (overrides === void 0) {
        overrides = /* @__PURE__ */ new Map();
        insertOverridesForWrite(overlay).set(piece.source, overrides);
      }
      if (existingIndex === void 0)
        overrides.set(sourceIndex, storeValue(node.context, stored));
      else
        overrides.set(sourceIndex, replaceStoredValue(node.context, existingIndex, stored));
    }
  }
  markDirty(node);
}
function setArrayLength(node, next) {
  const current = arrayLength(arrayOverlay(node));
  if (next === current)
    return;
  if (next < current)
    replacePieceRange(node, next, current - next, []);
  else
    replacePieceRange(node, current, 0, insertPiece(node, Array.from({ length: next - current }, () => null)));
}
function toArrayLength(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number >= 4294967296)
    throw new RangeError("Invalid array length");
  return number;
}
function toIntegerOrInfinity(value) {
  const number = Number(value);
  if (Number.isNaN(number) || number === 0)
    return 0;
  return Number.isFinite(number) ? Math.trunc(number) : number;
}
function clampIndex(value, length) {
  if (value === Number.NEGATIVE_INFINITY)
    return 0;
  if (value < 0)
    return Math.max(length + value, 0);
  return Math.min(value, length);
}
function mutatorNode(receiver) {
  if (!isContainer2(receiver))
    return void 0;
  const node = Reflect.get(receiver, NODE);
  if (node === void 0)
    return void 0;
  if (!Array.isArray(nodeBase(node)))
    throw new TypeError("Array mutator called on incompatible receiver");
  assertWritable(node.context);
  return node;
}
var arrayMutators = {
  push(...items) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.push, this, items);
    const length = arrayLength(arrayOverlay(node));
    replacePieceRange(node, length, 0, insertPlacementPiece(node, items));
    return length + items.length;
  },
  pop() {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.pop, this, []);
    const length = arrayLength(arrayOverlay(node));
    if (length === 0)
      return void 0;
    const value = getArrayIndex(node, length - 1);
    replacePieceRange(node, length - 1, 1, []);
    return value;
  },
  shift() {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.shift, this, []);
    const length = arrayLength(arrayOverlay(node));
    if (length === 0)
      return void 0;
    const value = getArrayIndex(node, 0);
    replacePieceRange(node, 0, 1, []);
    return value;
  },
  unshift(...items) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.unshift, this, items);
    replacePieceRange(node, 0, 0, insertPlacementPiece(node, items));
    return arrayLength(arrayOverlay(node));
  },
  splice(...args) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.splice, this, args);
    const length = arrayLength(arrayOverlay(node));
    const start = args.length === 0 ? 0 : clampIndex(toIntegerOrInfinity(args[0]), length);
    const remove = args.length === 0 ? 0 : args.length === 1 ? length - start : Math.min(Math.max(toIntegerOrInfinity(args[1]), 0), length - start);
    const removed = Array.from({ length: remove }, (_, offset) => getArrayIndex(node, start + offset));
    const itemStart = Math.min(2, args.length);
    const itemCount = Math.max(args.length - 2, 0);
    replacePieceRange(node, start, remove, insertPlacementPiece(node, args, itemStart));
    setArrayLength(node, length - remove + itemCount);
    return removed;
  },
  reverse() {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.reverse, this, []);
    const overlay = arrayOverlay(node);
    if (arrayLength(overlay) < 2)
      return node.proxy;
    const pieces = [...piecesOf(overlay)].reverse();
    for (const piece of pieces) {
      piece.start += piece.step * (piece.length - 1);
      piece.step = piece.step === 1 ? -1 : 1;
    }
    replaceAllPieces(overlay, pieces);
    overlay.structural = true;
    overlay.generation += 1;
    overlay.plan = void 0;
    markDirty(node);
    return node.proxy;
  },
  sort(comparator) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.sort, this, [comparator]);
    if (comparator !== void 0 && typeof comparator !== "function")
      throw new TypeError("Comparator must be a function");
    const overlay = arrayOverlay(node);
    const insertedSources = [];
    const insertedIndices = [];
    const insertedValues = [];
    const baseValues = new Array(nodeBase(node).length);
    const order = [];
    for (const piece of piecesOf(overlay)) {
      for (let offset = 0; offset < piece.length; offset++) {
        const sourceIndex = piece.start + piece.step * offset;
        if (piece.kind === "base") {
          order.push(sourceIndex);
          baseValues[sourceIndex] = publicSortValue(node, sourceIndex, insertedSources, insertedIndices);
        } else {
          insertedSources.push(piece.source);
          insertedIndices.push(sourceIndex);
          const token = -insertedSources.length;
          order.push(token);
          insertedValues.push(publicSortValue(node, token, insertedSources, insertedIndices));
        }
      }
    }
    const baseSnapshot = /* @__PURE__ */ new Map();
    for (const [index3, valueIndex] of overlay.baseOverrides ?? [])
      baseSnapshot.set(index3, storedValue(node.context, valueIndex));
    const insertSnapshots = /* @__PURE__ */ new Map();
    for (const [source, overrides] of overlay.insertOverrides ?? []) {
      const snapshot = /* @__PURE__ */ new Map();
      for (const [index3, valueIndex] of overrides)
        snapshot.set(index3, storedValue(node.context, valueIndex));
      insertSnapshots.set(source, snapshot);
    }
    const generation = overlay.generation;
    order.sort((left, right) => {
      const leftValue = left < 0 ? insertedValues[-left - 1] : baseValues[left];
      const rightValue = right < 0 ? insertedValues[-right - 1] : baseValues[right];
      if (typeof comparator === "function")
        return Number(comparator(leftValue, rightValue));
      const a = String(leftValue);
      const b = String(rightValue);
      return a < b ? -1 : a > b ? 1 : 0;
    });
    if (baseSnapshot.size > 0 || insertSnapshots.size > 0 || (overlay.baseOverrides?.size ?? 0) > 0 || (overlay.insertOverrides?.size ?? 0) > 0) {
      for (const token of order) {
        restoreSortOverride(node, token, insertedSources, insertedIndices, baseSnapshot, insertSnapshots);
      }
    }
    const comparatorWasStructural = overlay.generation !== generation;
    const currentLength = arrayLength(overlay);
    const samePrefix = currentLength >= order.length && order.every((token, index3) => sameSortTokenAt(overlay, index3, token, insertedSources, insertedIndices));
    if (!samePrefix) {
      replacePieceRange(node, 0, Math.min(order.length, currentLength), piecesFromSortOrder(order, insertedSources, insertedIndices));
    }
    if (comparatorWasStructural)
      deduplicateArrayEntries(node);
    return node.proxy;
  },
  fill(supplied, startArg, endArg) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.fill, this, [supplied, startArg, endArg]);
    const length = arrayLength(arrayOverlay(node));
    const start = startArg === void 0 ? 0 : clampIndex(toIntegerOrInfinity(startArg), length);
    const end = endArg === void 0 ? length : clampIndex(toIntegerOrInfinity(endArg), length);
    if (end <= start)
      return node.proxy;
    const items = Array.from({ length: end - start }, () => clonePlacement(supplied));
    replacePieceRange(node, start, end - start, insertPiece(node, items));
    return node.proxy;
  },
  copyWithin(targetArg, startArg, endArg) {
    const node = mutatorNode(this);
    if (node === void 0)
      return Reflect.apply(Array.prototype.copyWithin, this, [targetArg, startArg, endArg]);
    const length = arrayLength(arrayOverlay(node));
    const target = clampIndex(toIntegerOrInfinity(targetArg), length);
    const start = clampIndex(toIntegerOrInfinity(startArg), length);
    const end = endArg === void 0 ? length : clampIndex(toIntegerOrInfinity(endArg), length);
    const count = Math.min(Math.max(end - start, 0), length - target);
    const values = Array.from({ length: count }, (_, offset) => clonePlacement(getArrayIndex(node, start + offset)));
    replacePieceRange(node, target, count, insertPiece(node, values));
    return node.proxy;
  }
};
function sortTokenSource(token, sources2) {
  return token < 0 ? sources2[-token - 1] : void 0;
}
function sortTokenIndex(token, indices) {
  return token < 0 ? indices[-token - 1] : token;
}
function publicSortValue(node, token, sources2, indices) {
  const overlay = arrayOverlay(node);
  const source = sortTokenSource(token, sources2);
  const sourceIndex = sortTokenIndex(token, indices);
  const overrideIndex = source === void 0 ? overlay.baseOverrides?.get(sourceIndex) : overlay.insertOverrides?.get(source)?.get(sourceIndex);
  const value = overrideIndex !== void 0 ? storedValue(node.context, overrideIndex) : source === void 0 ? nodeBase(node)[sourceIndex] : storedValue(node.context, source.refs[sourceIndex]);
  if (!isContainer2(value))
    return value;
  return createNode(node.context, value, node, source === void 0 ? 1 : 2, sourceIndex, source, source !== void 0 || (overlay.baseOverrides?.has(sourceIndex) ?? false)).proxy;
}
function restoreSortOverride(node, token, sources2, indices, baseSnapshot, insertSnapshots) {
  const overlay = arrayOverlay(node);
  const source = sortTokenSource(token, sources2);
  const sourceIndex = sortTokenIndex(token, indices);
  if (source === void 0) {
    const existingIndex2 = overlay.baseOverrides?.get(sourceIndex);
    const snapshotValue2 = baseSnapshot.get(sourceIndex);
    if (snapshotValue2 !== void 0) {
      if (existingIndex2 === void 0)
        baseOverridesForWrite(overlay).set(sourceIndex, storeValue(node.context, snapshotValue2));
      else
        overlay.baseOverrides.set(sourceIndex, replaceStoredValue(node.context, existingIndex2, snapshotValue2));
    } else {
      if (existingIndex2 !== void 0)
        releaseStoredValue(node.context, existingIndex2);
      overlay.baseOverrides?.delete(sourceIndex);
    }
    return;
  }
  let overrides = overlay.insertOverrides?.get(source);
  const existingIndex = overrides?.get(sourceIndex);
  const snapshotValue = insertSnapshots.get(source)?.get(sourceIndex);
  if (snapshotValue !== void 0) {
    if (overrides === void 0) {
      overrides = /* @__PURE__ */ new Map();
      insertOverridesForWrite(overlay).set(source, overrides);
    }
    if (existingIndex === void 0)
      overrides.set(sourceIndex, storeValue(node.context, snapshotValue));
    else
      overrides.set(sourceIndex, replaceStoredValue(node.context, existingIndex, snapshotValue));
  } else {
    if (existingIndex !== void 0)
      releaseStoredValue(node.context, existingIndex);
    overrides?.delete(sourceIndex);
    if (overrides?.size === 0)
      overlay.insertOverrides?.delete(source);
  }
}
function sameSortTokenAt(overlay, logicalIndex, token, sources2, indices) {
  const piece = locatePiece(overlay, logicalIndex);
  const sourceIndex = piece.start + piece.step * overlay.locatedOffset;
  const tokenSource = sortTokenSource(token, sources2);
  return sourceIndex === sortTokenIndex(token, indices) && (piece.kind === "base" && tokenSource === void 0 || piece.kind === "insert" && piece.source === tokenSource);
}
function deduplicateArrayEntries(node) {
  const overlay = arrayOverlay(node);
  const seenBase = /* @__PURE__ */ new Set();
  const seenInsert = /* @__PURE__ */ new Map();
  const next = [];
  let duplicated = false;
  for (const piece of piecesOf(overlay)) {
    for (let offset = 0; offset < piece.length; offset++) {
      const sourceIndex = piece.start + piece.step * offset;
      let seen;
      if (piece.kind === "base") {
        seen = seenBase.has(sourceIndex);
        seenBase.add(sourceIndex);
      } else {
        let indices = seenInsert.get(piece.source);
        if (indices === void 0) {
          indices = /* @__PURE__ */ new Set();
          seenInsert.set(piece.source, indices);
        }
        seen = indices.has(sourceIndex);
        indices.add(sourceIndex);
      }
      if (seen) {
        duplicated = true;
        appendMergedPiece(next, insertPiece(node, [clonePlacementStored(entryValueAt(node, piece, sourceIndex), node.context)])[0]);
      } else
        appendMergedPiece(next, singletonPiece(piece, sourceIndex));
    }
  }
  if (!duplicated)
    return;
  replaceAllPieces(overlay, next);
  overlay.structural = true;
  overlay.generation += 1;
  overlay.plan = void 0;
  markDirty(node);
}
function piecesFromSortOrder(order, sources2, indices) {
  const pieces = [];
  for (const token of order) {
    const source = token < 0 ? sources2[-token - 1] : void 0;
    const sourceIndex = token < 0 ? indices[-token - 1] : token;
    const previous = pieces.at(-1);
    const sameSource = previous !== void 0 && (source === void 0 && previous.kind === "base" || source !== void 0 && previous.kind === "insert" && previous.source === source);
    if (previous !== void 0 && sameSource) {
      if (previous.length === 1) {
        const step = sourceIndex - previous.start;
        if (step === 1 || step === -1) {
          previous.step = step;
          previous.length = 2;
          continue;
        }
      } else if (previous.start + previous.step * previous.length === sourceIndex) {
        previous.length += 1;
        continue;
      }
    }
    pieces.push(source === void 0 ? { kind: "base", start: sourceIndex, length: 1, step: 1 } : { kind: "insert", source, start: sourceIndex, length: 1, step: 1 });
  }
  return pieces;
}
function appendMergedPiece(pieces, piece) {
  const previous = pieces.at(-1);
  const sameSource = previous !== void 0 && previous.kind === piece.kind && (previous.kind === "base" || previous.source === piece.source);
  if (previous !== void 0 && sameSource && previous.length === 1 && piece.length === 1) {
    const step = piece.start - previous.start;
    if (step === 1 || step === -1) {
      previous.step = step;
      previous.length = 2;
      return;
    }
  }
  if (previous !== void 0 && sameSource && previous.step === piece.step && previous.start + previous.step * previous.length === piece.start) {
    previous.length += piece.length;
  } else
    pieces.push(piece);
}
function singletonPiece(piece, sourceIndex) {
  return piece.kind === "base" ? { kind: "base", start: sourceIndex, length: 1, step: 1 } : { kind: "insert", source: piece.source, start: sourceIndex, length: 1, step: 1 };
}
function clonePlacement(value) {
  const proxyNode = isContainer2(value) ? Reflect.get(value, NODE) : void 0;
  return proxyNode === void 0 ? copyJson(value) : clonePlacementNode(proxyNode);
}
function cloneNode(node) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    const overlay = arrayOverlay(node);
    const result2 = [];
    for (const piece of piecesOf(overlay)) {
      for (let offset = 0; offset < piece.length; offset++) {
        const sourceIndex = piece.start + piece.step * offset;
        result2.push(cloneStored(entryValueAt(node, piece, sourceIndex), node.context));
      }
    }
    return result2;
  }
  const result = Object.create(Object.getPrototypeOf(nodeBase(node)));
  for (const key of ownKeys(node))
    defineData3(result, key, cloneStored(objectValue(node, key), node.context));
  return result;
}
function cloneStored(value, context) {
  if (!isContainer2(value))
    return value;
  const node = context.rawNodes.get(value);
  return node === void 0 || !node.dirty && !node.subtreeDirty ? value : cloneNode(node);
}
function clonePlacementNode(node) {
  assertReadable(node.context);
  if (Array.isArray(nodeBase(node))) {
    const overlay = arrayOverlay(node);
    const result2 = [];
    for (const piece of piecesOf(overlay)) {
      for (let offset = 0; offset < piece.length; offset++) {
        const sourceIndex = piece.start + piece.step * offset;
        result2.push(clonePlacementStored(entryValueAt(node, piece, sourceIndex), node.context));
      }
    }
    return result2;
  }
  const result = Object.create(Object.getPrototypeOf(nodeBase(node)));
  for (const key of ownKeys(node))
    defineData3(result, key, clonePlacementStored(objectValue(node, key), node.context));
  return result;
}
function clonePlacementStored(value, context) {
  if (!isContainer2(value))
    return copyJson(value);
  const node = context.rawNodes.get(value);
  return node === void 0 ? copyJson(value) : clonePlacementNode(node);
}
function defineData3(target, key, value) {
  DATA_DESCRIPTOR3.value = value;
  Object.defineProperty(target, key, DATA_DESCRIPTOR3);
  DATA_DESCRIPTOR3.value = void 0;
}
function emitOperations(context) {
  const simple = emitSimpleObjectOperations(context);
  if (simple !== void 0)
    return simple;
  const operations = [];
  const forcedFolds = /* @__PURE__ */ new Map();
  const emissionPaths = /* @__PURE__ */ new Map();
  const denseIndices = /* @__PURE__ */ new Map();
  for (const node of context.dirty) {
    recordDenseArrayPosition(node, denseIndices);
    if (Array.isArray(nodeBase(node))) {
      const overlay = arrayOverlay(node);
      if (!overlay.structural && (overlay.baseOverrides?.size ?? 0) > 0) {
        let candidates = denseIndices.get(node);
        if (candidates === void 0) {
          candidates = { indices: [], bits: void 0, length: nodeBase(node).length };
          denseIndices.set(node, candidates);
        }
        for (const index3 of overlay.baseOverrides.keys())
          addDenseCandidate(candidates, index3);
      }
    }
  }
  const denseRegions = /* @__PURE__ */ new Map();
  for (const [array, candidates] of denseIndices) {
    const path = resolvePath(array);
    if (path === void 0 || path.some((segment) => typeof segment === "string" && RESERVED_SEGMENTS.has(segment))) {
      continue;
    }
    const regions = buildDenseRegions(candidates);
    if (regions.length > 0)
      denseRegions.set(array, regions);
  }
  for (const node of context.dirty) {
    const path = resolvePath(node);
    if (path === void 0)
      continue;
    if (hasCoveringDenseRegion(node, path, denseRegions))
      continue;
    emissionPaths.set(node, path);
    if (!Array.isArray(nodeBase(node)) && hasReservedMutation(node))
      forcedFolds.set(node, path);
    const reservedAt = path.findIndex((segment) => typeof segment === "string" && RESERVED_SEGMENTS.has(segment));
    if (reservedAt >= 0) {
      let ancestor = node;
      for (let depth = path.length; depth > reservedAt; depth--)
        ancestor = nodeParent(ancestor);
      forcedFolds.set(ancestor, path.slice(0, reservedAt));
    }
  }
  for (const [node, path] of forcedFolds)
    emissionPaths.set(node, path);
  for (const node of denseRegions.keys()) {
    const path = resolvePath(node);
    if (path !== void 0 && !hasCoveringDenseRegion(node, path, denseRegions))
      emissionPaths.set(node, path);
  }
  let maxDepth = 0;
  for (const path of emissionPaths.values())
    maxDepth = Math.max(maxDepth, path.length);
  const buckets = Array.from({ length: maxDepth + 1 }, () => []);
  for (const [node, path] of emissionPaths)
    buckets[path.length].push(node);
  const folded = /* @__PURE__ */ new Set();
  for (const bucket of buckets) {
    for (const node of bucket) {
      const path = emissionPaths.get(node);
      if (hasPlacementAncestor(node) || hasFoldedAncestor(node, folded))
        continue;
      if (forcedFolds.has(node)) {
        emitSet(operations, path, cloneNode(node));
        folded.add(node);
        continue;
      }
      if (Array.isArray(nodeBase(node)))
        emitArrayOperations(node, path, operations, denseRegions.get(node));
      else
        emitObjectOperations(node, path, operations);
      if (operations.length > MAX_DELTA_OPERATIONS) {
        locatedDenseArray = void 0;
        return [["r", cloneNode(context.root)]];
      }
    }
  }
  locatedDenseArray = void 0;
  return operations;
}
function emitSimpleObjectOperations(context) {
  const nodes = [];
  for (const node of context.dirty) {
    if (Array.isArray(nodeBase(node)) || hasReservedMutation(node) || hasPlacementAncestor(node))
      return void 0;
    for (let parent = nodeParent(node); parent !== void 0; parent = nodeParent(parent)) {
      if (Array.isArray(nodeBase(parent)))
        return void 0;
    }
    const path = resolvePath(node);
    if (path === void 0)
      continue;
    for (const segment of path) {
      if (typeof segment === "string" && RESERVED_SEGMENTS.has(segment))
        return void 0;
    }
    nodes.push(node);
    if (nodes.length > MAX_SIMPLE_OBJECT_NODES)
      return void 0;
  }
  for (let index3 = 1; index3 < nodes.length; index3++) {
    const node = nodes[index3];
    const depth = node.preparedPath.length;
    let at = index3;
    while (at > 0 && nodes[at - 1].preparedPath.length > depth) {
      nodes[at] = nodes[at - 1];
      at -= 1;
    }
    nodes[at] = node;
  }
  const operations = [];
  let canMaterializeDirectly = true;
  for (const node of nodes) {
    if (emitObjectOperations(node, node.preparedPath, operations))
      canMaterializeDirectly = false;
    if (operations.length > MAX_DELTA_OPERATIONS)
      return [["r", cloneNode(context.root)]];
  }
  context.simpleObjectMaterialization = canMaterializeDirectly;
  return operations;
}
var locatedDenseArray;
var locatedDenseIndex = 0;
function locateDenseArrayPosition(node) {
  let child = node;
  for (let parent = nodeParent(child); parent !== void 0; parent = nodeParent(child)) {
    if (Array.isArray(nodeBase(parent))) {
      const overlay = arrayOverlay(parent);
      if (child.parentKind !== 1 || overlay.structural)
        return false;
      const sourceIndex = child.parentKey;
      const valueIndex = overlay.baseOverrides?.get(sourceIndex);
      const current = valueIndex === void 0 ? nodeBase(parent)[sourceIndex] : storedValue(parent.context, valueIndex);
      if (current !== nodeBase(child))
        return false;
      locatedDenseArray = parent;
      locatedDenseIndex = sourceIndex;
      return true;
    }
    child = parent;
  }
  return false;
}
function hasCoveringDenseRegion(node, path, denseRegions) {
  for (let parent = nodeParent(node); parent !== void 0; parent = nodeParent(parent)) {
    const regions = denseRegions.get(parent);
    if (regions === void 0)
      continue;
    const parentPath = resolvePath(parent);
    if (parentPath === void 0 || path.length <= parentPath.length)
      continue;
    let matches = true;
    for (let index4 = 0; index4 < parentPath.length; index4++) {
      if (path[index4] !== parentPath[index4]) {
        matches = false;
        break;
      }
    }
    if (!matches)
      continue;
    const index3 = path[parentPath.length];
    if (typeof index3 === "number" && regionContaining(regions, index3))
      return true;
  }
  return false;
}
function addDenseCandidate(candidates, index3) {
  if (candidates.bits !== void 0) {
    candidates.bits[index3] = 1;
    return;
  }
  candidates.indices.push(index3);
  if (candidates.indices.length < 256)
    return;
  candidates.bits = new Uint8Array(candidates.length);
  for (const existing of candidates.indices)
    candidates.bits[existing] = 1;
  candidates.indices.length = 0;
}
function recordDenseArrayPosition(node, groups) {
  if (!locateDenseArrayPosition(node))
    return;
  let candidates = groups.get(locatedDenseArray);
  if (candidates === void 0) {
    candidates = { indices: [], bits: void 0, length: nodeBase(locatedDenseArray).length };
    groups.set(locatedDenseArray, candidates);
  }
  addDenseCandidate(candidates, locatedDenseIndex);
}
function buildDenseRegions(candidates) {
  if (candidates.bits === void 0)
    return [];
  const regions = [];
  const bits = candidates.bits;
  for (let at = 0; at < bits.length; ) {
    while (at < bits.length && bits[at] === 0)
      at += 1;
    if (at === bits.length)
      break;
    const start = at;
    let end = at;
    let count = 0;
    let gap = 0;
    while (at < bits.length) {
      if (bits[at] !== 0) {
        count += 1;
        end = at;
        gap = 0;
      } else if (++gap > 1)
        break;
      at += 1;
    }
    const length = end - start + 1;
    if (count >= 256 && count * 2 >= length)
      regions.push({ start, length });
  }
  return regions;
}
function regionContaining(regions, index3) {
  for (const region of regions)
    if (index3 >= region.start && index3 < region.start + region.length)
      return true;
  return false;
}
function hasReservedMutation(node) {
  if (node.writeKey !== void 0 && RESERVED_SEGMENTS.has(node.writeKey))
    return true;
  if (node.deleteKey !== void 0 && RESERVED_SEGMENTS.has(node.deleteKey))
    return true;
  if (node.writes !== void 0) {
    for (const key of node.writes.keys())
      if (RESERVED_SEGMENTS.has(key))
        return true;
  }
  if (node.deletes !== void 0) {
    for (const key of node.deletes)
      if (RESERVED_SEGMENTS.has(key))
        return true;
  }
  return false;
}
function hasFoldedAncestor(node, folded) {
  for (let parent = nodeParent(node); parent !== void 0; parent = nodeParent(parent))
    if (folded.has(parent))
      return true;
  return false;
}
function hasPlacementAncestor(node) {
  for (let current = node; current !== void 0; current = nodeParent(current)) {
    if (nodeParent(current) !== void 0 && current.parentPlacement)
      return true;
  }
  return false;
}
function emitObjectWrite(node, path, operations, key, value) {
  const nextPath = [...path, key];
  const before = node.readded?.has(key) || !Object.hasOwn(nodeBase(node), key) ? void 0 : nodeBase(node)[key];
  const after = cloneStored(value, node.context);
  const emitted = emitChangedValue(operations, nextPath, before, after);
  return isContainer2(before) && isContainer2(after) && !emitted;
}
function emitObjectOperations(node, path, operations) {
  if (node.readded !== void 0) {
    for (const key of node.readded) {
      if (Object.hasOwn(nodeBase(node), key))
        operations.push(["d", [...path, key]]);
    }
  }
  let normalizedContainerWrite = false;
  if (node.writeKey !== void 0)
    normalizedContainerWrite = emitObjectWrite(node, path, operations, node.writeKey, objectValue(node, node.writeKey));
  if (node.writes !== void 0) {
    for (const [key, valueIndex] of node.writes) {
      if (operations.length > MAX_DELTA_OPERATIONS)
        return normalizedContainerWrite;
      if (emitObjectWrite(node, path, operations, key, storedValue(node.context, valueIndex)))
        normalizedContainerWrite = true;
    }
  }
  if (node.deleteKey !== void 0 && Object.hasOwn(nodeBase(node), node.deleteKey)) {
    operations.push(["d", [...path, node.deleteKey]]);
  }
  if (node.deletes !== void 0) {
    for (const key of node.deletes) {
      if (operations.length > MAX_DELTA_OPERATIONS)
        return normalizedContainerWrite;
      if (Object.hasOwn(nodeBase(node), key))
        operations.push(["d", [...path, key]]);
    }
  }
  return normalizedContainerWrite;
}
function buildArrayPlan(node) {
  const overlay = arrayOverlay(node);
  if (overlay.plan !== void 0)
    return overlay.plan;
  const base = nodeBase(node);
  const pieces = piecesOf(overlay);
  const retained = new Uint8Array(base.length);
  const targetBase = [];
  for (const piece of pieces) {
    if (piece.kind !== "base")
      continue;
    for (let offset = 0; offset < piece.length; offset++) {
      const index3 = piece.start + piece.step * offset;
      retained[index3] = 1;
      targetBase.push(index3);
    }
  }
  const removeRuns = [];
  for (let end = base.length; end > 0; ) {
    if (retained[end - 1] !== 0) {
      end -= 1;
      continue;
    }
    let start = end - 1;
    while (start > 0 && retained[start - 1] === 0)
      start -= 1;
    removeRuns.push(start, end - start);
    end = start;
  }
  const retainedBase = [];
  for (let index3 = 0; index3 < retained.length; index3++)
    if (retained[index3] !== 0)
      retainedBase.push(index3);
  let permutation;
  if (targetBase.some((value, index3) => value !== retainedBase[index3])) {
    const positions = new Map(retainedBase.map((value, index3) => [value, index3]));
    permutation = targetBase.map((value) => positions.get(value));
  }
  const insertRuns = [];
  let logicalIndex = 0;
  for (let pieceIndex = 0; pieceIndex < pieces.length; ) {
    const piece = pieces[pieceIndex];
    if (piece.kind === "base") {
      logicalIndex += piece.length;
      pieceIndex += 1;
      continue;
    }
    const startPiece = pieceIndex;
    while (pieceIndex < pieces.length && pieces[pieceIndex].kind === "insert") {
      logicalIndex += pieces[pieceIndex].length;
      pieceIndex += 1;
    }
    insertRuns.push(logicalIndex - rangeLength(pieces, startPiece, pieceIndex), startPiece, pieceIndex);
  }
  overlay.plan = { removeRuns, permutation, insertRuns };
  return overlay.plan;
}
function rangeLength(pieces, start, end) {
  let length = 0;
  for (let index3 = start; index3 < end; index3++)
    length += pieces[index3].length;
  return length;
}
function emitArrayOperations(node, path, operations, denseRegions) {
  const overlay = arrayOverlay(node);
  const base = nodeBase(node);
  if (denseRegions !== void 0) {
    for (const region of denseRegions) {
      if (operations.length > MAX_DELTA_OPERATIONS)
        return;
      operations.push(["p", path, region.start, region.length, cloneArrayRegion(node, region)]);
    }
  }
  if (overlay.structural) {
    const plan = buildArrayPlan(node);
    for (let index3 = 0; index3 < plan.removeRuns.length; index3 += 2) {
      if (operations.length > MAX_DELTA_OPERATIONS)
        return;
      operations.push(["p", path, plan.removeRuns[index3], plan.removeRuns[index3 + 1], []]);
    }
    if (plan.permutation !== void 0)
      operations.push(["m", path, plan.permutation]);
    const pieces = piecesOf(overlay);
    for (let run2 = 0; run2 < plan.insertRuns.length; run2 += 3) {
      if (operations.length > MAX_DELTA_OPERATIONS)
        return;
      const logicalIndex = plan.insertRuns[run2];
      const items = [];
      for (let pieceIndex = plan.insertRuns[run2 + 1]; pieceIndex < plan.insertRuns[run2 + 2]; pieceIndex++) {
        const piece = pieces[pieceIndex];
        for (let offset = 0; offset < piece.length; offset++) {
          const sourceIndex = piece.start + piece.step * offset;
          items.push(cloneStored(entryValueAt(node, piece, sourceIndex), node.context));
        }
      }
      operations.push(["p", path, logicalIndex, 0, items]);
    }
  }
  for (const [baseIndex, valueIndex] of overlay.baseOverrides ?? []) {
    if (operations.length > MAX_DELTA_OPERATIONS)
      return;
    const index3 = findEntryIndex(overlay, 1, baseIndex, void 0);
    if (index3 === void 0 || denseRegions !== void 0 && regionContaining(denseRegions, index3))
      continue;
    emitChangedValue(operations, [...path, index3], base[baseIndex], cloneStored(storedValue(node.context, valueIndex), node.context));
  }
}
function cloneArrayRegion(node, region) {
  const overlay = arrayOverlay(node);
  const result = [];
  for (let index3 = region.start; index3 < region.start + region.length; index3++) {
    const piece = locatePiece(overlay, index3);
    const sourceIndex = piece.start + piece.step * overlay.locatedOffset;
    result.push(cloneStored(entryValueAt(node, piece, sourceIndex), node.context));
  }
  return result;
}
function emitChangedValue(operations, path, before, after) {
  if (!isContainer2(after) && before === after)
    return false;
  if (isContainer2(before) && isContainer2(after) && equalTrustedJson(before, after))
    return false;
  if (typeof before === "string" && typeof after === "string") {
    if (after.length > before.length && after.slice(0, before.length) === before) {
      operations.push(["a", path, after.slice(before.length)]);
      return true;
    }
    const shared = overlap(before, after, 65536);
    if (shared > 0) {
      operations.push(["t", path, before.length - shared]);
      if (after.length > shared)
        operations.push(["a", path, after.slice(shared)]);
      return true;
    }
  }
  operations.push(["s", path, after]);
  return true;
}
function emitSet(operations, path, value) {
  if (path.length === 0)
    operations.push(["r", value]);
  else
    operations.push(["s", path, value]);
}
function resolvePath(node) {
  if (node.preparedPath !== void 0)
    return node.preparedPath;
  const parent = nodeParent(node);
  if (parent === void 0) {
    node.preparedPath = [];
    return node.preparedPath;
  }
  const parentPath = resolvePath(parent);
  if (parentPath === void 0)
    return void 0;
  if (node.parentKind === 0) {
    const key = node.parentKey;
    if (!objectHas(parent, key) || objectValue(parent, key) !== nodeBase(node))
      return void 0;
    node.preparedPath = [...parentPath, key];
    return node.preparedPath;
  }
  const overlay = arrayOverlay(parent);
  const index3 = findEntryIndex(overlay, node.parentKind, node.parentKey, node.parentSource);
  if (index3 === void 0)
    return void 0;
  const piece = locatePiece(overlay, index3);
  if (entryValueAt(parent, piece, node.parentKey) !== nodeBase(node))
    return void 0;
  node.preparedPath = [...parentPath, index3];
  return node.preparedPath;
}
function ensurePieceLocations(overlay) {
  if (overlay.baseLocations !== void 0)
    return;
  overlay.baseLocations = [];
  overlay.insertLocations = /* @__PURE__ */ new Map();
  let logicalStart = 0;
  for (const piece of piecesOf(overlay)) {
    const last = piece.start + piece.step * (piece.length - 1);
    const location = {
      piece,
      logicalStart,
      minimum: Math.min(piece.start, last),
      maximum: Math.max(piece.start, last)
    };
    if (piece.kind === "base")
      overlay.baseLocations.push(location);
    else {
      let locations = overlay.insertLocations.get(piece.source);
      if (locations === void 0) {
        locations = [];
        overlay.insertLocations.set(piece.source, locations);
      }
      locations.push(location);
    }
    logicalStart += piece.length;
  }
  const byMinimum = (left, right) => left.minimum - right.minimum;
  overlay.baseLocations.sort(byMinimum);
  for (const locations of overlay.insertLocations.values())
    locations.sort(byMinimum);
}
function findEntryIndex(overlay, kind, sourceIndex, source) {
  if (kind === 1 && !overlay.structural)
    return sourceIndex;
  ensurePieceLocations(overlay);
  const locations = kind === 1 ? overlay.baseLocations : overlay.insertLocations.get(source);
  if (locations === void 0)
    return void 0;
  let low = 0;
  let high = locations.length;
  while (low < high) {
    const middle = low + high >>> 1;
    if (locations[middle].minimum <= sourceIndex)
      low = middle + 1;
    else
      high = middle;
  }
  const location = locations[low - 1];
  if (location === void 0 || sourceIndex > location.maximum)
    return void 0;
  const offset = (sourceIndex - location.piece.start) / location.piece.step;
  return offset >= 0 && offset < location.piece.length ? location.logicalStart + offset : void 0;
}
function ensureOperations(context) {
  if (context.ops !== void 0)
    return context.ops;
  assertReadable(context);
  if (context.replacement) {
    const base = context.tracker.deref()?.replacementBase(context);
    context.replacementNoop = base !== void 0 && equalTrustedJson(base, nodeBase(context.root));
    context.ops = context.replacementNoop ? [] : [["r", nodeBase(context.root)]];
  } else
    context.ops = emitOperations(context);
  return context.ops;
}
function equalTrustedJson(left, right) {
  if (left === right)
    return true;
  if (!isContainer2(left) || !isContainer2(right) || Array.isArray(left) !== Array.isArray(right))
    return false;
  if (Array.isArray(left)) {
    const other2 = right;
    if (left.length !== other2.length)
      return false;
    for (let index3 = 0; index3 < left.length; index3++)
      if (!equalTrustedJson(left[index3], other2[index3]))
        return false;
    return true;
  }
  const other = right;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(other).length)
    return false;
  for (const key of keys)
    if (!Object.hasOwn(other, key) || !equalTrustedJson(left[key], other[key]))
      return false;
  return true;
}
function abortContext(context) {
  if (context.status.value === "aborted" || context.status.value === "consumed" || context.status.value === "stale")
    return;
  context.status.value = "aborted";
  clearContext(context);
}
function releaseOverlayReferences(context) {
  context.tracker.deref()?.releaseContext(context);
  if (locatedDenseArray?.context === context)
    locatedDenseArray = void 0;
  context.overlayReleased = true;
  context.dirty.length = 0;
  context.nodes.length = 0;
  context.rawNodes = void 0;
  context.ops = void 0;
  context.root = void 0;
  context.bases = void 0;
  context.stored = void 0;
  context.baseValue = void 0;
}
function clearContext(context) {
  context.tracker.deref()?.releaseContext(context);
  if (locatedDenseArray?.context === context)
    locatedDenseArray = void 0;
  for (const node of context.nodes) {
    if (Array.isArray(node.target))
      node.target.length = 0;
    Reflect.deleteProperty(node.target, NODE);
    node.writes?.clear();
    node.deletes?.clear();
    node.readded?.clear();
    if (node.array?.pieces !== void 0)
      node.array.pieces.length = 0;
    if (node.array !== void 0) {
      node.array.root = void 0;
      node.array.baseLocations = void 0;
      node.array.insertLocations = void 0;
    }
    node.array?.baseOverrides?.clear();
    node.array?.insertOverrides?.clear();
    node.parentSource = void 0;
    node.target = RELEASED;
    node.proxy = RELEASED;
    node.writeKey = void 0;
    node.writeValue = void 0;
    node.writes = void 0;
    node.deleteKey = void 0;
    node.deletes = void 0;
    node.readded = void 0;
    node.array = void 0;
    node.subtreeDirty = void 0;
    node.preparedPath = void 0;
  }
  context.dirty.length = 0;
  context.nodes.length = 0;
  context.rawNodes = void 0;
  context.ops = void 0;
  context.root = void 0;
  context.bases = void 0;
  context.stored = void 0;
  context.baseValue = void 0;
  context.overlayReleased = true;
}
function isContainer2(value) {
  return value !== null && typeof value === "object";
}

// node_modules/@earendil-works/chord/dist/delta/index.js
var isObj = (value) => value !== null && typeof value === "object";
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
var RESERVED_SEGMENTS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var UnsafePathError = class extends Error {
  // Not a parameter property: Node's --experimental-strip-types rejects those,
  // and these files are meant to run under it directly.
  segment;
  constructor(segment) {
    super(`unsafe path segment: ${String(segment)}`);
    this.segment = segment;
    this.name = "UnsafePathError";
  }
};
function assertValidOp(op) {
  if (!Array.isArray(op) || op.length === 0)
    throw new TypeError("op is not a tuple");
  switch (op[0]) {
    case "r":
      if (op.length !== 2)
        throw new TypeError("r arity");
      return;
    case "s":
      if (op.length !== 3)
        throw new TypeError("s arity");
      assertPathArg(op[1], true);
      return;
    case "d":
      if (op.length !== 2)
        throw new TypeError("d arity");
      assertPathArg(op[1], true);
      return;
    case "a":
      if (op.length !== 3 || typeof op[2] !== "string")
        throw new TypeError("a shape");
      assertPathArg(op[1], true);
      return;
    case "t":
      if (op.length !== 3 || !Number.isInteger(op[2]) || op[2] < 0)
        throw new TypeError("t shape");
      assertPathArg(op[1], true);
      return;
    case "p": {
      if (op.length !== 5)
        throw new TypeError("p arity");
      assertPathArg(op[1]);
      if (!Number.isInteger(op[2]) || op[2] < 0)
        throw new TypeError("p index");
      if (!Number.isInteger(op[3]) || op[3] < 0)
        throw new TypeError("p remove");
      if (!Array.isArray(op[4]))
        throw new TypeError("p items");
      return;
    }
    case "m":
      if (op.length !== 3)
        throw new TypeError("m arity");
      assertPathArg(op[1]);
      assertPermutation(op[2]);
      return;
    // Silently skipping an unknown verb is how a newer producer's op vanishes.
    default:
      throw new TypeError(`unknown op verb: ${String(op[0])}`);
  }
}
function assertPathArg(p, nonEmpty = false) {
  if (!Array.isArray(p))
    throw new TypeError("path is not an array");
  if (nonEmpty && p.length === 0)
    throw new TypeError("path is empty");
  assertSafePath(p);
}
function assertPermutation(value) {
  if (!Array.isArray(value))
    throw new TypeError("m permutation is not an array");
  const seen = new Uint8Array(value.length);
  for (const index3 of value) {
    if (!Number.isInteger(index3) || index3 < 0 || index3 >= value.length || seen[index3] !== 0) {
      throw new TypeError("m permutation is not a bijection");
    }
    seen[index3] = 1;
  }
}
function assertSafePath(path) {
  for (const seg of path) {
    if (typeof seg === "string") {
      if (RESERVED_SEGMENTS.has(seg))
        throw new UnsafePathError(seg);
    } else if (!Number.isInteger(seg) || seg < 0) {
      throw new UnsafePathError(seg);
    }
  }
}
function assertIndexInRange(parent, index3) {
  if (index3 > parent.length)
    throw new UnsafePathError(index3);
}
var PathError = class extends Error {
  path;
  constructor(path) {
    super(`unresolvable path: ${JSON.stringify(path)}`);
    this.path = path;
    this.name = "PathError";
  }
};
function apply(target, ops) {
  return applyOps(target, ops);
}
function applyOps(target, ops) {
  let root = target;
  for (const op of ops) {
    assertValidOp(op);
    if (op[0] === "r") {
      root = op[1];
      continue;
    }
    const path = op[1];
    assertSafePath(path);
    if (op[0] === "p") {
      const target_ = path.length === 0 ? root : resolve(root, path);
      if (!Array.isArray(target_))
        throw new PathError(path);
      target_.splice(op[2], op[3]);
      const chunkSize = 1e4;
      for (let offset = 0; offset < op[4].length; offset += chunkSize) {
        target_.splice(op[2] + offset, 0, ...op[4].slice(offset, offset + chunkSize));
      }
      continue;
    }
    if (op[0] === "m") {
      const target_ = path.length === 0 ? root : resolve(root, path);
      if (!Array.isArray(target_) || target_.length !== op[2].length)
        throw new PathError(path);
      const previous = target_.slice();
      for (let index3 = 0; index3 < op[2].length; index3++)
        target_[index3] = previous[op[2][index3]];
      continue;
    }
    const parent = resolve(root, path.slice(0, -1));
    const key = path[path.length - 1];
    if (Array.isArray(parent)) {
      if (typeof key !== "number")
        throw new UnsafePathError(key);
      assertIndexInRange(parent, key);
    }
    const write = (value) => {
      Object.defineProperty(parent, key, { value, writable: true, enumerable: true, configurable: true });
    };
    const read2 = () => Object.hasOwn(parent, key) ? parent[key] : void 0;
    switch (op[0]) {
      case "s":
        write(op[2]);
        break;
      case "d":
        if (Array.isArray(parent)) {
          if (typeof key !== "number" || key >= parent.length)
            throw new PathError(path);
          parent.splice(key, 1);
        } else
          delete parent[key];
        break;
      case "a": {
        const current = read2();
        if (typeof current !== "string")
          throw new PathError(path);
        write(`${current}${op[2]}`);
        break;
      }
      case "t": {
        const current = read2();
        if (typeof current !== "string")
          throw new PathError(path);
        write(current.slice(op[2]));
        break;
      }
    }
  }
  return root;
}
function applyImmutable(target, ops) {
  return applyImmutableBatches(target, [ops]);
}
function applyImmutableBatches(target, batches) {
  let root = target;
  const owned = /* @__PURE__ */ new WeakSet();
  for (const ops of batches) {
    for (const op of ops) {
      assertValidOp(op);
      if (op[0] === "r") {
        root = op[1];
        continue;
      }
      root = copyContainers(root, op[0] === "p" || op[0] === "m" ? op[1] : op[1].slice(0, -1), owned);
      root = applyOps(root, [op]);
    }
  }
  return root;
}
function copyContainers(root, path, owned) {
  const copy2 = (value) => {
    if (Array.isArray(value))
      return value.slice();
    if (!isObj(value))
      throw new PathError(path);
    const result = Object.create(Object.getPrototypeOf(value) === null ? null : Object.prototype);
    for (const key of Object.keys(value)) {
      Object.defineProperty(result, key, {
        value: value[key],
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
    return result;
  };
  if (!isObj(root))
    throw new PathError(path);
  let copiedRoot;
  if (owned.has(root))
    copiedRoot = root;
  else {
    copiedRoot = copy2(root);
    owned.add(copiedRoot);
  }
  let destination = copiedRoot;
  for (const segment of path) {
    if (!Object.hasOwn(destination, segment))
      throw new PathError(path);
    if (Array.isArray(destination) && typeof segment !== "number")
      throw new UnsafePathError(segment);
    const child = destination[segment];
    if (!isObj(child))
      throw new PathError(path);
    if (owned.has(child)) {
      destination = child;
      continue;
    }
    const copiedChild = copy2(child);
    Object.defineProperty(destination, segment, {
      value: copiedChild,
      writable: true,
      enumerable: true,
      configurable: true
    });
    owned.add(copiedChild);
    destination = copiedChild;
  }
  return copiedRoot;
}
function resolveValue(root, path) {
  let node = root;
  for (const seg of path) {
    if (!isObj(node))
      throw new PathError(path);
    if (Array.isArray(node) && typeof seg !== "number")
      throw new UnsafePathError(seg);
    if (!Object.hasOwn(node, seg))
      throw new PathError(path);
    node = node[seg];
  }
  return node;
}
function resolve(root, path) {
  const node = resolveValue(root, path);
  if (!isObj(node))
    throw new PathError(path);
  return node;
}

// node_modules/@earendil-works/chord/dist/services/state-internals.js
var sources = /* @__PURE__ */ new WeakMap();
function registerReplicatedStateInternals(value, internals) {
  sources.set(value, internals);
}

// node_modules/@earendil-works/chord/dist/services/state.js
var StateSubscriber = class {
  #listener;
  #reportError;
  #pending = [];
  #running = false;
  #started = false;
  #closed = false;
  constructor(listener, reportError) {
    this.#listener = listener;
    this.#reportError = reportError;
  }
  push(frame) {
    if (this.#closed)
      return;
    if (this.#pending.length === 100) {
      const hydration = this.#started ? void 0 : this.#pending[0];
      this.#pending.length = 0;
      if (hydration !== void 0)
        this.#pending.push(hydration);
    }
    this.#pending.push(frame);
  }
  drain() {
    if (this.#running || this.#closed)
      return;
    this.#running = true;
    for (let frame = this.#pending.shift(); frame !== void 0; frame = this.#pending.shift()) {
      this.#started = true;
      try {
        const result = this.#listener(frame.value, frame.context, frame.delivery);
        if (isPromiseLike(result)) {
          void Promise.resolve(result).then(() => this.#resume(), (error) => {
            this.#report(error);
            this.#resume();
          });
          return;
        }
      } catch (error) {
        this.#report(error);
      }
    }
    this.#running = false;
  }
  clear() {
    this.#pending.length = 0;
  }
  close() {
    this.#closed = true;
    this.clear();
  }
  #resume() {
    this.#running = false;
    this.drain();
  }
  #report(error) {
    try {
      this.#reportError(toError(error));
    } catch (reportError) {
      reportErrorAsync(toError(reportError));
    }
  }
};
var ReplicatedStatePublisher = class {
  #listeners = /* @__PURE__ */ new Map();
  #reportError;
  #sourceListeners = /* @__PURE__ */ new Set();
  #publications = [];
  #value;
  #sequence = 0;
  #delivering = false;
  constructor(initial, reportError = reportErrorAsync) {
    this.#value = initial;
    this.#reportError = reportError;
  }
  get value() {
    return this.#value;
  }
  snapshot() {
    return { value: this.#value, sequence: this.#sequence };
  }
  subscribe(listener) {
    const { value, sequence: sequence2 } = this.snapshot();
    const subscriber = new StateSubscriber(listener, this.#reportError);
    this.#listeners.set(subscriber, sequence2);
    subscriber.push({ value, context: serviceDeliveryContext(), delivery: { kind: "hydrate", sequence: sequence2 } });
    subscriber.drain();
    return () => {
      subscriber.close();
      this.#listeners.delete(subscriber);
    };
  }
  subscribeSource(listener) {
    this.#sourceListeners.add(listener);
    return () => this.#sourceListeners.delete(listener);
  }
  /** Publish an already-prepared immutable revision and return isolated listener failures. */
  publish(value, ops, context) {
    this.#value = value;
    this.#sequence += 1;
    this.#publications.push({ value, ops, sequence: this.#sequence, context });
    if (this.#delivering)
      return [];
    this.#delivering = true;
    const errors = [];
    try {
      for (let publication = this.#publications.shift(); publication !== void 0; publication = this.#publications.shift()) {
        for (const listener of [...this.#sourceListeners]) {
          try {
            listener(publication.ops, publication.sequence, publication.context);
          } catch (error) {
            errors.push(error);
          }
        }
        const delivery = { kind: "update", sequence: publication.sequence };
        for (const [subscriber, hydratedSequence] of [...this.#listeners]) {
          if (publication.sequence <= hydratedSequence)
            continue;
          subscriber.push({ value: publication.value, context: publication.context, delivery });
          subscriber.drain();
        }
      }
    } finally {
      this.#delivering = false;
    }
    return errors;
  }
};
var MutableReplicatedStateImpl = class {
  #tracker;
  #publisher;
  #changing = false;
  constructor(initial) {
    this.#tracker = track(initial);
    this.#publisher = new ReplicatedStatePublisher(this.#tracker.value);
    registerReplicatedStateInternals(this, {
      snapshot: () => this.#publisher.snapshot(),
      subscribe: (listener) => this.#publisher.subscribeSource(listener)
    });
  }
  get value() {
    return this.#tracker.value;
  }
  change(context, mutate) {
    if (this.#changing)
      throw new Error("Replicated state cannot be changed reentrantly from a change callback");
    this.#changing = true;
    let prepared;
    try {
      const change = this.#tracker.beginChange();
      try {
        const outcome = mutate(change.state);
        if (isPromiseLike(outcome)) {
          void Promise.resolve(outcome).catch(() => void 0);
          throw new TypeError("Replicated state change callbacks must be synchronous");
        }
        prepared = change.prepare();
      } catch (error) {
        change.abort();
        throw error;
      }
    } finally {
      this.#changing = false;
    }
    this.#tracker.adopt(prepared);
    if (prepared.ops.length === 0)
      return;
    throwCollectedErrors(this.#publisher.publish(prepared.value, prepared.ops, context), "Replicated state listeners failed");
  }
  replace(context, value) {
    if (this.#changing)
      throw new Error("Replicated state cannot be replaced from a change callback");
    const prepared = this.#tracker.prepareReplace(value);
    this.#tracker.adopt(prepared);
    if (prepared.ops.length === 0)
      return;
    throwCollectedErrors(this.#publisher.publish(prepared.value, prepared.ops, context), "Replicated state listeners failed");
  }
  subscribe(listener) {
    return this.#publisher.subscribe(listener);
  }
};
var AttachedReplicatedStateImpl = class {
  #publisher;
  #attachment;
  #reportError;
  #cursor;
  #disposed = false;
  constructor(attachment, options) {
    const { snapshot } = attachment;
    assertCursor(snapshot.cursor, "snapshot");
    this.#attachment = attachment;
    this.#cursor = snapshot.cursor;
    this.#reportError = options.onError ?? reportErrorAsync;
    this.#publisher = new ReplicatedStatePublisher(snapshot.value, (error) => this.#report(error));
    registerReplicatedStateInternals(this, {
      snapshot: () => this.#publisher.snapshot(),
      subscribe: (listener) => this.#publisher.subscribeSource(listener)
    });
  }
  get value() {
    return this.#publisher.value;
  }
  subscribe(listener) {
    return this.#publisher.subscribe(listener);
  }
  activate() {
    this.#attachment.activate((frame) => this.#receive(frame));
  }
  dispose() {
    if (this.#disposed)
      return;
    this.#disposed = true;
    this.#attachment.dispose();
  }
  #receive(frame) {
    if (this.#disposed)
      return;
    try {
      assertCursor(frame.cursor, "frame");
      const expected = this.#cursor + 1;
      if (frame.cursor !== expected) {
        throw new Error(`Replicated state source cursor has a gap: expected ${expected}, received ${frame.cursor}`);
      }
      this.#cursor = frame.cursor;
      const errors = this.#publisher.publish(frame.value, frame.ops, frame.context);
      if (errors.length === 1)
        this.#report(errors[0]);
      else if (errors.length > 1)
        this.#report(new AggregateError(errors, "Replicated state listeners failed"));
    } catch (error) {
      this.#fail(toError(error));
    }
  }
  #fail(error) {
    if (this.#disposed)
      return;
    this.#disposed = true;
    try {
      this.#attachment.dispose();
    } catch (disposeError) {
      this.#report(new AggregateError([error, disposeError], "Replicated state source contract failed"));
      return;
    }
    this.#report(error);
  }
  #report(error) {
    try {
      this.#reportError(toError(error));
    } catch (reportError) {
      reportErrorAsync(toError(reportError));
    }
  }
};
function attachReplicatedStateSource(source, options = {}) {
  const attachment = source.attach();
  try {
    const state2 = new AttachedReplicatedStateImpl(attachment, options);
    state2.activate();
    return state2;
  } catch (error) {
    try {
      attachment.dispose();
    } catch (disposeError) {
      throw new AggregateError([error, disposeError], "Failed to attach replicated state source");
    }
    throw error;
  }
}
function serviceDeliveryContext() {
  return BACKGROUND_CONTEXT;
}
function assertCursor(cursor, kind) {
  if (!Number.isSafeInteger(cursor))
    throw new TypeError(`Replicated state source ${kind} cursor must be a safe integer`);
}
function isPromiseLike(value) {
  return (typeof value === "object" && value !== null || typeof value === "function") && typeof value.then === "function";
}
function throwCollectedErrors(errors, message) {
  if (errors.length === 1)
    throw errors[0];
  if (errors.length > 1)
    throw new AggregateError(errors, message);
}
function reportErrorAsync(error) {
  queueMicrotask(() => {
    throw error;
  });
}
function toError(error) {
  return error instanceof Error ? error : new Error(String(error));
}

// node_modules/@earendil-works/chord/dist/api.js
function replicatedState(initialOrSource, options) {
  if (isReplicatedStateSource(initialOrSource))
    return attachReplicatedStateSource(initialOrSource, options);
  return new MutableReplicatedStateImpl(initialOrSource);
}
function isReplicatedStateSource(value) {
  return typeof value.attach === "function";
}

// node_modules/@earendil-works/pi-durable/dist/ids.js
function idFromNumber(value) {
  return value;
}
function seqFromNumber(value) {
  return value;
}

// node_modules/@earendil-works/pi-durable/dist/documents.js
function defineDoc(definition) {
  validateDefinition(definition);
  return { definition };
}
function validateDefinition(definition) {
  if (!Number.isSafeInteger(definition.version) || definition.version < 1) {
    throw new TypeError(`Document ${definition.kind} version must be a positive integer`);
  }
}
function resolveAddress(definition, args) {
  let index3 = 0;
  let scope;
  switch (definition.scope) {
    case "session":
      scope = { kind: "session" };
      break;
    case "conversation":
      scope = { kind: "conversation", conversationId: ownerId(args[index3++], definition) };
      break;
    case "task":
      scope = { kind: "task", taskId: ownerId(args[index3++], definition) };
      break;
  }
  const key = definition.family === true ? args[index3++] : void 0;
  const address = key === void 0 ? { kind: definition.kind, scope } : { kind: definition.kind, scope, key };
  return { address, id: addressId(address), nextArgument: index3 };
}
function ownerId(value, definition) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new TypeError(`Document ${definition.kind} requires a ${definition.scope} ID`);
  }
  return idFromNumber(value);
}
function addressId(address) {
  const owner = address.scope.kind === "session" ? null : address.scope.kind === "conversation" ? address.scope.conversationId : address.scope.taskId;
  return JSON.stringify([address.kind, address.scope.kind, owner, address.key ?? null]);
}
function documentCreate(definition, address, id) {
  const key = address.key === void 0 ? {} : { key: address.key };
  switch (address.scope.kind) {
    case "session":
      return { id, kind: address.kind, ...key, scope: address.scope };
    case "task":
      return { id, kind: address.kind, ...key, scope: address.scope };
    case "conversation":
      return {
        id,
        kind: address.kind,
        ...key,
        scope: address.scope,
        history: definition.history,
        fork: definition.fork
      };
  }
}
function checkRecordScope(definition, record) {
  if (record.scope.kind !== definition.scope || record.scope.kind === "conversation" && (record.history !== definition.history || record.fork !== definition.fork)) {
    throw new TypeError(`Document ${record.id} (${record.kind}) does not match the supplied definition semantics`);
  }
}
function checkRecordVersion(definition, record, version) {
  if (version > definition.version) {
    throw new Error(`Document ${record.id} (${record.kind}) has newer version ${version} than ${definition.version}`);
  }
  if (version < definition.version && definition.migrate === void 0) {
    throw new Error(`Document ${record.id} (${record.kind}) requires migration from version ${version}`);
  }
}
function materializeDocument(definition, stored) {
  return materializeDocumentValue(definition, stored.record, stored.version, stored.value);
}
function materializeDocumentValue(definition, record, version, value) {
  checkRecordScope(definition, record);
  checkRecordVersion(definition, record, version);
  if (version === definition.version)
    return value;
  return copyJson(definition.migrate(value, version));
}

// node_modules/@earendil-works/pi-durable/dist/entries.js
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

// node_modules/@earendil-works/pi-durable/dist/errors.js
var ReadAfterWrite = class extends Error {
  constructor(method) {
    super(`Tx.${method}() cannot read tables after the first table write`);
    this.name = "ReadAfterWrite";
  }
};
var StorageRejected = class extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "StorageRejected";
  }
};
var ConversationBusy = class extends Error {
  conversationId;
  constructor(conversationId) {
    super(`Conversation ${conversationId} is busy`);
    this.name = "ConversationBusy";
    this.conversationId = conversationId;
  }
};

// node_modules/@earendil-works/pi-durable/dist/harness/agent.js
var DEFAULT_RETRY_POLICY = {
  enabled: true,
  maxRetries: 3,
  baseDelayMs: 2e3,
  maxAgentDelayMs: 6e4
};
var DEFAULT_COMPACTION_POLICY = {
  enabled: true,
  reserveTokens: 16384,
  keepRecentTokens: 2e4,
  backgroundTokens: 32768
};
var DEFAULT_PROGRESS_POLICY = {
  partialIntervalMs: 100,
  outputIntervalMs: 100
};
var INSTRUCTIONS_KEY = "instructions";
var AgentDoc = defineDoc({
  kind: "pi.agent",
  version: 1,
  scope: "conversation",
  history: "rewindable",
  fork: "asOf",
  initial: () => ({}),
  checkpointWhen: () => true
});
function resolveSettings(settings2) {
  const extensions = settings2?.extensions;
  return {
    ...extensions === void 0 ? {} : { extensions },
    stream: { ...settings2?.stream },
    retry: { ...DEFAULT_RETRY_POLICY, ...settings2?.retry },
    compaction: { ...DEFAULT_COMPACTION_POLICY, ...settings2?.compaction },
    progress: { ...DEFAULT_PROGRESS_POLICY, ...settings2?.progress },
    toolExecution: settings2?.toolExecution ?? "parallel",
    steeringMode: settings2?.steeringMode ?? "one-at-a-time",
    followUpMode: settings2?.followUpMode ?? "one-at-a-time"
  };
}
async function configure(tx, conversationId, change) {
  const state2 = await tx.doc(AgentDoc, conversationId);
  applyChange(state2, change);
}
async function addTools(tx, conversationId, added) {
  const state2 = await tx.doc(AgentDoc, conversationId);
  const tools = state2.tools;
  if (tools === void 0)
    return;
  if (Array.isArray(tools)) {
    for (const name of added)
      if (!tools.includes(name))
        tools.push(name);
  } else {
    const remove = tools.remove;
    if (remove.some((name) => added.includes(name))) {
      state2.tools = { remove: remove.filter((name) => !added.includes(name)) };
    }
  }
}
function applyChange(state2, change) {
  const set = (key, value) => {
    if (value === void 0)
      return;
    if (value === null)
      delete state2[key];
    else
      state2[key] = value;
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
  set("instructions", change.instructions);
  set("cwd", change.cwd);
}
function isList(value) {
  return Array.isArray(value);
}
function names(items) {
  return items.map((item) => item.name);
}
async function createAgent(tx, conversation) {
  if (conversation.parent !== void 0)
    return;
  const agent = await tx.doc(AgentDoc, conversation.id);
  if (conversation.owner === void 0)
    return;
  const owner = await tx.doc(AgentDoc, conversation.owner.conversationId);
  Object.assign(agent, copyJson(owner));
}
function agentHooks(agent, taskName) {
  const handlers = [];
  for (const extension of agent.extensions) {
    for (const hook2 of extension.hooks ?? [])
      if (hook2.task === taskName)
        handlers.push(hook2.handlers);
  }
  return handlers;
}
function resolveAgent(state2, snapshot, settings2, report) {
  const extensions = selectExtensions(state2?.extensions, snapshot, settings2);
  const composed = /* @__PURE__ */ new Map();
  for (const extension of extensions)
    for (const tool of extension.tools ?? [])
      composed.set(tool.name, tool);
  const sections = /* @__PURE__ */ new Map();
  for (const extension of extensions) {
    for (const section2 of extension.sections ?? [])
      sections.set(section2.key, section2);
  }
  for (const extension of extensions) {
    for (const wrap of extension.wraps ?? []) {
      if ("tool" in wrap)
        applyWrap(composed, wrap.tool, (tool) => wrap.wrap(tool), (tool) => tool.name, report);
      else
        applyWrap(sections, wrap.section, (section2) => wrap.wrap(section2), (section2) => section2.key, report);
    }
  }
  const filter = state2?.tools;
  let tools;
  if (filter === void 0)
    tools = [...composed.values()];
  else if (Array.isArray(filter)) {
    tools = [];
    for (const name of new Set(filter)) {
      const tool = composed.get(name);
      if (tool !== void 0)
        tools.push(tool);
    }
  } else {
    const removed = new Set(filter.remove);
    tools = [...composed.values()].filter((tool) => !removed.has(tool.name));
  }
  const instructions = state2?.instructions;
  const agentSections = [...sections.values()];
  if (instructions !== void 0)
    agentSections.push({ key: INSTRUCTIONS_KEY, render: () => instructions });
  const agent = {
    ...state2?.model === void 0 ? {} : { model: state2.model },
    thinkingLevel: state2?.thinkingLevel ?? "off",
    extensions,
    tools,
    sections: agentSections,
    ...instructions === void 0 ? {} : { instructions },
    ...state2?.cwd === void 0 ? {} : { cwd: state2.cwd }
  };
  return agent;
}
function selectExtensions(stored, snapshot, settings2) {
  let selected;
  if (Array.isArray(stored))
    selected = stored;
  else {
    const base = settings2.extensions?.map((extension) => extension.name) ?? snapshot.installed().map((e) => e.name);
    const edit = stored;
    const removed = new Set(edit?.remove ?? []);
    selected = [...base, ...edit?.add ?? []].filter((name) => !removed.has(name));
  }
  const extensions = [];
  for (const name of new Set(selected)) {
    const extension = snapshot.extension(name);
    if (extension !== void 0)
      extensions.push(extension);
  }
  return extensions;
}
function applyWrap(items, target, wrap, nameOf, report) {
  const item = items.get(target);
  if (item === void 0)
    return;
  try {
    const wrapped = wrap(item);
    if (nameOf(wrapped) !== target)
      throw new Error(`Wrapper renamed ${target} to ${nameOf(wrapped)}`);
    items.set(target, wrapped);
  } catch (error) {
    items.delete(target);
    report(error);
  }
}

// node_modules/@earendil-works/pi-ai/dist/utils/text.js
function contentText(content, separator = "\n") {
  if (typeof content === "string")
    return content;
  return content.filter((block) => block.type === "text").map((block) => block.text).join(separator);
}
function getSystemMessageText(message) {
  const parts = [contentText(message.content)];
  for (const text of Object.values(message.sections ?? {})) {
    if (text !== null)
      parts.push(text);
  }
  return parts.filter((part) => part.length > 0).join("\n\n");
}

// node_modules/@earendil-works/pi-ai/dist/utils/estimate.js
var CHARS_PER_TOKEN = 4;
var ESTIMATED_IMAGE_CHARS = 4800;
function calculateContextTokens(usage) {
  return usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}
function safeJsonStringify(value) {
  try {
    return JSON.stringify(value) ?? "undefined";
  } catch {
    return "[unserializable]";
  }
}
function estimateTextAndImageContentChars(content) {
  if (typeof content === "string")
    return content.length;
  let chars = 0;
  for (const block of content)
    chars += block.type === "text" ? block.text.length : ESTIMATED_IMAGE_CHARS;
  return chars;
}
function estimateTextTokens(text) {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}
function estimateTextAndImageContentTokens(content) {
  return Math.ceil(estimateTextAndImageContentChars(content) / CHARS_PER_TOKEN);
}
function estimateMessageTokens(message) {
  let chars = 0;
  if (message.role === "system") {
    return estimateTextTokens(getSystemMessageText(message)) + estimateToolsTokens(message.toolsAdded) + estimateToolsTokens(message.toolsRemoved);
  }
  if (message.role === "user")
    return estimateTextAndImageContentTokens(message.content);
  if (message.role === "toolResult")
    return estimateTextAndImageContentTokens(message.content);
  for (const block of message.content) {
    if (block.type === "text") {
      chars += block.text.length;
    } else if (block.type === "thinking") {
      chars += block.thinking.length;
    } else {
      chars += block.name.length + safeJsonStringify(block.arguments).length;
    }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN);
}
function estimateToolsTokens(tools) {
  if (!tools || tools.length === 0)
    return 0;
  return estimateTextTokens(safeJsonStringify(tools));
}

// node_modules/@earendil-works/pi-ai/dist/utils/retry.js
function buildProviderErrorPattern(patterns) {
  return new RegExp(patterns.join("|"), "i");
}
var NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN = buildProviderErrorPattern([
  // OpenCode Go/free-tier limits returned as 429 JSON error types by OpenCode's
  // Zen API. These are subscription/account limits, not transient throttles.
  "GoUsageLimitError",
  "FreeUsageLimitError",
  // OpenCode Go subscription-limit text asks users to enable available-balance
  // usage after rolling/weekly/monthly limits are reached.
  "Monthly usage limit reached",
  "available balance",
  // Generic quota/budget/billing exhaustion. `insufficient_quota` is OpenAI's
  // quota/billing error code; the other strings cover common gateway wording.
  "insufficient_quota",
  "out of budget",
  "quota exceeded",
  "billing",
  // Sign in with ChatGPT: the subscription's shared usage limit, which resets
  // after hours rather than seconds.
  "subscription_sharing_usage_limit_exceeded"
]);
var RETRYABLE_PROVIDER_ERROR_PATTERN = buildProviderErrorPattern([
  // Generic provider load, HTTP status, and server-side transient failures.
  "overloaded",
  "currently experiencing high demand",
  "model is at capacity",
  "rate.?limit",
  "too many requests",
  "429",
  "500",
  "502",
  "503",
  "504",
  "520",
  "524",
  "service.?unavailable",
  "server.?error",
  "internal.?error",
  // Wrapper/provider text for transient upstream failures, including OpenRouter
  // "Provider returned error" responses (#2264).
  "provider.?returned.?error",
  "exceeded request buffer limit while retrying upstream",
  // Network, proxy, and fetch transport failures. This includes OpenAI Codex
  // raw-fetch failures such as "upstream connect", "connection refused", and
  // "reset before headers" (#733), plus OpenRouter connection drops (#3317).
  "network.?error",
  "connection.?error",
  "connection.?refused",
  "connection.?lost",
  "other side closed",
  "fetch failed",
  "getaddrinfo",
  "ENOTFOUND",
  "EAI_AGAIN",
  "upstream.?connect",
  "reset before headers",
  "socket hang up",
  "socket connection was closed",
  "timed? out",
  "timeout",
  "terminated",
  // WebSocket transports can report close/error text instead of HTTP/fetch text.
  "websocket.?closed",
  "websocket.?error",
  // Premature stream endings from SDKs and transports. Anthropic can throw
  // "stream ended without ..." and "Anthropic stream ended before message_stop"
  // (#4433); Bedrock/Smithy can throw an HTTP/2 no-response error (#3594).
  "ended without",
  "stream ended before message_stop",
  "stream ended before a terminal response event",
  "http2 request did not get a response",
  // Provider-requested retry delay cap failures should flow through the outer
  // retry policy so callers can surface/abort the backoff (#1123).
  "retry delay",
  // Explicit retry guidance emitted mid-stream by OpenAI Responses and Bedrock
  // stream exceptions (#6019).
  "you can retry your request",
  "try your request again",
  "please retry your request",
  // gRPC based providers (e.g. NVIDIA NIM)
  "ResourceExhausted",
  // Sign in with ChatGPT: usage or user data temporarily unavailable. Usage
  // failures can arrive mid-stream without an HTTP 503 in the message.
  "subscription_sharing_usage_unavailable",
  "subscription_sharing_user_unavailable"
]);
var DEFAULT_MAX_AGENT_RETRY_DELAY_MS = 6e4;
function retryDelayMs(policy, attempt) {
  const delay2 = policy.baseDelayMs * 2 ** Math.max(0, attempt - 1);
  const safeDelay = Number.isSafeInteger(delay2) ? delay2 : Number.MAX_SAFE_INTEGER;
  return Math.min(safeDelay, policy.maxAgentDelayMs ?? DEFAULT_MAX_AGENT_RETRY_DELAY_MS);
}
function isRetryableAssistantError(message) {
  if (message.stopReason !== "error" || !message.errorMessage)
    return false;
  const errorMessage = message.errorMessage;
  if (NON_RETRYABLE_PROVIDER_LIMIT_ERROR_PATTERN.test(errorMessage))
    return false;
  return RETRYABLE_PROVIDER_ERROR_PATTERN.test(errorMessage);
}

// node_modules/@earendil-works/pi-durable/dist/tasks.js
function defineTask(definition) {
  return { definition };
}

// node_modules/@earendil-works/pi-durable/dist/harness/context.js
var SCAN_PAGE_SIZE = 256;
var EXCLUDED_STOP_REASONS = /* @__PURE__ */ new Set(["aborted", "error", "deferred"]);
var MISSING_RESULT_TEXT = "Tool result unavailable: history ends before this call completed.";
async function captureContextBounds(storage, conversationId, context, at) {
  let tail;
  if (at === void 0) {
    tail = (await storage.scanEntries({ conversationId }, 1, void 0, context)).items[0]?.id;
    if (tail === void 0)
      return void 0;
  } else {
    if (await storage.entry(conversationId, at, context) === void 0) {
      throw new Error(`Entry ${at} is not visible from conversation ${conversationId}`);
    }
    tail = at;
  }
  return { head: await storage.findLatestHeadMarker(conversationId, tail, context), tail };
}
async function readContext(session, storage, conversationId, context, at) {
  const bounds = await session.readOnLine(() => captureContextBounds(storage, conversationId, context, at));
  return deriveContext(storage, conversationId, bounds, context);
}
async function deriveContext(storage, conversationId, bounds, context) {
  if (bounds === void 0)
    return { head: void 0, entries: [], contributions: [], messages: [] };
  const head = bounds.head;
  const range = await scanRange(storage, conversationId, bounds, context);
  const edits = /* @__PURE__ */ new Map();
  for (const entry of range)
    for (const edit of entry.edits ?? [])
      edits.set(edit.target, edit);
  const entries = selectActive(head, range);
  const contributions = entries.map((entry) => {
    const edit = edits.get(entry.id);
    if (edit?.action === "omit")
      return [];
    const contributed = edit?.action === "replace" ? edit.messages : entry.model ?? [];
    return contributed.filter((message) => message.role !== "assistant" || !EXCLUDED_STOP_REASONS.has(message.stopReason));
  });
  return { head, entries, contributions, messages: orderToolResults(contributions.flat()) };
}
async function activeEntries(storage, conversationId, bounds, context) {
  if (bounds === void 0)
    return [];
  return selectActive(bounds.head, await scanRange(storage, conversationId, bounds, context));
}
async function scanRange(storage, conversationId, bounds, context) {
  const head = bounds.head;
  const range = [];
  let cursor;
  do {
    const page2 = await storage.scanEntries(head === void 0 ? { conversationId, maxEntryId: bounds.tail } : { conversationId, minEntryId: head.head, maxEntryId: bounds.tail }, SCAN_PAGE_SIZE, cursor, context);
    range.push(...page2.items);
    cursor = page2.next;
  } while (cursor !== void 0);
  return range.reverse();
}
function selectActive(head, range) {
  return head === void 0 ? range : [head, ...range.filter((entry) => entry.head === void 0)];
}
function orderToolResults(messages) {
  const ordered = [];
  for (let index3 = 0; index3 < messages.length; index3++) {
    const message = messages[index3];
    if (message.role === "toolResult")
      continue;
    ordered.push(message);
    if (message.role !== "assistant")
      continue;
    const calls = message.content.filter((content) => content.type === "toolCall");
    if (calls.length === 0)
      continue;
    const results = /* @__PURE__ */ new Map();
    for (let next = index3 + 1; next < messages.length && messages[next].role !== "assistant"; next++) {
      const candidate = messages[next];
      if (candidate.role === "toolResult" && !results.has(candidate.toolCallId)) {
        results.set(candidate.toolCallId, next);
      }
    }
    for (const call of calls) {
      const resultIndex = results.get(call.id);
      ordered.push(resultIndex === void 0 ? missingResult(call, message.timestamp) : messages[resultIndex]);
    }
  }
  return ordered;
}
function missingResult(call, timestamp) {
  return {
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text: MISSING_RESULT_TEXT }],
    isError: true,
    details: { reason: "missing_result" },
    timestamp
  };
}

// node_modules/@earendil-works/pi-ai/dist/utils/overflow.js
var OVERFLOW_PATTERNS = [
  /prompt (?:is )?too long/i,
  // Anthropic and z.ai token overflow
  /prompt exceeds max length/i,
  // z.ai CN endpoint token overflow
  /request_too_large/i,
  // Anthropic request byte-size overflow (HTTP 413)
  /input is too long for requested model/i,
  // Amazon Bedrock
  /exceeds the context window/i,
  // OpenAI (Completions & Responses API)
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i,
  // OpenAI-compatible proxies (LiteLLM)
  /input token count.*exceeds the maximum/i,
  // Google (Gemini)
  /maximum prompt length is \d+/i,
  // xAI (Grok)
  /reduce the length of the messages/i,
  // Groq
  /maximum context length is \d+ tokens/i,
  // OpenRouter (most backends)
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i,
  // OpenRouter/Poolside
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i,
  // Together AI
  /exceeds the limit of \d+/i,
  // GitHub Copilot
  /exceeds the available context size/i,
  // llama.cpp server
  /greater than the context length/i,
  // LM Studio
  /context window exceeds limit/i,
  // MiniMax
  /exceeded model token limit/i,
  // Kimi For Coding
  /too large for model with \d+ maximum context length/i,
  // Mistral
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i,
  // DS4 server
  /model_context_window_exceeded/i,
  // z.ai non-standard finish_reason surfaced as error text
  /prompt too long; exceeded (?:max )?context length/i,
  // Ollama explicit overflow error
  /range of input length should be/i,
  // DashScope / Qwen Token Plan
  /context[_ ]length[_ ]exceeded/i,
  // Generic fallback
  /too many tokens/i,
  // Generic fallback
  /token limit exceeded/i
  // Generic fallback
];
var CEREBRAS_BODYLESS_OVERFLOW_PATTERN = /^4(?:00|13)\s*(?:status code)?\s*\(no body\)/i;
var NON_OVERFLOW_PATTERNS = [
  /^(Throttling error|Service unavailable):/i,
  // AWS Bedrock non-overflow errors (human-readable prefixes from formatBedrockError)
  /rate limit/i,
  // Generic rate limiting
  /too many requests/i
  // Generic HTTP 429 style
];
function isContextOverflow(message, contextWindow) {
  if (message.stopReason === "error" && message.errorMessage) {
    const isNonOverflow = NON_OVERFLOW_PATTERNS.some((p) => p.test(message.errorMessage));
    if (!isNonOverflow) {
      if (OVERFLOW_PATTERNS.some((p) => p.test(message.errorMessage))) {
        return true;
      }
      if (message.provider === "cerebras" && CEREBRAS_BODYLESS_OVERFLOW_PATTERN.test(message.errorMessage)) {
        return true;
      }
    }
  }
  if (contextWindow && message.stopReason === "stop") {
    const inputTokens = message.usage.input + message.usage.cacheRead;
    if (inputTokens > contextWindow) {
      return true;
    }
  }
  if (contextWindow && message.stopReason === "length" && message.usage.output === 0) {
    const inputTokens = message.usage.input + message.usage.cacheRead;
    if (inputTokens >= contextWindow * 0.99) {
      return true;
    }
  }
  return false;
}

// node_modules/@earendil-works/pi-ai/dist/utils/transcript.js
function isSystemMessage(message) {
  return message.role === "system";
}
function getCurrentTools(messages) {
  const tools = /* @__PURE__ */ new Map();
  for (const message of messages) {
    if (!isSystemMessage(message))
      continue;
    for (const tool of message.toolsRemoved ?? [])
      tools.delete(tool.name);
    for (const tool of message.toolsAdded ?? [])
      tools.set(tool.name, tool);
  }
  return [...tools.values()];
}
function toToolDeclaration(tool) {
  return {
    name: tool.name,
    description: tool.description,
    parameters: JSON.parse(JSON.stringify(tool.parameters)),
    ...tool.constrainedSampling === void 0 ? {} : { constrainedSampling: tool.constrainedSampling }
  };
}
function declarationsEqual(left, right) {
  return JSON.stringify(toToolDeclaration(left)) === JSON.stringify(toToolDeclaration(right));
}

// node_modules/@earendil-works/pi-durable/dist/harness/inbox.js
var InboxDoc = defineDoc({
  kind: "pi.inbox",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ items: [] }),
  checkpointWhen: (value) => value.items.length === 0
});
async function prepareBoundary(tx, conversationId, modes) {
  const head = (await tx.latestHeadMarker(conversationId))?.head;
  const inbox = await tx.doc(InboxDoc, conversationId);
  return {
    conversationId,
    inbox,
    steeringMode: modes.steeringMode,
    followUpMode: modes.followUpMode,
    head
  };
}
async function applyBoundary(tx, boundary, at, now) {
  const { conversationId, inbox } = boundary;
  const items = inbox.items;
  const reset = items.some((item) => item.mode === "write" && item.entry.head === "self");
  const final = at === "final" || reset;
  const pick = (mode, queueMode) => {
    const indexes = items.flatMap((item, index3) => item.mode === mode ? [index3] : []);
    return queueMode === "all" ? indexes : indexes.slice(0, 1);
  };
  const writes = items.flatMap((item, index3) => item.mode === "write" ? [index3] : []);
  const users = [...pick("steer", boundary.steeringMode), ...final ? pick("followUp", boundary.followUpMode) : []];
  users.sort((a, b) => a - b);
  for (const index3 of writes) {
    const item = items[index3];
    const draft = item.entry;
    if (isStale(boundary, draft)) {
      tx.settleSubmission(item.id, { status: "unanswered", reason: "stale" });
      continue;
    }
    const entry = await tx.appendEntry(conversationId, draft);
    if (draft.head !== void 0)
      boundary.head = draft.head === "self" ? entry.id : draft.head;
    tx.placeSubmission(item.id, entry.id);
  }
  const placed = [];
  for (const index3 of users) {
    const item = items[index3];
    const message = { role: "user", content: item.content, timestamp: now };
    const entry = await tx.appendEntry(UserEntry, conversationId, { model: [message] });
    tx.placeSubmission(item.id, entry.id);
    placed.push(item.id);
  }
  const removed = [...writes, ...users].sort((a, b) => b - a);
  for (const index3 of removed)
    items.splice(index3, 1);
  return { users: placed, reset };
}
function isStale(boundary, entry) {
  return typeof entry.head === "number" && boundary.head !== void 0 && entry.head < boundary.head;
}
async function removeInboxItem(tx, conversationId, id) {
  const items = (await tx.doc(InboxDoc, conversationId)).items;
  const index3 = items.findIndex((item) => item.id === id);
  if (index3 >= 0)
    items.splice(index3, 1);
}
async function withdrawQueuedInputs(tx, conversationId) {
  const items = (await tx.doc(InboxDoc, conversationId)).items;
  for (let index3 = items.length - 1; index3 >= 0; index3--) {
    const item = items[index3];
    if (item.mode === "write")
      continue;
    tx.settleSubmission(item.id, { status: "unanswered", reason: "aborted" });
    items.splice(index3, 1);
  }
}

// node_modules/@earendil-works/pi-durable/dist/harness/json.js
function assignJson(target, key, value) {
  const slots = target;
  const current = slots[key];
  if (isRecord(current) && isRecord(value)) {
    for (const name of Object.keys(current))
      if (!Object.hasOwn(value, name))
        delete current[name];
    for (const [name, child] of Object.entries(value))
      assignJson(current, name, child);
    return;
  }
  if (Array.isArray(current) && Array.isArray(value) && current.length <= value.length) {
    const items = current;
    for (let index3 = 0; index3 < value.length; index3++) {
      if (index3 < items.length)
        assignJson(items, index3, value[index3]);
      else
        items.push(value[index3]);
    }
    return;
  }
  if (current !== value)
    slots[key] = value;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// node_modules/@earendil-works/pi-durable/dist/harness/prompt.js
function replaySections(messages) {
  const shown = /* @__PURE__ */ new Map();
  for (const message of messages) {
    if (message.role !== "system" || message.sections === void 0)
      continue;
    for (const [key, value] of Object.entries(message.sections)) {
      if (value === null)
        shown.delete(key);
      else
        shown.set(key, value);
    }
  }
  return shown;
}
async function renderSections(sections, input, shown, report, context) {
  const desired = /* @__PURE__ */ new Map();
  for (const section2 of sections) {
    let text;
    try {
      text = await section2.render(input, context);
    } catch (error) {
      if (context.abortSignal?.aborted)
        throw error;
      report(error);
      const kept = shown.get(section2.key);
      if (kept !== void 0)
        desired.set(section2.key, kept);
      continue;
    }
    if (text === void 0)
      continue;
    desired.set(section2.key, section2.tag === false ? text : `<${section2.key}>
${text}
</${section2.key}>`);
  }
  return desired;
}
function planSystemEntries(view, desired, tools, timestamp) {
  const head = view.head;
  if (head !== void 0 && !view.entries.some((entry) => SystemEntry.is(entry) && entry.id > head.id)) {
    const edits = view.entries.filter((entry) => SystemEntry.is(entry)).map((entry) => ({ target: entry.id, action: "omit" }));
    const baseline = systemEntry(Object.fromEntries(desired), { toolsRemoved: [], toolsAdded: tools.map(toToolDeclaration) }, timestamp);
    return [edits.length === 0 ? baseline : { ...baseline, edits }];
  }
  const sections = planSections(replaySections(view.messages), desired);
  const changes = planTools(getCurrentTools(view.messages), tools);
  if (changes.toolsRemoved.length === 0 && changes.toolsAdded.length === 0) {
    return sections.map((patch) => systemEntry(patch, void 0, timestamp));
  }
  if (sections.length === 0)
    return [systemEntry(void 0, changes, timestamp)];
  return sections.map((patch, index3) => systemEntry(patch, index3 === sections.length - 1 ? changes : void 0, timestamp));
}
function planTools(offered, desired) {
  const wanted = new Map(desired.map((tool) => [tool.name, tool]));
  const kept = offered.filter((tool) => {
    const next = wanted.get(tool.name);
    return next !== void 0 && declarationsEqual(tool, next);
  });
  const keptNames = new Set(kept.map((tool) => tool.name));
  const added = desired.filter((tool) => !keptNames.has(tool.name));
  const replayed = [...kept, ...added];
  if (replayed.some((tool, index3) => tool.name !== desired[index3].name)) {
    return {
      toolsRemoved: offered.map((tool) => ({ name: tool.name })),
      toolsAdded: desired.map(toToolDeclaration)
    };
  }
  return {
    toolsRemoved: offered.filter((tool) => !keptNames.has(tool.name)).map((tool) => ({ name: tool.name })),
    toolsAdded: added.map(toToolDeclaration)
  };
}
function planSections(shown, desired) {
  const patchedOrder = [
    ...[...shown.keys()].filter((key) => desired.has(key)),
    ...[...desired.keys()].filter((key) => !shown.has(key))
  ];
  const desiredOrder = [...desired.keys()];
  if (patchedOrder.some((key, index3) => key !== desiredOrder[index3])) {
    return [Object.fromEntries([...shown.keys()].map((key) => [key, null])), Object.fromEntries(desired)];
  }
  const patch = {};
  for (const [key, value] of shown) {
    const next = desired.get(key);
    if (next !== value)
      patch[key] = next ?? null;
  }
  for (const [key, value] of desired)
    if (!shown.has(key))
      patch[key] = value;
  return Object.keys(patch).length === 0 ? [] : [patch];
}
function systemEntry(sections, tools, timestamp) {
  const message = {
    role: "system",
    content: "",
    ...sections === void 0 ? {} : { sections },
    ...tools === void 0 || tools.toolsRemoved.length === 0 ? {} : { toolsRemoved: tools.toolsRemoved },
    ...tools === void 0 || tools.toolsAdded.length === 0 ? {} : { toolsAdded: tools.toolsAdded },
    timestamp
  };
  return { model: [message] };
}

// node_modules/@earendil-works/pi-ai/dist/utils/uuid.js
var MAX_UUID_V7_TIMESTAMP = 281474976710655;
var MAX_SEQUENCE = (1n << 41n) - 1n;
var lastOrdinaryTimestamp = -1;
var sequence;
function uuidv7(timestampMs) {
  const requestedTimestamp = timestampMs ?? Date.now();
  if (!Number.isInteger(requestedTimestamp) || requestedTimestamp < 0 || requestedTimestamp > MAX_UUID_V7_TIMESTAMP) {
    throw new RangeError(`UUIDv7 timestamp must be an integer between 0 and ${MAX_UUID_V7_TIMESTAMP}`);
  }
  const effectiveTimestamp = timestampMs === void 0 ? Math.max(requestedTimestamp, lastOrdinaryTimestamp) : timestampMs;
  if (timestampMs === void 0)
    lastOrdinaryTimestamp = effectiveTimestamp;
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  if (sequence === void 0) {
    sequence = BigInt(bytes[1]) << 32n | BigInt(bytes[2]) << 24n | BigInt(bytes[3]) << 16n | BigInt(bytes[4]) << 8n | BigInt(bytes[5]);
  } else {
    if (sequence === MAX_SEQUENCE)
      throw new RangeError("UUIDv7 generator sequence exhausted");
    sequence++;
  }
  const timestamp = BigInt(effectiveTimestamp);
  for (let index3 = 5; index3 >= 0; index3--) {
    bytes[index3] = Number(timestamp >> BigInt((5 - index3) * 8)) & 255;
  }
  bytes[6] = 112 | Number(sequence >> 37n & 0x0fn);
  bytes[7] = Number(sequence >> 29n & 0xffn);
  bytes[8] = 128 | Number(sequence >> 23n & 0x3fn);
  bytes[9] = Number(sequence >> 15n & 0xffn);
  bytes[10] = Number(sequence >> 7n & 0xffn);
  bytes[11] = Number((sequence & 0x7fn) << 1n) | bytes[11] & 1;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10).join("")}`;
}

// node_modules/@earendil-works/pi-durable/dist/harness/provider.js
var ProviderDoc = defineDoc({
  kind: "pi.provider",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({ sessionId: uuidv7() }),
  checkpointWhen: () => true
});
async function ensureProviderSessionId(runtime, context) {
  const existing = await runtime.snapshot(ProviderDoc, runtime.conversationId, context);
  if (existing !== void 0)
    return existing.sessionId;
  let created;
  await runtime.commit(async (tx) => {
    created = (await tx.doc(ProviderDoc, runtime.conversationId)).sessionId;
    return void 0;
  }, context);
  if (created === void 0)
    throw new Error(`Conversation ${runtime.conversationId} has no provider session ID`);
  return created;
}

// node_modules/typebox/build/system/arguments/arguments.mjs
var arguments_exports = {};
__export(arguments_exports, {
  Match: () => Match
});
function Match(args, match) {
  return match[args.length]?.(...args) ?? (() => {
    throw Error("Invalid Arguments");
  })();
}

// node_modules/typebox/build/system/settings/settings.mjs
var settings_exports = {};
__export(settings_exports, {
  Get: () => Get,
  Reset: () => Reset,
  Set: () => Set2
});

// node_modules/typebox/build/guard/emit.mjs
var emit_exports = {};
__export(emit_exports, {
  And: () => And,
  ArrayLiteral: () => ArrayLiteral,
  ArrowFunction: () => ArrowFunction,
  Call: () => Call,
  ConstDeclaration: () => ConstDeclaration,
  Constant: () => Constant,
  Counted: () => Counted2,
  Entries: () => Entries2,
  Every: () => Every2,
  HasPropertyKey: () => HasPropertyKey2,
  If: () => If,
  IsArray: () => IsArray2,
  IsBigInt: () => IsBigInt2,
  IsBoolean: () => IsBoolean2,
  IsConstructor: () => IsConstructor2,
  IsDeepEqual: () => IsDeepEqual2,
  IsEqual: () => IsEqual2,
  IsFunction: () => IsFunction2,
  IsGreaterEqualThan: () => IsGreaterEqualThan2,
  IsGreaterThan: () => IsGreaterThan2,
  IsInteger: () => IsInteger2,
  IsLessEqualThan: () => IsLessEqualThan2,
  IsLessThan: () => IsLessThan2,
  IsMaxLength: () => IsMaxLength3,
  IsMinLength: () => IsMinLength3,
  IsNull: () => IsNull2,
  IsNumber: () => IsNumber2,
  IsObject: () => IsObject2,
  IsObjectNotArray: () => IsObjectNotArray2,
  IsString: () => IsString2,
  IsSymbol: () => IsSymbol2,
  IsUndefined: () => IsUndefined2,
  Keys: () => Keys2,
  Member: () => Member,
  MultipleOf: () => MultipleOf,
  New: () => New,
  Not: () => Not,
  Or: () => Or,
  ReduceAnd: () => ReduceAnd,
  ReduceOr: () => ReduceOr,
  Return: () => Return,
  Some: () => Some2,
  SomeAll: () => SomeAll2,
  Statements: () => Statements,
  Ternary: () => Ternary
});

// node_modules/typebox/build/guard/guard.mjs
var guard_exports = {};
__export(guard_exports, {
  Counted: () => Counted,
  Entries: () => Entries,
  EntriesRegExp: () => EntriesRegExp,
  Every: () => Every,
  EveryAll: () => EveryAll,
  GraphemeCount: () => GraphemeCount2,
  HasPropertyKey: () => HasPropertyKey,
  IsArray: () => IsArray,
  IsBigInt: () => IsBigInt,
  IsBoolean: () => IsBoolean,
  IsClassInstance: () => IsClassInstance,
  IsConstructor: () => IsConstructor,
  IsDeepEqual: () => IsDeepEqual,
  IsEqual: () => IsEqual,
  IsFunction: () => IsFunction,
  IsGreaterEqualThan: () => IsGreaterEqualThan,
  IsGreaterThan: () => IsGreaterThan,
  IsInteger: () => IsInteger,
  IsLessEqualThan: () => IsLessEqualThan,
  IsLessThan: () => IsLessThan,
  IsMaxLength: () => IsMaxLength2,
  IsMinLength: () => IsMinLength2,
  IsMultipleOf: () => IsMultipleOf,
  IsNull: () => IsNull,
  IsNumber: () => IsNumber,
  IsObject: () => IsObject,
  IsObjectNotArray: () => IsObjectNotArray,
  IsString: () => IsString,
  IsSymbol: () => IsSymbol,
  IsUndefined: () => IsUndefined,
  IsUnsafePropertyKey: () => IsUnsafePropertyKey,
  IsValueLike: () => IsValueLike,
  Keys: () => Keys,
  ShiftLeft: () => ShiftLeft,
  Some: () => Some,
  SomeAll: () => SomeAll,
  Symbols: () => Symbols,
  Values: () => Values
});

// node_modules/typebox/build/guard/string.mjs
function IsBetween(value, min, max) {
  return value >= min && value <= max;
}
function IsZeroWidthJoiner(value) {
  return value === 8205;
}
function IsHighSurrogate(value) {
  return IsBetween(value, 55296, 56319);
}
function IsRegionalIndicator(value) {
  return IsBetween(value, 127462, 127487);
}
function IsVariationSelector(value) {
  return IsBetween(value, 65024, 65039);
}
function IsCombiningMark(value) {
  return IsBetween(value, 768, 879) || IsBetween(value, 6832, 6911) || IsBetween(value, 7616, 7679) || IsBetween(value, 65056, 65071);
}
function CodePointLength(value) {
  return value > 65535 ? 2 : 1;
}
function ConsumeModifiers(value, index3) {
  while (index3 < value.length) {
    const point = value.codePointAt(index3);
    if (IsCombiningMark(point) || IsVariationSelector(point)) {
      index3 += CodePointLength(point);
    } else {
      break;
    }
  }
  return index3;
}
function NextGraphemeClusterIndex(value, clusterStart) {
  const startCP = value.codePointAt(clusterStart);
  let clusterEnd = clusterStart + CodePointLength(startCP);
  clusterEnd = ConsumeModifiers(value, clusterEnd);
  while (clusterEnd < value.length - 1 && IsZeroWidthJoiner(value.codePointAt(clusterEnd))) {
    const nextCP = value.codePointAt(clusterEnd + 1);
    clusterEnd += 1 + CodePointLength(nextCP);
    clusterEnd = ConsumeModifiers(value, clusterEnd);
  }
  if (IsRegionalIndicator(startCP) && clusterEnd < value.length && IsRegionalIndicator(value.codePointAt(clusterEnd))) {
    clusterEnd += CodePointLength(value.codePointAt(clusterEnd));
  }
  return clusterEnd;
}
function IsGraphemeCodePoint(value) {
  return value >= 768 && // above special range
  (IsHighSurrogate(value) || IsCombiningMark(value) || IsVariationSelector(value) || IsZeroWidthJoiner(value));
}
function GraphemeCount(value) {
  let count = 0;
  let index3 = 0;
  while (index3 < value.length) {
    index3 = NextGraphemeClusterIndex(value, index3);
    count++;
  }
  return count;
}
function IsMinLengthSegmented(value, minLength) {
  let count = 0;
  let index3 = 0;
  while (index3 < value.length) {
    index3 = NextGraphemeClusterIndex(value, index3);
    if (++count >= minLength)
      return true;
  }
  return false;
}
function IsMaxLengthSegmented(value, maxLength) {
  let count = 0;
  let index3 = 0;
  while (index3 < value.length) {
    index3 = NextGraphemeClusterIndex(value, index3);
    if (++count > maxLength)
      return false;
  }
  return true;
}
function IsMinLength(value, minLength) {
  if (minLength === 0)
    return true;
  if (value.length < minLength)
    return false;
  let index3 = 0;
  while (true) {
    if (IsGraphemeCodePoint(value.charCodeAt(index3))) {
      return IsMinLengthSegmented(value, minLength);
    }
    if (++index3 >= minLength)
      return true;
  }
}
function IsMaxLength(value, maxLength) {
  if (value.length <= maxLength)
    return true;
  let index3 = 0;
  while (true) {
    if (IsGraphemeCodePoint(value.charCodeAt(index3))) {
      return IsMaxLengthSegmented(value, maxLength);
    }
    if (++index3 > maxLength)
      return false;
  }
}

// node_modules/typebox/build/guard/guard.mjs
function IsArray(value) {
  return Array.isArray(value);
}
function IsBigInt(value) {
  return IsEqual(typeof value, "bigint");
}
function IsBoolean(value) {
  return IsEqual(typeof value, "boolean");
}
function IsConstructor(value) {
  if (IsUndefined(value) || !IsFunction(value))
    return false;
  const result = Function.prototype.toString.call(value);
  if (/^class\s/.test(result))
    return true;
  if (/\[native code\]/.test(result))
    return true;
  return false;
}
function IsFunction(value) {
  return IsEqual(typeof value, "function");
}
function IsInteger(value) {
  return Number.isInteger(value);
}
function IsNull(value) {
  return IsEqual(value, null);
}
function IsNumber(value) {
  return Number.isFinite(value);
}
function IsObjectNotArray(value) {
  return IsObject(value) && !IsArray(value);
}
function IsObject(value) {
  return IsEqual(typeof value, "object") && !IsNull(value);
}
function IsString(value) {
  return IsEqual(typeof value, "string");
}
function IsSymbol(value) {
  return IsEqual(typeof value, "symbol");
}
function IsUndefined(value) {
  return IsEqual(value, void 0);
}
function IsEqual(left, right) {
  return left === right;
}
function IsGreaterThan(left, right) {
  return left > right;
}
function IsLessThan(left, right) {
  return left < right;
}
function IsLessEqualThan(left, right) {
  return left <= right;
}
function IsGreaterEqualThan(left, right) {
  return left >= right;
}
function IsMultipleOf(dividend, divisor) {
  if (IsBigInt(dividend) || IsBigInt(divisor)) {
    return BigInt(dividend) % BigInt(divisor) === 0n;
  }
  const tolerance = 1e-10;
  if (!IsNumber(dividend))
    return true;
  if (IsInteger(dividend) && 1 / divisor % 1 === 0)
    return true;
  const mod = dividend % divisor;
  return Math.min(Math.abs(mod), Math.abs(mod - divisor), Math.abs(mod + divisor)) < tolerance;
}
function IsClassInstance(value) {
  if (!IsObject(value))
    return false;
  const proto = globalThis.Object.getPrototypeOf(value);
  if (IsNull(proto))
    return false;
  return IsEqual(typeof proto.constructor, "function") && !(IsEqual(proto.constructor, globalThis.Object) || IsEqual(proto.constructor.name, "Object"));
}
function IsValueLike(value) {
  return IsBigInt(value) || IsBoolean(value) || IsNull(value) || IsNumber(value) || IsString(value) || IsUndefined(value);
}
function GraphemeCount2(value) {
  return GraphemeCount(value);
}
function IsMaxLength2(value, length) {
  return IsMaxLength(value, length);
}
function IsMinLength2(value, length) {
  return IsMinLength(value, length);
}
function Every(value, offset, callback) {
  return value.every((item, index3) => index3 < offset || callback(item, index3));
}
function EveryAll(value, offset, callback) {
  let result = true;
  value.forEach((item, index3) => {
    if (index3 >= offset && !callback(item, index3))
      result = false;
  });
  return result;
}
function Some(value, callback) {
  return value.some((value2, index3) => callback(value2, index3));
}
function SomeAll(value, callback) {
  let result = false;
  value.forEach((item, index3) => {
    if (callback(item, index3))
      result = true;
  });
  return result;
}
function Counted(value, callback) {
  return value.reduce((result, value2, index3) => callback(value2, index3) ? ++result : result, 0);
}
function ShiftLeft(array, true_, false_) {
  return IsEqual(array.length, 0) ? false_() : true_(array[0], array.slice(1));
}
function IsUnsafePropertyKey(key) {
  return IsEqual(key, "__proto__") || IsEqual(key, "constructor") || IsEqual(key, "prototype");
}
function HasPropertyKey(value, key) {
  return IsUnsafePropertyKey(key) ? Object.prototype.hasOwnProperty.call(value, key) : key in value;
}
function EntriesRegExp(value) {
  return Keys(value).map((key) => [new RegExp(`^${key}$`), value[key]]);
}
function Entries(value) {
  return Object.entries(value);
}
function Keys(value) {
  return Object.getOwnPropertyNames(value);
}
function Symbols(value) {
  return Object.getOwnPropertySymbols(value);
}
function Values(value) {
  return Object.values(value);
}
function DeepEqualObject(left, right) {
  if (!IsObject(right))
    return false;
  const keys = Keys(left);
  return IsEqual(keys.length, Keys(right).length) && keys.every((key) => IsDeepEqual(left[key], right[key]));
}
function DeepEqualArray(left, right) {
  return IsArray(right) && IsEqual(left.length, right.length) && left.every((_, index3) => IsDeepEqual(left[index3], right[index3]));
}
function IsDeepEqual(left, right) {
  return IsArray(left) ? DeepEqualArray(left, right) : IsObject(left) ? DeepEqualObject(left, right) : IsEqual(left, right);
}

// node_modules/typebox/build/guard/emit.mjs
var identifierRegExp = /^[\p{ID_Start}_$][\p{ID_Continue}_$\u200C\u200D]*$/u;
function IsIdentifier(value) {
  return identifierRegExp.test(value);
}
function And(left, right) {
  return `(${left} && ${right})`;
}
function Or(left, right) {
  return `(${left} || ${right})`;
}
function Not(expr) {
  return `!(${expr})`;
}
function IsArray2(value) {
  return `Array.isArray(${value})`;
}
function IsBigInt2(value) {
  return `typeof ${value} === "bigint"`;
}
function IsBoolean2(value) {
  return `typeof ${value} === "boolean"`;
}
function IsInteger2(value) {
  return `Number.isInteger(${value})`;
}
function IsNull2(value) {
  return `${value} === null`;
}
function IsNumber2(value) {
  return `Number.isFinite(${value})`;
}
function IsObjectNotArray2(value) {
  return And(IsObject2(value), Not(IsArray2(value)));
}
function IsObject2(value) {
  return `typeof ${value} === "object" && ${value} !== null`;
}
function IsString2(value) {
  return `typeof ${value} === "string"`;
}
function IsSymbol2(value) {
  return `typeof ${value} === "symbol"`;
}
function IsUndefined2(value) {
  return `${value} === undefined`;
}
function IsFunction2(value) {
  return `typeof ${value} === "function"`;
}
function IsConstructor2(value) {
  return `Guard.IsConstructor(${value})`;
}
function IsEqual2(left, right) {
  return `${left} === ${right}`;
}
function IsGreaterThan2(left, right) {
  return `${left} > ${right}`;
}
function IsLessThan2(left, right) {
  return `${left} < ${right}`;
}
function IsLessEqualThan2(left, right) {
  return `${left} <= ${right}`;
}
function IsGreaterEqualThan2(left, right) {
  return `${left} >= ${right}`;
}
function IsMinLength3(value, length) {
  return `Guard.IsMinLength(${value}, ${length})`;
}
function IsMaxLength3(value, length) {
  return `Guard.IsMaxLength(${value}, ${length})`;
}
function Every2(value, offset, params, expression) {
  return IsEqual(offset, "0") ? `${value}.every((${params[0]}, ${params[1]}) => (${expression}))` : `${value}.every((${params[0]}, ${params[1]}) => (${params[1]} < ${offset}) || (${expression}))`;
}
function Some2(value, params, expression) {
  return `${value}.some((${params[0]}, ${params[1]}) => ${expression})`;
}
function SomeAll2(value, params, expression) {
  return `((value) => { let result = false; value.forEach((${params[0]}, ${params[1]}) => { if (${expression}) result = true }); return result })(${value})`;
}
function Counted2(value, params, expression) {
  return `${value}.reduce((result, ${params[0]}, ${params[1]}) => (${expression}) ? ++result : result, 0)`;
}
function Entries2(value) {
  return `Object.entries(${value})`;
}
function Keys2(value) {
  return `Object.getOwnPropertyNames(${value})`;
}
function HasPropertyKey2(value, key) {
  const isProtoField = IsEqual(key, '"__proto__"') || IsEqual(key, '"constructor"');
  return isProtoField ? `Object.prototype.hasOwnProperty.call(${value}, ${key})` : `${key} in ${value}`;
}
function IsDeepEqual2(left, right) {
  return `Guard.IsDeepEqual(${left}, ${right})`;
}
function ArrayLiteral(elements) {
  return `[${elements.join(", ")}]`;
}
function ArrowFunction(parameters, body) {
  return `((${parameters.join(", ")}) => ${body})`;
}
function Call(value, arguments_) {
  return `${value}(${arguments_.join(", ")})`;
}
function New(value, arguments_) {
  return `new ${value}(${arguments_.join(", ")})`;
}
function Member(left, right) {
  return `${left}${IsIdentifier(right) ? `.${right}` : `[${Constant(right)}]`}`;
}
function Constant(value) {
  if (!IsValueLike(value))
    throw Error("Unsupported Constant");
  return IsString(value) ? JSON.stringify(value) : `${value}`;
}
function Ternary(condition, true_, false_) {
  return `(${condition} ? ${true_} : ${false_})`;
}
function Statements(statements) {
  return `{ ${statements.join("; ")}; }`;
}
function ConstDeclaration(identifier, expression) {
  return `const ${identifier} = ${expression}`;
}
function If(condition, then) {
  return `if(${condition}) { ${then} }`;
}
function Return(expression) {
  return `return ${expression}`;
}
function ReduceAnd(operands) {
  return IsEqual(operands.length, 0) ? "true" : operands.reduce((left, right) => And(left, right));
}
function ReduceOr(operands) {
  return IsEqual(operands.length, 0) ? "false" : operands.reduce((left, right) => Or(left, right));
}
function MultipleOf(dividend, divisor) {
  return `Guard.IsMultipleOf(${dividend}, ${divisor})`;
}

// node_modules/typebox/build/guard/globals.mjs
var globals_exports = {};
__export(globals_exports, {
  IsBigInt64Array: () => IsBigInt64Array,
  IsBigUint64Array: () => IsBigUint64Array,
  IsBoolean: () => IsBoolean3,
  IsDate: () => IsDate,
  IsFloat32Array: () => IsFloat32Array,
  IsFloat64Array: () => IsFloat64Array,
  IsInt16Array: () => IsInt16Array,
  IsInt32Array: () => IsInt32Array,
  IsInt8Array: () => IsInt8Array,
  IsMap: () => IsMap,
  IsNumber: () => IsNumber3,
  IsRegExp: () => IsRegExp,
  IsSet: () => IsSet,
  IsString: () => IsString3,
  IsTypeArray: () => IsTypeArray,
  IsUint16Array: () => IsUint16Array,
  IsUint32Array: () => IsUint32Array,
  IsUint8Array: () => IsUint8Array,
  IsUint8ClampedArray: () => IsUint8ClampedArray
});
function IsBoolean3(value) {
  return value instanceof Boolean;
}
function IsNumber3(value) {
  return value instanceof Number;
}
function IsString3(value) {
  return value instanceof String;
}
function IsTypeArray(value) {
  return globalThis.ArrayBuffer.isView(value);
}
function IsInt8Array(value) {
  return value instanceof globalThis.Int8Array;
}
function IsUint8Array(value) {
  return value instanceof globalThis.Uint8Array;
}
function IsUint8ClampedArray(value) {
  return value instanceof globalThis.Uint8ClampedArray;
}
function IsInt16Array(value) {
  return value instanceof globalThis.Int16Array;
}
function IsUint16Array(value) {
  return value instanceof globalThis.Uint16Array;
}
function IsInt32Array(value) {
  return value instanceof globalThis.Int32Array;
}
function IsUint32Array(value) {
  return value instanceof globalThis.Uint32Array;
}
function IsFloat32Array(value) {
  return value instanceof globalThis.Float32Array;
}
function IsFloat64Array(value) {
  return value instanceof globalThis.Float64Array;
}
function IsBigInt64Array(value) {
  return value instanceof globalThis.BigInt64Array;
}
function IsBigUint64Array(value) {
  return value instanceof globalThis.BigUint64Array;
}
function IsRegExp(value) {
  return value instanceof globalThis.RegExp;
}
function IsDate(value) {
  return value instanceof globalThis.Date;
}
function IsSet(value) {
  return value instanceof globalThis.Set;
}
function IsMap(value) {
  return value instanceof globalThis.Map;
}

// node_modules/typebox/build/guard/index.mjs
var guard_default = guard_exports;

// node_modules/typebox/build/system/settings/settings.mjs
var settings = {
  immutableTypes: false,
  maxErrors: 8,
  maxInstantiationCount: 128,
  useAcceleration: true,
  exactOptionalPropertyTypes: false,
  enumerableKind: false,
  correctiveParse: false,
  unionPrioritySort: true
};
function Reset() {
  settings.immutableTypes = false;
  settings.maxErrors = 8;
  settings.maxInstantiationCount = 128;
  settings.useAcceleration = true;
  settings.exactOptionalPropertyTypes = false;
  settings.enumerableKind = false;
  settings.correctiveParse = false;
  settings.unionPrioritySort = true;
}
function Set2(options) {
  for (const key of guard_exports.Keys(options)) {
    const value = options[key];
    if (value !== void 0) {
      Object.defineProperty(settings, key, { value });
    }
  }
}
function Get() {
  return settings;
}

// node_modules/typebox/build/schema/types/_refine.mjs
function IsRefine(value) {
  return guard_exports.HasPropertyKey(value, "~refine") && guard_exports.IsArray(value["~refine"]) && guard_exports.Every(value["~refine"], 0, (value2) => guard_exports.IsObject(value2) && guard_exports.HasPropertyKey(value2, "check") && guard_exports.HasPropertyKey(value2, "error") && guard_exports.IsFunction(value2.check) && guard_exports.IsFunction(value2.error));
}

// node_modules/typebox/build/schema/types/schema.mjs
function IsSchemaObject(value) {
  return guard_exports.IsObject(value) && !guard_exports.IsArray(value);
}
function IsSchemaBoolean(value) {
  return guard_exports.IsBoolean(value);
}
function IsSchema(value) {
  return IsSchemaObject(value) || IsSchemaBoolean(value);
}

// node_modules/typebox/build/schema/types/additionalItems.mjs
function IsAdditionalItems(schema) {
  return guard_exports.HasPropertyKey(schema, "additionalItems") && IsSchema(schema.additionalItems);
}

// node_modules/typebox/build/schema/types/additionalProperties.mjs
function IsAdditionalProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "additionalProperties") && IsSchema(schema.additionalProperties);
}

// node_modules/typebox/build/schema/types/allOf.mjs
function IsAllOf(schema) {
  return guard_exports.HasPropertyKey(schema, "allOf") && guard_exports.IsArray(schema.allOf) && schema.allOf.every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/anchor.mjs
function IsAnchor(schema) {
  return guard_exports.HasPropertyKey(schema, "$anchor") && guard_exports.IsString(schema.$anchor);
}

// node_modules/typebox/build/schema/types/anyOf.mjs
function IsAnyOf(schema) {
  return guard_exports.HasPropertyKey(schema, "anyOf") && guard_exports.IsArray(schema.anyOf) && schema.anyOf.every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/const.mjs
function IsConst(value) {
  return guard_exports.HasPropertyKey(value, "const");
}

// node_modules/typebox/build/schema/types/contains.mjs
function IsContains(schema) {
  return guard_exports.HasPropertyKey(schema, "contains") && IsSchema(schema.contains);
}

// node_modules/typebox/build/schema/types/default.mjs
function IsDefault(schema) {
  return guard_exports.HasPropertyKey(schema, "default");
}

// node_modules/typebox/build/schema/types/dependencies.mjs
function IsDependencies(schema) {
  return guard_exports.HasPropertyKey(schema, "dependencies") && guard_exports.IsObject(schema.dependencies) && Object.values(schema.dependencies).every((value) => IsSchema(value) || guard_exports.IsArray(value) && value.every((value2) => guard_exports.IsString(value2)));
}

// node_modules/typebox/build/schema/types/dependentRequired.mjs
function IsDependentRequired(schema) {
  return guard_exports.HasPropertyKey(schema, "dependentRequired") && guard_exports.IsObject(schema.dependentRequired) && Object.values(schema.dependentRequired).every((value) => guard_exports.IsArray(value) && value.every((value2) => guard_exports.IsString(value2)));
}

// node_modules/typebox/build/schema/types/dependentSchemas.mjs
function IsDependentSchemas(schema) {
  return guard_exports.HasPropertyKey(schema, "dependentSchemas") && guard_exports.IsObject(schema.dependentSchemas) && Object.values(schema.dependentSchemas).every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/dynamicAnchor.mjs
function IsDynamicAnchor(schema) {
  return guard_exports.HasPropertyKey(schema, "$dynamicAnchor") && guard_exports.IsString(schema.$dynamicAnchor);
}

// node_modules/typebox/build/schema/types/dynamicRef.mjs
function IsDynamicRef(schema) {
  return guard_exports.HasPropertyKey(schema, "$dynamicRef") && guard_exports.IsString(schema.$dynamicRef);
}

// node_modules/typebox/build/schema/types/else.mjs
function IsElse(schema) {
  return guard_exports.HasPropertyKey(schema, "else") && IsSchema(schema.else);
}

// node_modules/typebox/build/schema/types/enum.mjs
function IsEnum(schema) {
  return guard_exports.HasPropertyKey(schema, "enum") && guard_exports.IsArray(schema.enum);
}

// node_modules/typebox/build/schema/types/exclusiveMaximum.mjs
function IsExclusiveMaximum(schema) {
  return guard_exports.HasPropertyKey(schema, "exclusiveMaximum") && (guard_exports.IsNumber(schema.exclusiveMaximum) || guard_exports.IsBigInt(schema.exclusiveMaximum));
}

// node_modules/typebox/build/schema/types/exclusiveMinimum.mjs
function IsExclusiveMinimum(schema) {
  return guard_exports.HasPropertyKey(schema, "exclusiveMinimum") && (guard_exports.IsNumber(schema.exclusiveMinimum) || guard_exports.IsBigInt(schema.exclusiveMinimum));
}

// node_modules/typebox/build/schema/types/format.mjs
function IsFormat(schema) {
  return guard_exports.HasPropertyKey(schema, "format") && guard_exports.IsString(schema.format);
}

// node_modules/typebox/build/schema/types/id.mjs
function IsId(schema) {
  return guard_exports.HasPropertyKey(schema, "$id") && guard_exports.IsString(schema.$id);
}

// node_modules/typebox/build/schema/types/if.mjs
function IsIf(schema) {
  return guard_exports.HasPropertyKey(schema, "if") && IsSchema(schema.if);
}

// node_modules/typebox/build/schema/types/items.mjs
function IsItems(schema) {
  return guard_exports.HasPropertyKey(schema, "items") && (IsSchema(schema.items) || guard_exports.IsArray(schema.items) && schema.items.every((value) => {
    return IsSchema(value);
  }));
}
function IsItemsSized(schema) {
  return IsItems(schema) && guard_exports.IsArray(schema.items);
}

// node_modules/typebox/build/schema/types/maximum.mjs
function IsMaximum(schema) {
  return guard_exports.HasPropertyKey(schema, "maximum") && (guard_exports.IsNumber(schema.maximum) || guard_exports.IsBigInt(schema.maximum));
}

// node_modules/typebox/build/schema/types/maxContains.mjs
function IsMaxContains(schema) {
  return guard_exports.HasPropertyKey(schema, "maxContains") && guard_exports.IsNumber(schema.maxContains);
}

// node_modules/typebox/build/schema/types/maxItems.mjs
function IsMaxItems(schema) {
  return guard_exports.HasPropertyKey(schema, "maxItems") && guard_exports.IsNumber(schema.maxItems);
}

// node_modules/typebox/build/schema/types/maxLength.mjs
function IsMaxLength4(schema) {
  return guard_exports.HasPropertyKey(schema, "maxLength") && guard_exports.IsNumber(schema.maxLength);
}

// node_modules/typebox/build/schema/types/maxProperties.mjs
function IsMaxProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "maxProperties") && guard_exports.IsNumber(schema.maxProperties);
}

// node_modules/typebox/build/schema/types/minimum.mjs
function IsMinimum(schema) {
  return guard_exports.HasPropertyKey(schema, "minimum") && (guard_exports.IsNumber(schema.minimum) || guard_exports.IsBigInt(schema.minimum));
}

// node_modules/typebox/build/schema/types/minContains.mjs
function IsMinContains(schema) {
  return guard_exports.HasPropertyKey(schema, "minContains") && guard_exports.IsNumber(schema.minContains);
}

// node_modules/typebox/build/schema/types/minItems.mjs
function IsMinItems(schema) {
  return guard_exports.HasPropertyKey(schema, "minItems") && guard_exports.IsNumber(schema.minItems);
}

// node_modules/typebox/build/schema/types/minLength.mjs
function IsMinLength4(schema) {
  return guard_exports.HasPropertyKey(schema, "minLength") && guard_exports.IsNumber(schema.minLength);
}

// node_modules/typebox/build/schema/types/minProperties.mjs
function IsMinProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "minProperties") && guard_exports.IsNumber(schema.minProperties);
}

// node_modules/typebox/build/schema/types/multipleOf.mjs
function IsMultipleOf2(schema) {
  return guard_exports.HasPropertyKey(schema, "multipleOf") && (guard_exports.IsNumber(schema.multipleOf) || guard_exports.IsBigInt(schema.multipleOf));
}

// node_modules/typebox/build/schema/types/not.mjs
function IsNot(schema) {
  return guard_exports.HasPropertyKey(schema, "not") && IsSchema(schema.not);
}

// node_modules/typebox/build/schema/types/oneOf.mjs
function IsOneOf(schema) {
  return guard_exports.HasPropertyKey(schema, "oneOf") && guard_exports.IsArray(schema.oneOf) && schema.oneOf.every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/pattern.mjs
function IsPattern(schema) {
  return guard_exports.HasPropertyKey(schema, "pattern") && (guard_exports.IsString(schema.pattern) || schema.pattern instanceof RegExp);
}

// node_modules/typebox/build/schema/types/patternProperties.mjs
function IsPatternProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "patternProperties") && guard_exports.IsObject(schema.patternProperties) && Object.values(schema.patternProperties).every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/prefixItems.mjs
function IsPrefixItems(schema) {
  return guard_exports.HasPropertyKey(schema, "prefixItems") && guard_exports.IsArray(schema.prefixItems) && schema.prefixItems.every((schema2) => IsSchema(schema2));
}

// node_modules/typebox/build/schema/types/properties.mjs
function IsProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "properties") && guard_exports.IsObject(schema.properties) && Object.values(schema.properties).every((value) => IsSchema(value));
}

// node_modules/typebox/build/schema/types/propertyNames.mjs
function IsPropertyNames(schema) {
  return guard_exports.HasPropertyKey(schema, "propertyNames") && (guard_exports.IsObject(schema.propertyNames) || IsSchema(schema.propertyNames));
}

// node_modules/typebox/build/schema/types/recursiveAnchor.mjs
function IsRecursiveAnchor(schema) {
  return guard_exports.HasPropertyKey(schema, "$recursiveAnchor") && guard_exports.IsBoolean(schema.$recursiveAnchor);
}
function IsRecursiveAnchorTrue(schema) {
  return IsRecursiveAnchor(schema) && guard_exports.IsEqual(schema.$recursiveAnchor, true);
}

// node_modules/typebox/build/schema/types/recursiveRef.mjs
function IsRecursiveRef(schema) {
  return guard_exports.HasPropertyKey(schema, "$recursiveRef") && guard_exports.IsString(schema.$recursiveRef);
}

// node_modules/typebox/build/schema/types/ref.mjs
function IsRef(schema) {
  return guard_exports.HasPropertyKey(schema, "$ref") && guard_exports.IsString(schema.$ref);
}

// node_modules/typebox/build/schema/types/required.mjs
function IsRequired(schema) {
  return guard_exports.HasPropertyKey(schema, "required") && guard_exports.IsArray(schema.required) && schema.required.every((value) => guard_exports.IsString(value));
}

// node_modules/typebox/build/schema/types/then.mjs
function IsThen(schema) {
  return guard_exports.HasPropertyKey(schema, "then") && IsSchema(schema.then);
}

// node_modules/typebox/build/schema/types/type.mjs
function IsType(schema) {
  return guard_exports.HasPropertyKey(schema, "type") && (guard_exports.IsString(schema.type) || guard_exports.IsArray(schema.type) && schema.type.every((value) => guard_exports.IsString(value)));
}

// node_modules/typebox/build/schema/types/uniqueItems.mjs
function IsUniqueItems(schema) {
  return guard_exports.HasPropertyKey(schema, "uniqueItems") && guard_exports.IsBoolean(schema.uniqueItems);
}

// node_modules/typebox/build/schema/types/unevaluatedItems.mjs
function IsUnevaluatedItems(schema) {
  return guard_exports.HasPropertyKey(schema, "unevaluatedItems") && IsSchema(schema.unevaluatedItems);
}

// node_modules/typebox/build/schema/types/unevaluatedProperties.mjs
function IsUnevaluatedProperties(schema) {
  return guard_exports.HasPropertyKey(schema, "unevaluatedProperties") && IsSchema(schema.unevaluatedProperties);
}

// node_modules/typebox/build/schema/engine/_context.mjs
function HasUnevaluatedFromObject(value) {
  return IsUnevaluatedItems(value) || IsUnevaluatedProperties(value) || guard_exports.Some(guard_exports.Keys(value), (key) => HasUnevaluatedFromUnknown(value[key]));
}
function HasUnevaluatedFromArray(value) {
  return guard_exports.Some(value, (value2) => HasUnevaluatedFromUnknown(value2));
}
function HasUnevaluatedFromUnknown(value) {
  return guard_exports.IsArray(value) ? HasUnevaluatedFromArray(value) : guard_exports.IsObject(value) ? HasUnevaluatedFromObject(value) : false;
}
function HasUnevaluated(context, schema) {
  return HasUnevaluatedFromUnknown(schema) || guard_exports.Some(guard_exports.Keys(context), (key) => HasUnevaluatedFromUnknown(context[key]));
}
var BuildContext = class {
  constructor(hasUnevaluated) {
    this.hasUnevaluated = hasUnevaluated;
  }
  UseUnevaluated() {
    return this.hasUnevaluated;
  }
  // ----------------------------------------------------------------
  // Stack
  // ----------------------------------------------------------------
  Push() {
    return emit_exports.Call(emit_exports.Member("context", "Push"), []);
  }
  Pop() {
    return emit_exports.Call(emit_exports.Member("context", "Pop"), []);
  }
  // ----------------------------------------------------------------
  // Top
  // ----------------------------------------------------------------
  AddIndex(index3) {
    return emit_exports.Call(emit_exports.Member("context", "AddIndex"), [index3]);
  }
  AddKey(key) {
    return emit_exports.Call(emit_exports.Member("context", "AddKey"), [key]);
  }
  Merge(results) {
    return emit_exports.Call(emit_exports.Member("context", "Merge"), [results]);
  }
};
var CheckContext = class {
  constructor() {
    const indices = /* @__PURE__ */ new Set();
    const keys = /* @__PURE__ */ new Set();
    this.stack = [{ indices, keys }];
  }
  // ----------------------------------------------------------------
  // Stack
  // ----------------------------------------------------------------
  Push() {
    const indices = /* @__PURE__ */ new Set();
    const keys = /* @__PURE__ */ new Set();
    this.stack.push({ indices, keys });
    return true;
  }
  Pop() {
    this.stack.pop();
    return true;
  }
  // ----------------------------------------------------------------
  // Top
  // ----------------------------------------------------------------
  AddIndex(index3) {
    this.GetIndices().add(index3);
    return true;
  }
  AddKey(key) {
    this.GetKeys().add(key);
    return true;
  }
  GetIndices() {
    const top = this.stack[this.stack.length - 1];
    return top.indices;
  }
  GetKeys() {
    const top = this.stack[this.stack.length - 1];
    return top.keys;
  }
  Merge(results) {
    for (const context of results) {
      context.GetIndices().forEach((value) => this.GetIndices().add(value));
      context.GetKeys().forEach((value) => this.GetKeys().add(value));
    }
    return true;
  }
};
var ErrorContext = class extends CheckContext {
  constructor() {
    super();
    this.errors = [];
  }
  AtCapacity() {
    return this.errors.length >= settings_exports.Get().maxErrors;
  }
  AddError(error) {
    if (!this.AtCapacity())
      this.errors.push(error);
    return false;
  }
  GetErrors() {
    return this.errors;
  }
};

// node_modules/typebox/build/schema/engine/_externals.mjs
var state = {
  identifier: "External",
  variables: []
};
function CreateVariable(value) {
  const call = `External[${state.variables.length}]`;
  state.variables.push(value);
  return call;
}
function ResetExternal() {
  state.variables = [];
}
function GetExternal() {
  return { ...state };
}

// node_modules/typebox/build/schema/engine/_refine.mjs
function BuildRefine(_stack, _context, schema, value) {
  const refinements = CreateVariable(schema["~refine"].map((refinement) => refinement));
  return emit_exports.Every(refinements, emit_exports.Constant(0), ["refinement", "_"], emit_exports.Call(emit_exports.Member("refinement", "check"), [value]));
}
function CheckRefine(_stack, _context, schema, value) {
  return guard_exports.Every(schema["~refine"], 0, (refinement, _) => refinement.check(value));
}
function ErrorRefine(_stack, context, schemaPath, instancePath, schema, value) {
  return guard_exports.EveryAll(schema["~refine"], 0, (refinement, index3) => {
    return refinement.check(value) || context.AddError({
      keyword: "~refine",
      schemaPath,
      instancePath,
      params: { index: index3, message: refinement.error(value) }
    });
  });
}

// node_modules/typebox/build/schema/engine/_unique.mjs
var index = 0;
function Unique() {
  return `var_${index++}`;
}

// node_modules/typebox/build/schema/engine/additionalItems.mjs
function IsValid(schema) {
  return IsItems(schema) && guard_exports.IsArray(schema.items);
}
function BuildAdditionalItemsStandard(stack, context, schema, value) {
  const [item, index3] = [Unique(), Unique()];
  const isSchema = BuildSchemaPushStack(stack, context, schema.additionalItems, item);
  const isLength = emit_exports.IsLessThan(index3, emit_exports.Constant(schema.items.length));
  const addIndex = context.AddIndex(index3);
  return emit_exports.Every(value, emit_exports.Constant(0), [item, index3], emit_exports.Or(isLength, emit_exports.And(isSchema, addIndex)));
}
function BuildAdditionalItemsFast(stack, context, schema, value) {
  const [item, index3] = [Unique(), Unique()];
  const isSchema = BuildSchemaPushStack(stack, context, schema.additionalItems, item);
  const isLength = emit_exports.IsLessThan(index3, emit_exports.Constant(schema.items.length));
  return emit_exports.Every(value, emit_exports.Constant(0), [item, index3], emit_exports.Or(isLength, isSchema));
}
function BuildAdditionalItems(stack, context, schema, value) {
  if (!IsValid(schema))
    return emit_exports.Constant(true);
  return context.UseUnevaluated() ? BuildAdditionalItemsStandard(stack, context, schema, value) : BuildAdditionalItemsFast(stack, context, schema, value);
}
function CheckAdditionalItems(stack, context, schema, value) {
  if (!IsValid(schema))
    return true;
  const isAdditionalItems = guard_exports.Every(value, 0, (item, index3) => {
    return guard_exports.IsLessThan(index3, schema.items.length) || CheckSchemaPushStack(stack, context, schema.additionalItems, item) && context.AddIndex(index3);
  });
  return isAdditionalItems;
}
function ErrorAdditionalItems(stack, context, schemaPath, instancePath, schema, value) {
  if (!IsValid(schema))
    return true;
  const isAdditionalItems = guard_exports.Every(value, 0, (item, index3) => {
    const nextSchemaPath = `${schemaPath}/additionalItems`;
    const nextInstancePath = `${instancePath}/${index3}`;
    return guard_exports.IsLessThan(index3, schema.items.length) || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema.additionalItems, item) && context.AddIndex(index3);
  });
  return isAdditionalItems;
}

// node_modules/typebox/build/schema/engine/_regexp.mjs
function UnicodeRegExp(pattern) {
  return new RegExp(pattern, "u");
}

// node_modules/typebox/build/schema/engine/additionalProperties.mjs
function IsAdditionalPropertiesIgnored(context, additionalProperties) {
  return !context.UseUnevaluated() && (guard_exports.IsEqual(additionalProperties, true) || guard_exports.IsObject(additionalProperties) && guard_exports.IsEqual(guard_exports.Keys(additionalProperties).length, 0));
}
function GetPropertyKeyAsPattern(key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `^${escaped}$`;
}
function GetPropertiesPattern(schema) {
  const patterns = [];
  if (IsPatternProperties(schema))
    patterns.push(...guard_exports.Keys(schema.patternProperties));
  if (IsProperties(schema))
    patterns.push(...guard_exports.Keys(schema.properties).map(GetPropertyKeyAsPattern));
  return guard_exports.IsEqual(patterns.length, 0) ? "(?!)" : `(${patterns.join("|")})`;
}
function CanAdditionalPropertiesFast(_context, schema, _value) {
  return IsRequired(schema) && IsProperties(schema) && !IsPatternProperties(schema) && guard_exports.IsEqual(schema.additionalProperties, false) && guard_exports.IsEqual(guard_exports.Keys(schema.properties).length, schema.required.length);
}
function BuildAdditionalPropertiesFast(_context, schema, value) {
  return emit_exports.IsEqual(emit_exports.Member(emit_exports.Call(emit_exports.Member("Object", "getOwnPropertyNames"), [value]), "length"), emit_exports.Constant(schema.required.length));
}
function BuildAdditionalPropertiesStandard(stack, context, schema, value) {
  const [key, _index] = [Unique(), Unique()];
  const regexp = CreateVariable(UnicodeRegExp(GetPropertiesPattern(schema)));
  const isSchema = BuildSchemaPushStack(stack, context, schema.additionalProperties, `${value}[${key}]`);
  const isKey = emit_exports.Call(emit_exports.Member(regexp, "test"), [key]);
  const addKey = context.AddKey(key);
  const guarded = context.UseUnevaluated() ? emit_exports.Or(isKey, emit_exports.And(isSchema, addKey)) : emit_exports.Or(isKey, isSchema);
  const result = emit_exports.Every(emit_exports.Keys(value), emit_exports.Constant(0), [key, _index], guarded);
  return result;
}
function BuildAdditionalProperties(stack, context, schema, value) {
  if (IsAdditionalPropertiesIgnored(context, schema.additionalProperties))
    return emit_exports.Constant(true);
  return CanAdditionalPropertiesFast(context, schema, value) ? BuildAdditionalPropertiesFast(context, schema, value) : BuildAdditionalPropertiesStandard(stack, context, schema, value);
}
function CheckAdditionalProperties(stack, context, schema, value) {
  const regexp = UnicodeRegExp(GetPropertiesPattern(schema));
  const isAdditionalProperties = guard_exports.Every(guard_exports.Keys(value), 0, (key, _index) => {
    return regexp.test(key) || CheckSchemaPushStack(stack, context, schema.additionalProperties, value[key]) && context.AddKey(key);
  });
  return isAdditionalProperties;
}
function ErrorAdditionalProperties(stack, context, schemaPath, instancePath, schema, value) {
  const regexp = UnicodeRegExp(GetPropertiesPattern(schema));
  const additionalProperties = [];
  const isAdditionalProperties = guard_exports.EveryAll(guard_exports.Keys(value), 0, (key, _index) => {
    const nextSchemaPath = `${schemaPath}/additionalProperties`;
    const nextInstancePath = `${instancePath}/${key}`;
    const isAdditionalProperty = regexp.test(key) || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema.additionalProperties, value[key]) && context.AddKey(key);
    if (!isAdditionalProperty)
      additionalProperties.push(key);
    return isAdditionalProperty;
  });
  return isAdditionalProperties || context.AddError({
    keyword: "additionalProperties",
    schemaPath,
    instancePath,
    params: { additionalProperties }
  });
}

// node_modules/typebox/build/schema/engine/_reducer.mjs
function Reducer(stack, context, schemas, value, check) {
  const results = emit_exports.ConstDeclaration("results", "[]");
  const context_n = schemas.map((_schema, index3) => emit_exports.ConstDeclaration(`context_${index3}`, emit_exports.New("CheckContext", [])));
  const condition_n = schemas.map((schema, index3) => emit_exports.ConstDeclaration(`condition_${index3}`, emit_exports.Call(emit_exports.ArrowFunction(["context"], BuildSchema(stack, context, schema, value)), [`context_${index3}`])));
  const checks = schemas.map((_schema, index3) => emit_exports.If(`condition_${index3}`, emit_exports.Call(emit_exports.Member("results", "push"), [`context_${index3}`])));
  const returns = emit_exports.Return(emit_exports.And(check, context.Merge("results")));
  return emit_exports.Call(emit_exports.ArrowFunction([], emit_exports.Statements([results, ...context_n, ...condition_n, ...checks, returns])), []);
}

// node_modules/typebox/build/schema/engine/allOf.mjs
function BuildAllOfStandard(stack, context, schema, value) {
  return Reducer(stack, context, schema.allOf, value, emit_exports.IsEqual(emit_exports.Member("results", "length"), emit_exports.Constant(schema.allOf.length)));
}
function BuildAllOfFast(stack, context, schema, value) {
  return emit_exports.ReduceAnd(schema.allOf.map((schema2) => BuildSchema(stack, context, schema2, value)));
}
function BuildAllOf(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildAllOfStandard(stack, context, schema, value) : BuildAllOfFast(stack, context, schema, value);
}
function CheckAllOf(stack, context, schema, value) {
  const results = schema.allOf.reduce((result, schema2) => {
    const nextContext = new CheckContext();
    return CheckSchema(stack, nextContext, schema2, value) ? [...result, nextContext] : result;
  }, []);
  return guard_exports.IsEqual(results.length, schema.allOf.length) && context.Merge(results);
}
function ErrorAllOf(stack, context, schemaPath, instancePath, schema, value) {
  const failedContexts = [];
  const results = schema.allOf.reduce((result, schema2, index3) => {
    const nextSchemaPath = `${schemaPath}/allOf/${index3}`;
    const nextContext = new ErrorContext();
    const isSchema = ErrorSchema(stack, nextContext, nextSchemaPath, instancePath, schema2, value);
    if (!isSchema)
      failedContexts.push(nextContext);
    return isSchema ? [...result, nextContext] : result;
  }, []);
  const isAllOf = guard_exports.IsEqual(results.length, schema.allOf.length) && context.Merge(results);
  if (!isAllOf)
    failedContexts.forEach((failed) => failed.GetErrors().forEach((error) => context.AddError(error)));
  return isAllOf;
}

// node_modules/typebox/build/schema/engine/anyOf.mjs
function BuildAnyOfStandard(stack, context, schema, value) {
  return Reducer(stack, context, schema.anyOf, value, emit_exports.IsGreaterThan(emit_exports.Member("results", "length"), emit_exports.Constant(0)));
}
function BuildAnyOfFast(stack, context, schema, value) {
  return emit_exports.ReduceOr(schema.anyOf.map((schema2) => BuildSchema(stack, context, schema2, value)));
}
function BuildAnyOf(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildAnyOfStandard(stack, context, schema, value) : BuildAnyOfFast(stack, context, schema, value);
}
function CheckAnyOf(stack, context, schema, value) {
  const results = schema.anyOf.reduce((result, schema2) => {
    const nextContext = new CheckContext();
    return CheckSchema(stack, nextContext, schema2, value) ? [...result, nextContext] : result;
  }, []);
  return guard_exports.IsGreaterThan(results.length, 0) && context.Merge(results);
}
function ErrorAnyOf(stack, context, schemaPath, instancePath, schema, value) {
  const failedContexts = [];
  const results = schema.anyOf.reduce((result, schema2, index3) => {
    const nextContext = new ErrorContext();
    const nextSchemaPath = `${schemaPath}/anyOf/${index3}`;
    const isSchema = ErrorSchema(stack, nextContext, nextSchemaPath, instancePath, schema2, value);
    if (!isSchema)
      failedContexts.push(nextContext);
    return isSchema ? [...result, nextContext] : result;
  }, []);
  const isAnyOf = guard_exports.IsGreaterThan(results.length, 0) && context.Merge(results);
  if (!isAnyOf)
    failedContexts.forEach((failed) => failed.GetErrors().forEach((error) => context.AddError(error)));
  return isAnyOf || context.AddError({
    keyword: "anyOf",
    schemaPath,
    instancePath,
    params: {}
  });
}

// node_modules/typebox/build/schema/engine/boolean.mjs
function BuildSchemaBoolean(_stack, _context, schema, _value) {
  return schema ? emit_exports.Constant(true) : emit_exports.Constant(false);
}
function CheckSchemaBoolean(_stack, _context, schema, _value) {
  return schema;
}
function ErrorSchemaBoolean(stack, context, schemaPath, instancePath, schema, value) {
  return CheckSchemaBoolean(stack, context, schema, value) || context.AddError({
    keyword: "boolean",
    schemaPath,
    instancePath,
    params: {}
  });
}

// node_modules/typebox/build/schema/engine/const.mjs
function BuildConst(_stack, _context, schema, value) {
  return guard_exports.IsValueLike(schema.const) ? emit_exports.IsEqual(value, emit_exports.Constant(schema.const)) : emit_exports.IsDeepEqual(value, CreateVariable(schema.const));
}
function CheckConst(_stack, _context, schema, value) {
  return guard_exports.IsValueLike(schema.const) ? guard_exports.IsEqual(value, schema.const) : guard_exports.IsDeepEqual(value, schema.const);
}
function ErrorConst(stack, context, schemaPath, instancePath, schema, value) {
  return CheckConst(stack, context, schema, value) || context.AddError({
    keyword: "const",
    schemaPath,
    instancePath,
    params: { allowedValue: schema.const }
  });
}

// node_modules/typebox/build/schema/engine/contains.mjs
function IsValid2(schema) {
  return !(IsMinContains(schema) && guard_exports.IsEqual(schema.minContains, 0));
}
function BuildContainsStandard(stack, context, schema, value) {
  const [item, index3] = [Unique(), Unique()];
  const isLength = emit_exports.Not(emit_exports.IsEqual(emit_exports.Member(value, "length"), emit_exports.Constant(0)));
  const isSome = emit_exports.SomeAll(value, [item, index3], emit_exports.And(BuildSchema(stack, context, schema.contains, item), context.AddIndex(index3)));
  return emit_exports.And(isLength, isSome);
}
function BuildContainsFast(stack, context, schema, value) {
  const [item] = [Unique()];
  const isLength = emit_exports.Not(emit_exports.IsEqual(emit_exports.Member(value, "length"), emit_exports.Constant(0)));
  const isSome = emit_exports.Some(value, [item, "_"], BuildSchema(stack, context, schema.contains, item));
  return emit_exports.And(isLength, isSome);
}
function BuildContains(stack, context, schema, value) {
  if (!IsValid2(schema))
    return emit_exports.Constant(true);
  return context.UseUnevaluated() ? BuildContainsStandard(stack, context, schema, value) : BuildContainsFast(stack, context, schema, value);
}
function CheckContains(stack, context, schema, value) {
  if (!IsValid2(schema))
    return true;
  return !guard_exports.IsEqual(value.length, 0) && guard_exports.SomeAll(value, (item, index3) => {
    return CheckSchema(stack, context, schema.contains, item) && context.AddIndex(index3);
  });
}
function ErrorContains(stack, context, schemaPath, instancePath, schema, value) {
  return CheckContains(stack, context, schema, value) || context.AddError({
    keyword: "contains",
    schemaPath,
    instancePath,
    params: { minContains: 1 }
  });
}

// node_modules/typebox/build/schema/engine/dependencies.mjs
function BuildDependencies(stack, context, schema, value) {
  const isLength = emit_exports.IsEqual(emit_exports.Member(emit_exports.Keys(value), "length"), emit_exports.Constant(0));
  const isEveryDependency = emit_exports.ReduceAnd(guard_exports.Entries(schema.dependencies).map(([key, schema2]) => {
    const notKey = emit_exports.Not(emit_exports.HasPropertyKey(value, emit_exports.Constant(key)));
    const isSchema = BuildSchema(stack, context, schema2, value);
    const isEveryKey = (schema3) => emit_exports.ReduceAnd(schema3.map((key2) => emit_exports.HasPropertyKey(value, emit_exports.Constant(key2))));
    return emit_exports.Or(notKey, guard_exports.IsArray(schema2) ? isEveryKey(schema2) : isSchema);
  }));
  return emit_exports.Or(isLength, isEveryDependency);
}
function CheckDependencies(stack, context, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEvery = guard_exports.Every(guard_exports.Entries(schema.dependencies), 0, ([key, schema2]) => {
    return !guard_exports.HasPropertyKey(value, key) || (guard_exports.IsArray(schema2) ? schema2.every((key2) => guard_exports.HasPropertyKey(value, key2)) : CheckSchema(stack, context, schema2, value));
  });
  return isLength || isEvery;
}
function ErrorDependencies(stack, context, schemaPath, instancePath, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEvery = guard_exports.EveryAll(guard_exports.Entries(schema.dependencies), 0, ([key, schema2]) => {
    const nextSchemaPath = `${schemaPath}/dependencies/${key}`;
    return !guard_exports.HasPropertyKey(value, key) || (guard_exports.IsArray(schema2) ? schema2.every((dependency) => guard_exports.HasPropertyKey(value, dependency) || context.AddError({
      keyword: "dependencies",
      schemaPath,
      instancePath,
      params: { property: key, dependencies: schema2 }
    })) : ErrorSchema(stack, context, nextSchemaPath, instancePath, schema2, value));
  });
  return isLength || isEvery;
}

// node_modules/typebox/build/schema/engine/dependentRequired.mjs
function BuildDependentRequired(_stack, _context, schema, value) {
  const isLength = emit_exports.IsEqual(emit_exports.Member(emit_exports.Keys(value), "length"), emit_exports.Constant(0));
  const isEvery = emit_exports.ReduceAnd(guard_exports.Entries(schema.dependentRequired).map(([key, keys]) => {
    const notKey = emit_exports.Not(emit_exports.HasPropertyKey(value, emit_exports.Constant(key)));
    const everyKey = emit_exports.ReduceAnd(keys.map((key2) => emit_exports.HasPropertyKey(value, emit_exports.Constant(key2))));
    return emit_exports.Or(notKey, everyKey);
  }));
  return emit_exports.Or(isLength, isEvery);
}
function CheckDependentRequired(_stack, _context, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEvery = guard_exports.Every(guard_exports.Entries(schema.dependentRequired), 0, ([key, keys]) => {
    return !guard_exports.HasPropertyKey(value, key) || keys.every((key2) => guard_exports.HasPropertyKey(value, key2));
  });
  return isLength || isEvery;
}
function ErrorDependentRequired(_stack, context, schemaPath, instancePath, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEveryEntry = guard_exports.EveryAll(guard_exports.Entries(schema.dependentRequired), 0, ([key, keys]) => {
    return !guard_exports.HasPropertyKey(value, key) || guard_exports.EveryAll(keys, 0, (dependency) => guard_exports.HasPropertyKey(value, dependency) || context.AddError({
      keyword: "dependentRequired",
      schemaPath,
      instancePath,
      params: { property: key, dependencies: keys }
    }));
  });
  return isLength || isEveryEntry;
}

// node_modules/typebox/build/schema/engine/dependentSchemas.mjs
function BuildDependentSchemas(stack, context, schema, value) {
  const isLength = emit_exports.IsEqual(emit_exports.Member(emit_exports.Keys(value), "length"), emit_exports.Constant(0));
  const isEvery = emit_exports.ReduceAnd(guard_exports.Entries(schema.dependentSchemas).map(([key, schema2]) => {
    const notKey = emit_exports.Not(emit_exports.HasPropertyKey(value, emit_exports.Constant(key)));
    const isSchema = BuildSchema(stack, context, schema2, value);
    return emit_exports.Or(notKey, isSchema);
  }));
  return emit_exports.Or(isLength, isEvery);
}
function CheckDependentSchemas(stack, context, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEvery = guard_exports.Every(guard_exports.Entries(schema.dependentSchemas), 0, ([key, schema2]) => {
    return !guard_exports.HasPropertyKey(value, key) || CheckSchema(stack, context, schema2, value);
  });
  return isLength || isEvery;
}
function ErrorDependentSchemas(stack, context, schemaPath, instancePath, schema, value) {
  const isLength = guard_exports.IsEqual(guard_exports.Keys(value).length, 0);
  const isEvery = guard_exports.EveryAll(guard_exports.Entries(schema.dependentSchemas), 0, ([key, schema2]) => {
    const nextSchemaPath = `${schemaPath}/dependentSchemas/${key}`;
    return !guard_exports.HasPropertyKey(value, key) || ErrorSchema(stack, context, nextSchemaPath, instancePath, schema2, value);
  });
  return isLength || isEvery;
}

// node_modules/typebox/build/schema/engine/dynamicRef.mjs
function BuildDynamicRef(stack, context, schema, value) {
  const target = stack.DynamicRef(schema) ?? false;
  return CreateFunction(stack, context, target, value);
}
function CheckDynamicRef(stack, context, schema, value) {
  const target = stack.DynamicRef(schema) ?? false;
  return IsSchema(target) && CheckSchema(stack, context, target, value);
}
function ErrorDynamicRef(stack, context, _schemaPath, instancePath, schema, value) {
  const target = stack.DynamicRef(schema) ?? false;
  return IsSchema(target) && ErrorSchema(stack, context, "#", instancePath, target, value);
}

// node_modules/typebox/build/schema/engine/enum.mjs
function BuildEnum(_stack, _context, schema, value) {
  return emit_exports.ReduceOr(schema.enum.map((option) => {
    if (guard_exports.IsValueLike(option))
      return emit_exports.IsEqual(value, emit_exports.Constant(option));
    const variable = CreateVariable(option);
    return emit_exports.IsDeepEqual(value, variable);
  }));
}
function CheckEnum(_stack, _context, schema, value) {
  return guard_exports.Some(schema.enum, (option) => guard_exports.IsValueLike(option) ? guard_exports.IsEqual(value, option) : guard_exports.IsDeepEqual(value, option));
}
function ErrorEnum(stack, context, schemaPath, instancePath, schema, value) {
  return CheckEnum(stack, context, schema, value) || context.AddError({
    keyword: "enum",
    schemaPath,
    instancePath,
    params: { allowedValues: schema.enum }
  });
}

// node_modules/typebox/build/schema/engine/exclusiveMaximum.mjs
function BuildExclusiveMaximum(_stack, _context, schema, value) {
  return emit_exports.IsLessThan(value, emit_exports.Constant(schema.exclusiveMaximum));
}
function CheckExclusiveMaximum(_stack, _context, schema, value) {
  return guard_exports.IsLessThan(value, schema.exclusiveMaximum);
}
function ErrorExclusiveMaximum(stack, context, schemaPath, instancePath, schema, value) {
  return CheckExclusiveMaximum(stack, context, schema, value) || context.AddError({
    keyword: "exclusiveMaximum",
    schemaPath,
    instancePath,
    params: { comparison: "<", limit: schema.exclusiveMaximum }
  });
}

// node_modules/typebox/build/schema/engine/exclusiveMinimum.mjs
function BuildExclusiveMinimum(_stack, _context, schema, value) {
  return emit_exports.IsGreaterThan(value, emit_exports.Constant(schema.exclusiveMinimum));
}
function CheckExclusiveMinimum(_stack, _context, schema, value) {
  return guard_exports.IsGreaterThan(value, schema.exclusiveMinimum);
}
function ErrorExclusiveMinimum(stack, context, schemaPath, instancePath, schema, value) {
  return CheckExclusiveMinimum(stack, context, schema, value) || context.AddError({
    keyword: "exclusiveMinimum",
    schemaPath,
    instancePath,
    params: { comparison: ">", limit: schema.exclusiveMinimum }
  });
}

// node_modules/typebox/build/format/format.mjs
var format_exports = {};
__export(format_exports, {
  Clear: () => Clear,
  Entries: () => Entries3,
  Get: () => Get2,
  Has: () => Has,
  IsDate: () => IsDate2,
  IsDateTime: () => IsDateTime,
  IsDuration: () => IsDuration,
  IsEmail: () => IsEmail,
  IsHostname: () => IsHostname2,
  IsIPv4: () => IsIPv4,
  IsIPv6: () => IsIPv6,
  IsIdnEmail: () => IsIdnEmail,
  IsIdnHostname: () => IsIdnHostname2,
  IsIri: () => IsIri,
  IsIriReference: () => IsIriReference,
  IsJsonPointer: () => IsJsonPointer,
  IsJsonPointerUriFragment: () => IsJsonPointerUriFragment,
  IsRegex: () => IsRegex,
  IsRelativeJsonPointer: () => IsRelativeJsonPointer,
  IsTime: () => IsTime,
  IsUri: () => IsUri,
  IsUriReference: () => IsUriReference,
  IsUriTemplate: () => IsUriTemplate,
  IsUrl: () => IsUrl,
  IsUuid: () => IsUuid,
  Reset: () => Reset2,
  Set: () => Set3,
  Test: () => Test
});

// node_modules/typebox/build/format/date.mjs
var DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
var DATE = /^(\d\d\d\d)-(\d\d)-(\d\d)$/;
function IsLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}
function IsDate2(value) {
  const matches = DATE.exec(value);
  if (!matches)
    return false;
  const year = +matches[1];
  const month = +matches[2];
  const day = +matches[3];
  return month >= 1 && month <= 12 && day >= 1 && day <= (month === 2 && IsLeapYear(year) ? 29 : DAYS[month]);
}

// node_modules/typebox/build/format/time.mjs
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

// node_modules/typebox/build/format/date_time.mjs
function IsDateTime(value) {
  const dateTime = value.split(/T/i);
  return dateTime.length === 2 && IsDate2(dateTime[0]) && IsTime(dateTime[1]);
}

// node_modules/typebox/build/format/duration.mjs
var Duration = /^P((\d+Y(\d+M(\d+D)?)?|\d+M(\d+D)?|\d+D)(T(\d+H(\d+M(\d+S)?)?|\d+M(\d+S)?|\d+S))?|T(\d+H(\d+M(\d+S)?)?|\d+M(\d+S)?|\d+S)|\d+W)$/;
function IsDuration(value) {
  return Duration.test(value);
}

// node_modules/typebox/build/format/email.mjs
var Email = /^(?:[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*|"(?:[^"\\]|\\[\x20-\x7e])*")@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*|\[(?:IPv6:[a-f0-9:]+|(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3})\])$/i;
function IsEmail(value) {
  return Email.test(value);
}

// node_modules/typebox/build/format/idna/pattern/pattern.mjs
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
var RE_EUROPEAN_NUMBER = new RegExp([
  RE_ASCII_DIGIT,
  RE_EXT_ARABIC_INDIC_DIGIT
].map((regexp) => regexp.source).join("|"), "u");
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

// node_modules/typebox/build/format/idna/label/ascii.mjs
function IsAsciiLabel(value) {
  return RE_RULE_HYPHEN_PLACEMENT.test(value) && RE_RULE_NOT_RESERVED_ACE.test(value) && RE_ASCII_LDH.test(value);
}

// node_modules/typebox/build/format/idna/format/puny.mjs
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
  const codePoints = Array.from(input, (char) => char.codePointAt(0));
  let n = PUNYCODE_INITIAL_N;
  let delta = 0;
  let bias = PUNYCODE_INITIAL_BIAS;
  let handledCPCount = basicLength;
  while (handledCPCount < codePoints.length) {
    let m = Infinity;
    for (const cp of codePoints) {
      if (cp >= n && cp < m)
        m = cp;
    }
    delta += (m - n) * (handledCPCount + 1);
    n = m;
    for (const cp of codePoints) {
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

// node_modules/typebox/build/format/idna/format/bidi.mjs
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

// node_modules/typebox/build/format/idna/label/unicode.mjs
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
  const codePoints = chars.map((c) => c.codePointAt(0));
  const length = codePoints.length;
  if (HasInvalidHyphens(chars))
    return false;
  if (RE_COMBINING_MARK.test(chars[0]))
    return false;
  let hasJapanese = false;
  for (let i = 0; i < length; i++) {
    const codePoint = codePoints[i];
    const char = chars[i];
    if (RE_RFC5892_DISALLOWED.test(char))
      return false;
    if (!RE_PERMITTED_CATEGORY.test(char))
      return false;
    if (RE_SCRIPT_JAPANESE.test(char))
      hasJapanese = true;
    const prev = codePoints[i - 1], next = codePoints[i + 1];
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

// node_modules/typebox/build/format/idna/label/puny.mjs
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

// node_modules/typebox/build/format/idna/hostname.mjs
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

// node_modules/typebox/build/format/idna/idn-hostname.mjs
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

// node_modules/typebox/build/format/hostname.mjs
function IsHostname2(value) {
  return IsHostname(value);
}

// node_modules/typebox/build/format/idn_email.mjs
var IdnEmail = /^(?:[A-Za-z0-9!#$%&'*+\/=?^_`{|}~\u{0080}-\u{10FFFF}-]+(?:\.[A-Za-z0-9!#$%&'*+\/=?^_`{|}~\u{0080}-\u{10FFFF}-]+)*|"(?:[^"\\]|\\.)*")@[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62})(?<!-)(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62})(?<!-))*$/iu;
function IsIdnEmail(value) {
  return IdnEmail.test(value.normalize("NFC"));
}

// node_modules/typebox/build/format/idn_hostname.mjs
function IsIdnHostname2(value) {
  return IsIdnHostname(value);
}

// node_modules/typebox/build/format/ipv4.mjs
var IPv4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
function IsIPv4(value) {
  return IPv4.test(value);
}

// node_modules/typebox/build/format/ipv6.mjs
var IPv6 = /^(?:(?:(?:[0-9a-f]{1,4}:){6}|::(?:[0-9a-f]{1,4}:){5}|(?:[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){4}|(?:(?:[0-9a-f]{1,4}:)?[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){3}|(?:(?:[0-9a-f]{1,4}:){0,2}[0-9a-f]{1,4})?::(?:[0-9a-f]{1,4}:){2}|(?:(?:[0-9a-f]{1,4}:){0,3}[0-9a-f]{1,4})?::[0-9a-f]{1,4}:|(?:(?:[0-9a-f]{1,4}:){0,4}[0-9a-f]{1,4})?::)(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4})?::[0-9a-f]{1,4}|(?:(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})?::)$/i;
function IsIPv6(value) {
  return IPv6.test(value);
}

// node_modules/typebox/build/format/iri_reference.mjs
var InvalidIriChars = /[\x00-\x20\x7F\\]|%(?![0-9a-fA-F]{2})/;
var MalformedScheme = /^[a-zA-Z][a-zA-Z0-9+\-.]*\/\//;
function IsIriReference(value) {
  return !InvalidIriChars.test(value) && !MalformedScheme.test(value) && URL.canParse(value, "http://example.com");
}

// node_modules/typebox/build/format/iri.mjs
var IpvFutureMatchMaxLength = 2048;
var IpvFutureMatch = /\[[vV][0-9a-fA-F]+\.[^\]]+\]/;
var InvalidIriChars2 = /[\x00-\x20<>\^`{|}\\]/;
var InvalidPercentEncoding = /%(?![0-9a-fA-F]{2})/;
function NarrowIpvFuture(value) {
  return value.length < IpvFutureMatchMaxLength ? value.replace(IpvFutureMatch, "[::1]") : value;
}
function IsIri(value) {
  if (InvalidIriChars2.test(value))
    return false;
  if (InvalidPercentEncoding.test(value))
    return false;
  return URL.canParse(NarrowIpvFuture(value));
}

// node_modules/typebox/build/format/json_pointer_uri_fragment.mjs
var JsonPointerUriFragment = /^#(?:\/(?:[a-z0-9_\-.!$&'()*+,;:=@]|%[0-9a-f]{2}|~0|~1)*)*$/i;
function IsJsonPointerUriFragment(value) {
  return JsonPointerUriFragment.test(value);
}

// node_modules/typebox/build/format/json_pointer.mjs
var JsonPointer = /^(?:\/(?:[^~/]|~0|~1)*)*$/;
function IsJsonPointer(value) {
  return JsonPointer.test(value);
}

// node_modules/typebox/build/format/regex.mjs
function IsRegex(value) {
  try {
    new RegExp(value, "u");
    return true;
  } catch {
    return false;
  }
}

// node_modules/typebox/build/format/relative_json_pointer.mjs
var RelativeJsonPointer = /^(?:0|[1-9][0-9]*)(?:#|(?:\/(?:[^~/]|~0|~1)*)*)$/;
function IsRelativeJsonPointer(value) {
  return RelativeJsonPointer.test(value);
}

// node_modules/typebox/build/format/uri_reference.mjs
var UriReference = /^(?:[a-z][a-z0-9+\-.]*:(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?)(?:\?(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function IsUriReference(value) {
  return UriReference.test(value);
}

// node_modules/typebox/build/format/uri_template.mjs
var UriTemplate = /^(?:(?:[^\x00-\x20"<>%\\^`{|}\x7f]|%[0-9a-f]{2})|\{[+#./;?&=,!@|]?(?:[a-z0-9_]|%[0-9a-f]{2})+(?:\.(?:[a-z0-9_]|%[0-9a-f]{2})+)*(?::[1-9]\d{0,3}|\*)?(?:,(?:[a-z0-9_]|%[0-9a-f]{2})+(?:\.(?:[a-z0-9_]|%[0-9a-f]{2})+)*(?::[1-9]\d{0,3}|\*)?)*\})*$/i;
function IsUriTemplate(value) {
  return UriTemplate.test(value);
}

// node_modules/typebox/build/format/uri.mjs
var Uri = /^[a-z][a-z0-9+\-.]*:(?:\/\/(?:(?:[-a-z0-9._~!$&'()*+,;=:]|%[0-9a-f]{2})*@)?(?:\[(?:(?:(?:[\da-f]{1,4}:){6}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|::(?:[\da-f]{1,4}:){5}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:[\da-f]{1,4})?::(?:[\da-f]{1,4}:){4}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,1}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){3}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,2}[\da-f]{1,4})?::(?:[\da-f]{1,4}:){2}(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,3}[\da-f]{1,4})?::[\da-f]{1,4}:(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,4}[\da-f]{1,4})?::(?:[\da-f]{1,4}:[\da-f]{1,4}|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))|(?:(?:[\da-f]{1,4}:){0,5}[\da-f]{1,4})?::[\da-f]{1,4}|(?:(?:[\da-f]{1,4}:){0,6}[\da-f]{1,4})?::)|v[0-9a-f]+\.[-a-z0-9._~!$&'()*+,;=:]+)\]|(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|(?:[-a-z0-9._~!$&'()*+,;=]|%[0-9a-f]{2})*)(?::\d*)?(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*|\/(?:(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?|(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})+(?:\/(?:[-a-z0-9._~!$&'()*+,;=:@]|%[0-9a-f]{2})*)*)?(?:\?(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?(?:#(?:[-a-z0-9._~!$&'()*+,;=:@/?]|%[0-9a-f]{2})*)?$/i;
function IsUri(value) {
  return Uri.test(value);
}

// node_modules/typebox/build/format/url.mjs
function IsUrl(value) {
  return URL.canParse(value);
}

// node_modules/typebox/build/format/uuid.mjs
var Uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function IsUuid(value) {
  return Uuid.test(value);
}

// node_modules/typebox/build/format/_registry.mjs
var formats = /* @__PURE__ */ new Map();
function Clear() {
  formats.clear();
}
function Entries3() {
  return [...formats.entries()];
}
function Set3(format, check) {
  formats.set(format, check);
}
function Has(format) {
  return formats.has(format);
}
function Get2(format) {
  return formats.get(format);
}
function Test(format, value) {
  return formats.get(format)?.(value) ?? true;
}
function Reset2() {
  Clear();
  formats.set("date-time", IsDateTime);
  formats.set("date", IsDate2);
  formats.set("duration", IsDuration);
  formats.set("email", IsEmail);
  formats.set("hostname", IsHostname2);
  formats.set("idn-email", IsIdnEmail);
  formats.set("idn-hostname", IsIdnHostname2);
  formats.set("ipv4", IsIPv4);
  formats.set("ipv6", IsIPv6);
  formats.set("iri-reference", IsIriReference);
  formats.set("iri", IsIri);
  formats.set("json-pointer-uri-fragment", IsJsonPointerUriFragment);
  formats.set("json-pointer", IsJsonPointer);
  formats.set("regex", IsRegex);
  formats.set("relative-json-pointer", IsRelativeJsonPointer);
  formats.set("time", IsTime);
  formats.set("uri-reference", IsUriReference);
  formats.set("uri-template", IsUriTemplate);
  formats.set("uri", IsUri);
  formats.set("url", IsUrl);
  formats.set("uuid", IsUuid);
}
Reset2();

// node_modules/typebox/build/schema/engine/format.mjs
function BuildFormat(_stack, _context, schema, value) {
  return emit_exports.Call(emit_exports.Member("Format", "Test"), [emit_exports.Constant(schema.format), value]);
}
function CheckFormat(_stack, _context, schema, value) {
  return format_exports.Test(schema.format, value);
}
function ErrorFormat(stack, context, schemaPath, instancePath, schema, value) {
  return CheckFormat(stack, context, schema, value) || context.AddError({
    keyword: "format",
    schemaPath,
    instancePath,
    params: { format: schema.format }
  });
}

// node_modules/typebox/build/schema/engine/if.mjs
function BuildIf(stack, context, schema, value) {
  const thenSchema = IsThen(schema) ? schema.then : true;
  const elseSchema = IsElse(schema) ? schema.else : true;
  return emit_exports.Ternary(BuildSchema(stack, context, schema.if, value), BuildSchema(stack, context, thenSchema, value), BuildSchema(stack, context, elseSchema, value));
}
function CheckIf(stack, context, schema, value) {
  const thenSchema = IsThen(schema) ? schema.then : true;
  const elseSchema = IsElse(schema) ? schema.else : true;
  return CheckSchema(stack, context, schema.if, value) ? CheckSchema(stack, context, thenSchema, value) : CheckSchema(stack, context, elseSchema, value);
}
function ErrorIf(stack, context, schemaPath, instancePath, schema, value) {
  const thenSchema = IsThen(schema) ? schema.then : true;
  const elseSchema = IsElse(schema) ? schema.else : true;
  const trueContext = new ErrorContext();
  const isIf = ErrorSchema(stack, trueContext, `${schemaPath}/if`, instancePath, schema.if, value) ? ErrorSchema(stack, trueContext, `${schemaPath}/then`, instancePath, thenSchema, value) || context.AddError({
    keyword: "if",
    schemaPath,
    instancePath,
    params: { failingKeyword: "then" }
  }) : ErrorSchema(stack, context, `${schemaPath}/else`, instancePath, elseSchema, value) || context.AddError({
    keyword: "if",
    schemaPath,
    instancePath,
    params: { failingKeyword: "else" }
  });
  if (isIf)
    context.Merge([trueContext]);
  return isIf;
}

// node_modules/typebox/build/schema/engine/items.mjs
function BuildItemsSizedStandard(stack, context, schema, value) {
  return emit_exports.ReduceAnd(schema.items.map((schema2, index3) => {
    const isLength = emit_exports.IsLessEqualThan(emit_exports.Member(value, "length"), emit_exports.Constant(index3));
    const isSchema = BuildSchemaPushStack(stack, context, schema2, `${value}[${index3}]`);
    const addIndex = context.AddIndex(emit_exports.Constant(index3));
    return emit_exports.Or(isLength, emit_exports.And(isSchema, addIndex));
  }));
}
function BuildItemsSizedFast(stack, context, schema, value) {
  return emit_exports.ReduceAnd(schema.items.map((schema2, index3) => {
    const isLength = emit_exports.IsLessEqualThan(emit_exports.Member(value, "length"), emit_exports.Constant(index3));
    const isSchema = BuildSchemaPushStack(stack, context, schema2, `${value}[${index3}]`);
    return emit_exports.Or(isLength, isSchema);
  }));
}
function BuildItemsSized(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildItemsSizedStandard(stack, context, schema, value) : BuildItemsSizedFast(stack, context, schema, value);
}
function CheckItemsSized(stack, context, schema, value) {
  return guard_exports.Every(schema.items, 0, (schema2, index3) => {
    return guard_exports.IsLessEqualThan(value.length, index3) || CheckSchemaPushStack(stack, context, schema2, value[index3]) && context.AddIndex(index3);
  });
}
function ErrorItemsSized(stack, context, schemaPath, instancePath, schema, value) {
  return guard_exports.EveryAll(schema.items, 0, (schema2, index3) => {
    const nextSchemaPath = `${schemaPath}/items/${index3}`;
    const nextInstancePath = `${instancePath}/${index3}`;
    return guard_exports.IsLessEqualThan(value.length, index3) || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema2, value[index3]) && context.AddIndex(index3);
  });
}
function BuildItemsUnsizedStandard(stack, context, schema, value) {
  const offset = IsPrefixItems(schema) ? schema.prefixItems.length : 0;
  const isSchema = BuildSchemaPushStack(stack, context, schema.items, "element");
  const addIndex = context.AddIndex("index");
  return emit_exports.Every(value, emit_exports.Constant(offset), ["element", "index"], emit_exports.And(isSchema, addIndex));
}
function BuildItemsUnsizedFast(stack, context, schema, value) {
  const offset = IsPrefixItems(schema) ? schema.prefixItems.length : 0;
  const isSchema = BuildSchemaPushStack(stack, context, schema.items, "element");
  return emit_exports.Every(value, emit_exports.Constant(offset), ["element", "index"], isSchema);
}
function BuildItemsUnsized(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildItemsUnsizedStandard(stack, context, schema, value) : BuildItemsUnsizedFast(stack, context, schema, value);
}
function CheckItemsUnsized(stack, context, schema, value) {
  const offset = IsPrefixItems(schema) ? schema.prefixItems.length : 0;
  return guard_exports.Every(value, offset, (element, index3) => {
    return CheckSchemaPushStack(stack, context, schema.items, element) && context.AddIndex(index3);
  });
}
function ErrorItemsUnsized(stack, context, schemaPath, instancePath, schema, value) {
  const offset = IsPrefixItems(schema) ? schema.prefixItems.length : 0;
  return guard_exports.EveryAll(value, offset, (element, index3) => {
    const nextSchemaPath = `${schemaPath}/items`;
    const nextInstancePath = `${instancePath}/${index3}`;
    return ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema.items, element) && context.AddIndex(index3);
  });
}
function BuildItems(stack, context, schema, value) {
  return IsItemsSized(schema) ? BuildItemsSized(stack, context, schema, value) : BuildItemsUnsized(stack, context, schema, value);
}
function CheckItems(stack, context, schema, value) {
  return IsItemsSized(schema) ? CheckItemsSized(stack, context, schema, value) : CheckItemsUnsized(stack, context, schema, value);
}
function ErrorItems(stack, context, schemaPath, instancePath, schema, value) {
  return IsItemsSized(schema) ? ErrorItemsSized(stack, context, schemaPath, instancePath, schema, value) : ErrorItemsUnsized(stack, context, schemaPath, instancePath, schema, value);
}

// node_modules/typebox/build/schema/engine/maxContains.mjs
function IsValid3(schema) {
  return IsContains(schema);
}
function BuildMaxContains(stack, context, schema, value) {
  if (!IsValid3(schema))
    return emit_exports.Constant(true);
  const [item] = [Unique()];
  const count = emit_exports.Counted(value, [item, "_"], BuildSchema(stack, context, schema.contains, item));
  return emit_exports.IsLessEqualThan(count, emit_exports.Constant(schema.maxContains));
}
function CheckMaxContains(stack, context, schema, value) {
  if (!IsValid3(schema))
    return true;
  const count = guard_exports.Counted(value, (item) => CheckSchema(stack, context, schema.contains, item));
  return guard_exports.IsLessEqualThan(count, schema.maxContains);
}
function ErrorMaxContains(stack, context, schemaPath, instancePath, schema, value) {
  const minContains = IsMinContains(schema) ? schema.minContains : 1;
  return CheckMaxContains(stack, context, schema, value) || context.AddError({
    keyword: "contains",
    schemaPath,
    instancePath,
    params: { minContains, maxContains: schema.maxContains }
  });
}

// node_modules/typebox/build/schema/engine/maximum.mjs
function BuildMaximum(_stack, _context, schema, value) {
  return emit_exports.IsLessEqualThan(value, emit_exports.Constant(schema.maximum));
}
function CheckMaximum(_stack, _context, schema, value) {
  return guard_exports.IsLessEqualThan(value, schema.maximum);
}
function ErrorMaximum(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMaximum(stack, context, schema, value) || context.AddError({
    keyword: "maximum",
    schemaPath,
    instancePath,
    params: { comparison: "<=", limit: schema.maximum }
  });
}

// node_modules/typebox/build/schema/engine/maxItems.mjs
function BuildMaxItems(_stack, _context, schema, value) {
  return emit_exports.IsLessEqualThan(emit_exports.Member(value, "length"), emit_exports.Constant(schema.maxItems));
}
function CheckMaxItems(_stack, _context, schema, value) {
  return guard_exports.IsLessEqualThan(value.length, schema.maxItems);
}
function ErrorMaxItems(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMaxItems(stack, context, schema, value) || context.AddError({
    keyword: "maxItems",
    schemaPath,
    instancePath,
    params: { limit: schema.maxItems }
  });
}

// node_modules/typebox/build/schema/engine/maxLength.mjs
function BuildMaxLength(_stack, _context, schema, value) {
  return emit_exports.IsMaxLength(value, emit_exports.Constant(schema.maxLength));
}
function CheckMaxLength(_stack, _context, schema, value) {
  return guard_exports.IsMaxLength(value, schema.maxLength);
}
function ErrorMaxLength(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMaxLength(stack, context, schema, value) || context.AddError({
    keyword: "maxLength",
    schemaPath,
    instancePath,
    params: { limit: schema.maxLength }
  });
}

// node_modules/typebox/build/schema/engine/maxProperties.mjs
function BuildMaxProperties(_stack, _context, schema, value) {
  return emit_exports.IsLessEqualThan(emit_exports.Member(emit_exports.Keys(value), "length"), emit_exports.Constant(schema.maxProperties));
}
function CheckMaxProperties(_stack, _context, schema, value) {
  return guard_exports.IsLessEqualThan(guard_exports.Keys(value).length, schema.maxProperties);
}
function ErrorMaxProperties(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMaxProperties(stack, context, schema, value) || context.AddError({
    keyword: "maxProperties",
    schemaPath,
    instancePath,
    params: { limit: schema.maxProperties }
  });
}

// node_modules/typebox/build/schema/engine/minContains.mjs
function IsValid4(schema) {
  return IsContains(schema);
}
function BuildMinContainsStandard(stack, context, schema, value) {
  const [item, index3] = [Unique(), Unique()];
  const count = emit_exports.Counted(value, [item, index3], emit_exports.And(BuildSchema(stack, context, schema.contains, item), context.AddIndex(index3)));
  return emit_exports.IsGreaterEqualThan(count, emit_exports.Constant(schema.minContains));
}
function BuildMinContainsFast(stack, context, schema, value) {
  const [item] = [Unique()];
  const count = emit_exports.Counted(value, [item, "_"], BuildSchema(stack, context, schema.contains, item));
  return emit_exports.IsGreaterEqualThan(count, emit_exports.Constant(schema.minContains));
}
function BuildMinContains(stack, context, schema, value) {
  if (!IsValid4(schema))
    return emit_exports.Constant(true);
  return context.UseUnevaluated() ? BuildMinContainsStandard(stack, context, schema, value) : BuildMinContainsFast(stack, context, schema, value);
}
function CheckMinContains(stack, context, schema, value) {
  if (!IsValid4(schema))
    return true;
  const count = guard_exports.Counted(value, (item, index3) => CheckSchema(stack, context, schema.contains, item) && context.AddIndex(index3));
  return guard_exports.IsGreaterEqualThan(count, schema.minContains);
}
function ErrorMinContains(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMinContains(stack, context, schema, value) || context.AddError({
    keyword: "contains",
    schemaPath,
    instancePath,
    params: { minContains: schema.minContains }
  });
}

// node_modules/typebox/build/schema/engine/minimum.mjs
function BuildMinimum(_stack, _context, schema, value) {
  return emit_exports.IsGreaterEqualThan(value, emit_exports.Constant(schema.minimum));
}
function CheckMinimum(_stack, _context, schema, value) {
  return guard_exports.IsGreaterEqualThan(value, schema.minimum);
}
function ErrorMinimum(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMinimum(stack, context, schema, value) || context.AddError({
    keyword: "minimum",
    schemaPath,
    instancePath,
    params: { comparison: ">=", limit: schema.minimum }
  });
}

// node_modules/typebox/build/schema/engine/minItems.mjs
function BuildMinItems(_stack, _context, schema, value) {
  return emit_exports.IsGreaterEqualThan(emit_exports.Member(value, "length"), emit_exports.Constant(schema.minItems));
}
function CheckMinItems(_stack, _context, schema, value) {
  return guard_exports.IsGreaterEqualThan(value.length, schema.minItems);
}
function ErrorMinItems(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMinItems(stack, context, schema, value) || context.AddError({
    keyword: "minItems",
    schemaPath,
    instancePath,
    params: { limit: schema.minItems }
  });
}

// node_modules/typebox/build/schema/engine/minLength.mjs
function BuildMinLength(_stack, _context, schema, value) {
  return emit_exports.IsMinLength(value, emit_exports.Constant(schema.minLength));
}
function CheckMinLength(_stack, _context, schema, value) {
  return guard_exports.IsMinLength(value, schema.minLength);
}
function ErrorMinLength(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMinLength(stack, context, schema, value) || context.AddError({
    keyword: "minLength",
    schemaPath,
    instancePath,
    params: { limit: schema.minLength }
  });
}

// node_modules/typebox/build/schema/engine/minProperties.mjs
function BuildMinProperties(_stack, _context, schema, value) {
  return emit_exports.IsGreaterEqualThan(emit_exports.Member(emit_exports.Keys(value), "length"), emit_exports.Constant(schema.minProperties));
}
function CheckMinProperties(_stack, _context, schema, value) {
  return guard_exports.IsGreaterEqualThan(guard_exports.Keys(value).length, schema.minProperties);
}
function ErrorMinProperties(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMinProperties(stack, context, schema, value) || context.AddError({
    keyword: "minProperties",
    schemaPath,
    instancePath,
    params: { limit: schema.minProperties }
  });
}

// node_modules/typebox/build/schema/engine/multipleOf.mjs
function BuildMultipleOf(_stack, _context, schema, value) {
  return emit_exports.MultipleOf(value, emit_exports.Constant(schema.multipleOf));
}
function CheckMultipleOf(_stack, _context, schema, value) {
  return guard_exports.IsMultipleOf(value, schema.multipleOf);
}
function ErrorMultipleOf(stack, context, schemaPath, instancePath, schema, value) {
  return CheckMultipleOf(stack, context, schema, value) || context.AddError({
    keyword: "multipleOf",
    schemaPath,
    instancePath,
    params: { multipleOf: schema.multipleOf }
  });
}

// node_modules/typebox/build/schema/engine/not.mjs
function BuildNotStandard(stack, context, schema, value) {
  return Reducer(stack, context, [schema.not], value, emit_exports.Not(emit_exports.IsEqual(emit_exports.Member("results", "length"), emit_exports.Constant(1))));
}
function BuildNotFast(stack, context, schema, value) {
  return emit_exports.Not(BuildSchema(stack, context, schema.not, value));
}
function BuildNot(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildNotStandard(stack, context, schema, value) : BuildNotFast(stack, context, schema, value);
}
function CheckNot(stack, context, schema, value) {
  const nextContext = new CheckContext();
  const isSchema = !CheckSchema(stack, nextContext, schema.not, value);
  const isNot = isSchema && context.Merge([nextContext]);
  return isNot;
}
function ErrorNot(stack, context, schemaPath, instancePath, schema, value) {
  return CheckNot(stack, context, schema, value) || context.AddError({
    keyword: "not",
    schemaPath,
    instancePath,
    params: {}
  });
}

// node_modules/typebox/build/schema/engine/oneOf.mjs
function BuildOneOfStandard(stack, context, schema, value) {
  return Reducer(stack, context, schema.oneOf, value, emit_exports.IsEqual(emit_exports.Member("results", "length"), emit_exports.Constant(1)));
}
function BuildOneOfFast(stack, context, schema, value) {
  const [result] = [Unique()];
  const results = emit_exports.ArrayLiteral(schema.oneOf.map((schema2) => BuildSchema(stack, context, schema2, value)));
  const count = emit_exports.Counted(results, [result, "_"], emit_exports.IsEqual(result, emit_exports.Constant(true)));
  return emit_exports.IsEqual(count, emit_exports.Constant(1));
}
function BuildOneOf(stack, context, schema, value) {
  return context.UseUnevaluated() ? BuildOneOfStandard(stack, context, schema, value) : BuildOneOfFast(stack, context, schema, value);
}
function CheckOneOf(stack, context, schema, value) {
  const passedContexts = schema.oneOf.reduce((result, schema2) => {
    const nextContext = new CheckContext();
    return CheckSchema(stack, nextContext, schema2, value) ? [...result, nextContext] : result;
  }, []);
  return guard_exports.IsEqual(passedContexts.length, 1) && context.Merge(passedContexts);
}
function ErrorOneOf(stack, context, schemaPath, instancePath, schema, value) {
  const failedContexts = [];
  const passingSchemas = [];
  const passedContexts = schema.oneOf.reduce((result, schema2, index3) => {
    const nextContext = new ErrorContext();
    const nextSchemaPath = `${schemaPath}/oneOf/${index3}`;
    const isSchema = ErrorSchema(stack, nextContext, nextSchemaPath, instancePath, schema2, value);
    if (isSchema)
      passingSchemas.push(index3);
    if (!isSchema)
      failedContexts.push(nextContext);
    return isSchema ? [...result, nextContext] : result;
  }, []);
  const isOneOf = guard_exports.IsEqual(passedContexts.length, 1) && context.Merge(passedContexts);
  if (!isOneOf && guard_exports.IsEqual(passingSchemas.length, 0))
    failedContexts.forEach((failed) => failed.GetErrors().forEach((error) => context.AddError(error)));
  return isOneOf || context.AddError({
    keyword: "oneOf",
    schemaPath,
    instancePath,
    params: { passingSchemas }
  });
}

// node_modules/typebox/build/schema/engine/pattern.mjs
function BuildPattern(_stack, _context, schema, value) {
  const regexp = CreateVariable(guard_exports.IsString(schema.pattern) ? UnicodeRegExp(schema.pattern) : schema.pattern);
  return emit_exports.Call(emit_exports.Member(regexp, "test"), [value]);
}
function CheckPattern(_stack, _context, schema, value) {
  const regexp = guard_exports.IsString(schema.pattern) ? UnicodeRegExp(schema.pattern) : schema.pattern;
  return regexp.test(value);
}
function ErrorPattern(stack, context, schemaPath, instancePath, schema, value) {
  return CheckPattern(stack, context, schema, value) || context.AddError({
    keyword: "pattern",
    schemaPath,
    instancePath,
    params: { pattern: schema.pattern }
  });
}

// node_modules/typebox/build/schema/engine/patternProperties.mjs
function BuildPatternProperties(stack, context, schema, value) {
  return emit_exports.ReduceAnd(guard_exports.Entries(schema.patternProperties).map(([pattern, schema2]) => {
    const [key, prop] = [Unique(), Unique()];
    const regexp = CreateVariable(UnicodeRegExp(pattern));
    const notKey = emit_exports.Not(emit_exports.Call(emit_exports.Member(regexp, "test"), [key]));
    const isSchema = BuildSchemaPushStack(stack, context, schema2, prop);
    const addKey = context.AddKey(key);
    const guarded = context.UseUnevaluated() ? emit_exports.Or(notKey, emit_exports.And(isSchema, addKey)) : emit_exports.Or(notKey, isSchema);
    return emit_exports.Every(emit_exports.Entries(value), emit_exports.Constant(0), [`[${key}, ${prop}]`, "_"], guarded);
  }));
}
function CheckPatternProperties(stack, context, schema, value) {
  return guard_exports.Every(guard_exports.Entries(schema.patternProperties), 0, ([pattern, schema2]) => {
    const regexp = UnicodeRegExp(pattern);
    return guard_exports.Every(guard_exports.Entries(value), 0, ([key, prop]) => {
      return !regexp.test(key) || CheckSchemaPushStack(stack, context, schema2, prop) && context.AddKey(key);
    });
  });
}
function ErrorPatternProperties(stack, context, schemaPath, instancePath, schema, value) {
  return guard_exports.EveryAll(guard_exports.Entries(schema.patternProperties), 0, ([pattern, schema2]) => {
    const nextSchemaPath = `${schemaPath}/patternProperties/${pattern}`;
    const regexp = UnicodeRegExp(pattern);
    return guard_exports.EveryAll(guard_exports.Entries(value), 0, ([key, value2]) => {
      const nextInstancePath = `${instancePath}/${key}`;
      const notKey = !regexp.test(key);
      return notKey || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema2, value2) && context.AddKey(key);
    });
  });
}

// node_modules/typebox/build/schema/engine/prefixItems.mjs
function BuildPrefixItems(stack, context, schema, value) {
  return emit_exports.ReduceAnd(schema.prefixItems.map((schema2, index3) => {
    const isLength = emit_exports.IsLessEqualThan(emit_exports.Member(value, "length"), emit_exports.Constant(index3));
    const isSchema = BuildSchemaPushStack(stack, context, schema2, `${value}[${index3}]`);
    const addIndex = context.AddIndex(emit_exports.Constant(index3));
    const guarded = context.UseUnevaluated() ? emit_exports.And(isSchema, addIndex) : isSchema;
    return emit_exports.Or(isLength, guarded);
  }));
}
function CheckPrefixItems(stack, context, schema, value) {
  return guard_exports.IsEqual(value.length, 0) || guard_exports.Every(schema.prefixItems, 0, (schema2, index3) => {
    return guard_exports.IsLessEqualThan(value.length, index3) || CheckSchemaPushStack(stack, context, schema2, value[index3]) && context.AddIndex(index3);
  });
}
function ErrorPrefixItems(stack, context, schemaPath, instancePath, schema, value) {
  return guard_exports.IsEqual(value.length, 0) || guard_exports.EveryAll(schema.prefixItems, 0, (schema2, index3) => {
    const nextSchemaPath = `${schemaPath}/prefixItems/${index3}`;
    const nextInstancePath = `${instancePath}/${index3}`;
    return guard_exports.IsLessEqualThan(value.length, index3) || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema2, value[index3]) && context.AddIndex(index3);
  });
}

// node_modules/typebox/build/schema/engine/_exact_optional.mjs
function IsExactOptional(required, key) {
  return required.includes(key) || settings_exports.Get().exactOptionalPropertyTypes;
}
function InexactOptionalBuild(value, key) {
  return emit_exports.IsUndefined(emit_exports.Member(value, key));
}
function InexactOptionalCheck(value, key) {
  return guard_exports.IsUndefined(value[key]);
}

// node_modules/typebox/build/schema/engine/properties.mjs
function BuildProperties(stack, context, schema, value) {
  const required = IsRequired(schema) ? schema.required : [];
  const everyKey = guard_exports.Entries(schema.properties).map(([key, schema2]) => {
    const notKey = emit_exports.Not(emit_exports.HasPropertyKey(value, emit_exports.Constant(key)));
    const isSchema = BuildSchemaPushStack(stack, context, schema2, emit_exports.Member(value, key));
    const addKey = context.AddKey(emit_exports.Constant(key));
    const guarded = context.UseUnevaluated() ? emit_exports.And(isSchema, addKey) : isSchema;
    const isProperty = required.includes(key) ? guarded : emit_exports.Or(notKey, guarded);
    return IsExactOptional(required, key) ? isProperty : emit_exports.Or(InexactOptionalBuild(value, key), isProperty);
  });
  return emit_exports.ReduceAnd(everyKey);
}
function CheckProperties(stack, context, schema, value) {
  const required = IsRequired(schema) ? schema.required : [];
  const isProperties = guard_exports.Every(guard_exports.Entries(schema.properties), 0, ([key, schema2]) => {
    const isProperty = !guard_exports.HasPropertyKey(value, key) || CheckSchemaPushStack(stack, context, schema2, value[key]) && context.AddKey(key);
    return IsExactOptional(required, key) ? isProperty : InexactOptionalCheck(value, key) || isProperty;
  });
  return isProperties;
}
function ErrorProperties(stack, context, schemaPath, instancePath, schema, value) {
  const required = IsRequired(schema) ? schema.required : [];
  const isProperties = guard_exports.EveryAll(guard_exports.Entries(schema.properties), 0, ([key, schema2]) => {
    const nextSchemaPath = `${schemaPath}/properties/${key}`;
    const nextInstancePath = `${instancePath}/${key}`;
    const isProperty = () => !guard_exports.HasPropertyKey(value, key) || ErrorSchemaPushStack(stack, context, nextSchemaPath, nextInstancePath, schema2, value[key]) && context.AddKey(key);
    return IsExactOptional(required, key) ? isProperty() : InexactOptionalCheck(value, key) || isProperty();
  });
  return isProperties;
}

// node_modules/typebox/build/schema/engine/propertyNames.mjs
function BuildPropertyNames(stack, context, schema, value) {
  const [key, _index] = [Unique(), Unique()];
  return emit_exports.Every(emit_exports.Keys(value), emit_exports.Constant(0), [key, _index], BuildSchema(stack, context, schema.propertyNames, key));
}
function CheckPropertyNames(stack, context, schema, value) {
  return guard_exports.Every(guard_exports.Keys(value), 0, (key, _index) => CheckSchema(stack, context, schema.propertyNames, key));
}
function ErrorPropertyNames(stack, context, schemaPath, instancePath, schema, value) {
  const propertyNames = [];
  const isPropertyNames = guard_exports.EveryAll(guard_exports.Keys(value), 0, (key, _index) => {
    const nextInstancePath = `${instancePath}/${key}`;
    const nextSchemaPath = `${schemaPath}/propertyNames`;
    const isPropertyName = ErrorSchema(stack, context, nextSchemaPath, nextInstancePath, schema.propertyNames, key);
    if (!isPropertyName)
      propertyNames.push(key);
    return isPropertyName;
  });
  return isPropertyNames || context.AddError({
    keyword: "propertyNames",
    schemaPath,
    instancePath,
    params: { propertyNames }
  });
}

// node_modules/typebox/build/schema/engine/recursiveRef.mjs
function BuildRecursiveRef(stack, context, schema, value) {
  const target = stack.RecursiveRef(schema) ?? false;
  return CreateFunction(stack, context, target, value);
}
function CheckRecursiveRef(stack, context, schema, value) {
  const target = stack.RecursiveRef(schema) ?? false;
  return IsSchema(target) && CheckSchema(stack, context, target, value);
}
function ErrorRecursiveRef(stack, context, _schemaPath, instancePath, schema, value) {
  const target = stack.RecursiveRef(schema) ?? false;
  return IsSchema(target) && ErrorSchema(stack, context, "#", instancePath, target, value);
}

// node_modules/typebox/build/schema/engine/ref.mjs
function BuildRefStandard(stack, context, target, value) {
  const interior = emit_exports.ArrowFunction(["context", "value"], CreateFunction(stack, context, target, "value"));
  const exterior = emit_exports.ArrowFunction(["context", "value"], emit_exports.Statements([
    emit_exports.ConstDeclaration("nextContext", emit_exports.New("CheckContext", [])),
    emit_exports.ConstDeclaration("result", emit_exports.Call(interior, ["nextContext", "value"])),
    emit_exports.If("result", context.Merge("[nextContext]")),
    emit_exports.Return("result")
  ]));
  return emit_exports.Call(exterior, ["context", value]);
}
function BuildRefFast(stack, context, target, value) {
  return CreateFunction(stack, context, target, value);
}
function BuildRef(stack, context, schema, value) {
  const target = stack.Ref(schema) ?? false;
  return context.UseUnevaluated() ? BuildRefStandard(stack, context, target, value) : BuildRefFast(stack, context, target, value);
}
function CheckRef(stack, context, schema, value) {
  const target = stack.Ref(schema) ?? false;
  const nextContext = new CheckContext();
  const result = IsSchema(target) && CheckSchema(stack, nextContext, target, value);
  if (result)
    context.Merge([nextContext]);
  return result;
}
function ErrorRef(stack, context, _schemaPath, instancePath, schema, value) {
  const target = stack.Ref(schema) ?? false;
  const nextContext = new ErrorContext();
  const result = IsSchema(target) && ErrorSchema(stack, nextContext, "#", instancePath, target, value);
  if (result)
    context.Merge([nextContext]);
  if (!result)
    nextContext.GetErrors().forEach((error) => context.AddError(error));
  return result;
}

// node_modules/typebox/build/schema/engine/required.mjs
function BuildRequired(_stack, _context, schema, value) {
  return emit_exports.ReduceAnd(schema.required.map((key) => emit_exports.HasPropertyKey(value, emit_exports.Constant(key))));
}
function CheckRequired(_stack, _context, schema, value) {
  return guard_exports.Every(schema.required, 0, (key) => guard_exports.HasPropertyKey(value, key));
}
function ErrorRequired(_stack, context, schemaPath, instancePath, schema, value) {
  const requiredProperties = [];
  const isRequired = guard_exports.EveryAll(schema.required, 0, (key) => {
    const hasKey = guard_exports.HasPropertyKey(value, key);
    if (!hasKey)
      requiredProperties.push(key);
    return hasKey;
  });
  return isRequired || context.AddError({
    keyword: "required",
    schemaPath,
    instancePath,
    params: { requiredProperties }
  });
}

// node_modules/typebox/build/schema/engine/type.mjs
function BuildTypeName(_stack, _context, type, value) {
  return (
    // jsonschema
    guard_exports.IsEqual(type, "object") ? emit_exports.IsObjectNotArray(value) : guard_exports.IsEqual(type, "array") ? emit_exports.IsArray(value) : guard_exports.IsEqual(type, "boolean") ? emit_exports.IsBoolean(value) : guard_exports.IsEqual(type, "integer") ? emit_exports.IsInteger(value) : guard_exports.IsEqual(type, "number") ? emit_exports.IsNumber(value) : guard_exports.IsEqual(type, "null") ? emit_exports.IsNull(value) : guard_exports.IsEqual(type, "string") ? emit_exports.IsString(value) : (
      // xschema
      guard_exports.IsEqual(type, "bigint") ? emit_exports.IsBigInt(value) : guard_exports.IsEqual(type, "constructor") ? emit_exports.IsConstructor(value) : guard_exports.IsEqual(type, "function") ? emit_exports.IsFunction(value) : guard_exports.IsEqual(type, "symbol") ? emit_exports.IsSymbol(value) : guard_exports.IsEqual(type, "undefined") ? emit_exports.IsUndefined(value) : guard_exports.IsEqual(type, "void") ? emit_exports.IsUndefined(value) : emit_exports.Constant(true)
    )
  );
}
function CheckTypeName(_stack, _context, type, _schema, value) {
  return (
    // jsonschema
    guard_exports.IsEqual(type, "object") ? guard_exports.IsObjectNotArray(value) : guard_exports.IsEqual(type, "array") ? guard_exports.IsArray(value) : guard_exports.IsEqual(type, "boolean") ? guard_exports.IsBoolean(value) : guard_exports.IsEqual(type, "integer") ? guard_exports.IsInteger(value) : guard_exports.IsEqual(type, "number") ? guard_exports.IsNumber(value) : guard_exports.IsEqual(type, "null") ? guard_exports.IsNull(value) : guard_exports.IsEqual(type, "string") ? guard_exports.IsString(value) : (
      // xschema
      guard_exports.IsEqual(type, "bigint") ? guard_exports.IsBigInt(value) : guard_exports.IsEqual(type, "constructor") ? guard_exports.IsConstructor(value) : guard_exports.IsEqual(type, "function") ? guard_exports.IsFunction(value) : guard_exports.IsEqual(type, "symbol") ? guard_exports.IsSymbol(value) : guard_exports.IsEqual(type, "undefined") ? guard_exports.IsUndefined(value) : guard_exports.IsEqual(type, "void") ? guard_exports.IsUndefined(value) : true
    )
  );
}
function BuildTypeNames(stack, context, typenames, value) {
  return emit_exports.ReduceOr(typenames.map((type) => BuildTypeName(stack, context, type, value)));
}
function CheckTypeNames(stack, context, types, schema, value) {
  return guard_exports.Some(types, (type) => CheckTypeName(stack, context, type, schema, value));
}
function BuildType(stack, context, schema, value) {
  return guard_exports.IsArray(schema.type) ? BuildTypeNames(stack, context, schema.type, value) : BuildTypeName(stack, context, schema.type, value);
}
function CheckType(stack, context, schema, value) {
  return guard_exports.IsArray(schema.type) ? CheckTypeNames(stack, context, schema.type, schema, value) : CheckTypeName(stack, context, schema.type, schema, value);
}
function ErrorType(stack, context, schemaPath, instancePath, schema, value) {
  const isType = guard_exports.IsArray(schema.type) ? CheckTypeNames(stack, context, schema.type, schema, value) : CheckTypeName(stack, context, schema.type, schema, value);
  return isType || context.AddError({
    keyword: "type",
    schemaPath,
    instancePath,
    params: { type: schema.type }
  });
}

// node_modules/typebox/build/schema/engine/unevaluatedItems.mjs
function BuildUnevaluatedItems(stack, context, schema, value) {
  const [index3, item] = [Unique(), Unique()];
  const indices = emit_exports.Call(emit_exports.Member("context", "GetIndices"), []);
  const hasIndex = emit_exports.Call(emit_exports.Member("indices", "has"), [index3]);
  const isSchema = BuildSchema(stack, context, schema.unevaluatedItems, item);
  const addIndex = emit_exports.Call(emit_exports.Member("context", "AddIndex"), [index3]);
  const isEvery = emit_exports.Every(value, emit_exports.Constant(0), [item, index3], emit_exports.And(emit_exports.Or(hasIndex, isSchema), addIndex));
  return emit_exports.Call(emit_exports.ArrowFunction(["context"], emit_exports.Statements([
    emit_exports.ConstDeclaration("indices", indices),
    emit_exports.Return(isEvery)
  ])), ["context"]);
}
function CheckUnevaluatedItems(stack, context, schema, value) {
  const indices = context.GetIndices();
  return guard_exports.Every(value, 0, (item, index3) => {
    return (indices.has(index3) || CheckSchema(stack, context, schema.unevaluatedItems, item)) && context.AddIndex(index3);
  });
}
function ErrorUnevaluatedItems(stack, context, schemaPath, instancePath, schema, value) {
  const indices = context.GetIndices();
  const unevaluatedItems = [];
  const isUnevaluatedItems = guard_exports.EveryAll(value, 0, (item, index3) => {
    const nextContext = new ErrorContext();
    const isEvaluatedItem = (indices.has(index3) || ErrorSchema(stack, nextContext, schemaPath, instancePath, schema.unevaluatedItems, item)) && context.AddIndex(index3);
    if (!isEvaluatedItem)
      unevaluatedItems.push(index3);
    return isEvaluatedItem;
  });
  return isUnevaluatedItems || context.AddError({
    keyword: "unevaluatedItems",
    schemaPath,
    instancePath,
    params: { unevaluatedItems }
  });
}

// node_modules/typebox/build/schema/engine/unevaluatedProperties.mjs
function BuildUnevaluatedProperties(stack, context, schema, value) {
  const [key, prop] = [Unique(), Unique()];
  const keys = emit_exports.Call(emit_exports.Member("context", "GetKeys"), []);
  const hasKey = emit_exports.Call(emit_exports.Member("keys", "has"), [key]);
  const addKey = emit_exports.Call(emit_exports.Member("context", "AddKey"), [key]);
  const isSchema = BuildSchema(stack, context, schema.unevaluatedProperties, prop);
  const isEvery = emit_exports.Every(emit_exports.Entries(value), emit_exports.Constant(0), [`[${key}, ${prop}]`, "_"], emit_exports.Or(hasKey, emit_exports.And(isSchema, addKey)));
  return emit_exports.Call(emit_exports.ArrowFunction(["context"], emit_exports.Statements([
    emit_exports.ConstDeclaration("keys", keys),
    emit_exports.Return(isEvery)
  ])), ["context"]);
}
function CheckUnevaluatedProperties(stack, context, schema, value) {
  const keys = context.GetKeys();
  return guard_exports.Every(guard_exports.Entries(value), 0, ([key, prop]) => {
    return keys.has(key) || CheckSchema(stack, context, schema.unevaluatedProperties, prop) && context.AddKey(key);
  });
}
function ErrorUnevaluatedProperties(stack, context, schemaPath, instancePath, schema, value) {
  const keys = context.GetKeys();
  const unevaluatedProperties = [];
  const isUnevaluatedProperties = guard_exports.EveryAll(guard_exports.Entries(value), 0, ([key, prop]) => {
    const nextContext = new ErrorContext();
    const isEvaluatedProperty = keys.has(key) || ErrorSchema(stack, nextContext, schemaPath, instancePath, schema.unevaluatedProperties, prop) && context.AddKey(key);
    if (!isEvaluatedProperty)
      unevaluatedProperties.push(key);
    return isEvaluatedProperty;
  });
  return isUnevaluatedProperties || context.AddError({
    keyword: "unevaluatedProperties",
    schemaPath,
    instancePath,
    params: { unevaluatedProperties }
  });
}

// node_modules/typebox/build/system/hashing/hash.mjs
var hash_exports = {};
__export(hash_exports, {
  Hash: () => Hash,
  HashCode: () => HashCode
});

// node_modules/typebox/build/system/unreachable/unreachable.mjs
function Unreachable() {
  throw new Error("Unreachable");
}

// node_modules/typebox/build/system/hashing/hash.mjs
function InstanceKeys(value) {
  const propertyKeys = /* @__PURE__ */ new Set();
  let current = value;
  while (current && current !== Object.prototype) {
    for (const key of Reflect.ownKeys(current)) {
      if (key !== "constructor" && typeof key !== "symbol")
        propertyKeys.add(key);
    }
    current = Object.getPrototypeOf(current);
  }
  return [...propertyKeys];
}
function IsIEEE754(value) {
  return typeof value === "number";
}
var ByteMarker;
(function(ByteMarker2) {
  ByteMarker2[ByteMarker2["Array"] = 0] = "Array";
  ByteMarker2[ByteMarker2["BigInt"] = 1] = "BigInt";
  ByteMarker2[ByteMarker2["Boolean"] = 2] = "Boolean";
  ByteMarker2[ByteMarker2["Date"] = 3] = "Date";
  ByteMarker2[ByteMarker2["Constructor"] = 4] = "Constructor";
  ByteMarker2[ByteMarker2["Function"] = 5] = "Function";
  ByteMarker2[ByteMarker2["Null"] = 6] = "Null";
  ByteMarker2[ByteMarker2["Number"] = 7] = "Number";
  ByteMarker2[ByteMarker2["Object"] = 8] = "Object";
  ByteMarker2[ByteMarker2["RegExp"] = 9] = "RegExp";
  ByteMarker2[ByteMarker2["String"] = 10] = "String";
  ByteMarker2[ByteMarker2["Symbol"] = 11] = "Symbol";
  ByteMarker2[ByteMarker2["TypeArray"] = 12] = "TypeArray";
  ByteMarker2[ByteMarker2["Undefined"] = 13] = "Undefined";
})(ByteMarker || (ByteMarker = {}));
var Accumulator = BigInt("14695981039346656037");
var [Prime, Size] = [BigInt("1099511628211"), BigInt(
  "18446744073709551616"
  /* 2 ^ 64 */
)];
var Bytes = Array.from({ length: 256 }).map((_, i) => BigInt(i));
var F64 = new Float64Array(1);
var F64In = new DataView(F64.buffer);
var F64Out = new Uint8Array(F64.buffer);
function FNV1A64_OP(byte) {
  Accumulator = Accumulator ^ Bytes[byte];
  Accumulator = Accumulator * Prime % Size;
}
function FromArray(value) {
  FNV1A64_OP(ByteMarker.Array);
  for (const item of value) {
    FromValue(item);
  }
}
function FromBigInt(value) {
  FNV1A64_OP(ByteMarker.BigInt);
  F64In.setBigInt64(0, value);
  for (const byte of F64Out) {
    FNV1A64_OP(byte);
  }
}
function FromBoolean(value) {
  FNV1A64_OP(ByteMarker.Boolean);
  FNV1A64_OP(value ? 1 : 0);
}
function FromConstructor(value) {
  FNV1A64_OP(ByteMarker.Constructor);
  FromValue(value.toString());
}
function FromDate(value) {
  FNV1A64_OP(ByteMarker.Date);
  FromValue(value.getTime());
}
function FromFunction(value) {
  FNV1A64_OP(ByteMarker.Function);
  FromValue(value.toString());
}
function FromNull(_value) {
  FNV1A64_OP(ByteMarker.Null);
}
function FromNumber(value) {
  FNV1A64_OP(ByteMarker.Number);
  F64In.setFloat64(
    0,
    value,
    true
    /* little-endian */
  );
  for (const byte of F64Out) {
    FNV1A64_OP(byte);
  }
}
function FromObject(value) {
  FNV1A64_OP(ByteMarker.Object);
  for (const key of InstanceKeys(value).sort()) {
    FromValue(key);
    FromValue(value[key]);
  }
}
function FromRegExp(value) {
  FNV1A64_OP(ByteMarker.RegExp);
  FromString(value.toString());
}
var encoder = new TextEncoder();
function FromString(value) {
  FNV1A64_OP(ByteMarker.String);
  for (const byte of encoder.encode(value)) {
    FNV1A64_OP(byte);
  }
}
function FromSymbol(value) {
  FNV1A64_OP(ByteMarker.Symbol);
  FromValue(value.toString());
}
function FromTypeArray(value) {
  FNV1A64_OP(ByteMarker.TypeArray);
  const buffer = new Uint8Array(value.buffer);
  for (let i = 0; i < buffer.length; i++) {
    FNV1A64_OP(buffer[i]);
  }
}
function FromUndefined(_value) {
  return FNV1A64_OP(ByteMarker.Undefined);
}
function FromValue(value) {
  return globals_exports.IsTypeArray(value) ? FromTypeArray(value) : globals_exports.IsDate(value) ? FromDate(value) : globals_exports.IsRegExp(value) ? FromRegExp(value) : globals_exports.IsBoolean(value) ? FromBoolean(value.valueOf()) : globals_exports.IsString(value) ? FromString(value.valueOf()) : globals_exports.IsNumber(value) ? FromNumber(value.valueOf()) : IsIEEE754(value) ? FromNumber(value) : guard_exports.IsArray(value) ? FromArray(value) : guard_exports.IsBoolean(value) ? FromBoolean(value) : guard_exports.IsBigInt(value) ? FromBigInt(value) : guard_exports.IsConstructor(value) ? FromConstructor(value) : guard_exports.IsNull(value) ? FromNull(value) : guard_exports.IsObject(value) ? FromObject(value) : guard_exports.IsString(value) ? FromString(value) : guard_exports.IsSymbol(value) ? FromSymbol(value) : guard_exports.IsUndefined(value) ? FromUndefined(value) : guard_exports.IsFunction(value) ? FromFunction(value) : Unreachable();
}
function HashCode(value) {
  Accumulator = BigInt("14695981039346656037");
  FromValue(value);
  return Accumulator;
}
function Hash(value) {
  return HashCode(value).toString(16).padStart(16, "0");
}

// node_modules/typebox/build/schema/engine/uniqueItems.mjs
function IsValid5(schema) {
  return !guard_exports.IsEqual(schema.uniqueItems, false);
}
function BuildUniqueItems(_stack, _context, schema, value) {
  if (!IsValid5(schema))
    return emit_exports.Constant(true);
  const set = emit_exports.Member(emit_exports.New("Set", [emit_exports.Call(emit_exports.Member(value, "map"), [emit_exports.Member("Hashing", "Hash")])]), "size");
  const isLength = emit_exports.Member(value, "length");
  return emit_exports.IsEqual(set, isLength);
}
function CheckUniqueItems(_stack, _context, schema, value) {
  if (!IsValid5(schema))
    return true;
  const set = new Set(value.map(hash_exports.Hash)).size;
  const isLength = value.length;
  return guard_exports.IsEqual(set, isLength);
}
function ErrorUniqueItems(_stack, context, schemaPath, instancePath, schema, value) {
  if (!IsValid5(schema))
    return true;
  const set = /* @__PURE__ */ new Set();
  const duplicateItems = value.reduce((result, value2, index3) => {
    const hash = hash_exports.Hash(value2);
    if (set.has(hash))
      return [...result, index3];
    set.add(hash);
    return result;
  }, []);
  const isUniqueItems = guard_exports.IsEqual(duplicateItems.length, 0);
  return isUniqueItems || context.AddError({
    keyword: "uniqueItems",
    schemaPath,
    instancePath,
    params: { duplicateItems }
  });
}

// node_modules/typebox/build/schema/engine/schema.mjs
function HasTypeName(schema, typename) {
  return IsType(schema) && (guard_exports.IsArray(schema.type) && guard_exports.IsGreaterThan(schema.type.length, 0) && guard_exports.Every(schema.type, 0, (type) => guard_exports.IsEqual(type, typename)) || guard_exports.IsEqual(schema.type, typename));
}
function HasObjectType(schema) {
  return HasTypeName(schema, "object");
}
function HasObjectKeywords(schema) {
  return IsSchemaObject(schema) && (IsAdditionalProperties(schema) || IsDependencies(schema) || IsDependentRequired(schema) || IsDependentSchemas(schema) || IsProperties(schema) || IsPatternProperties(schema) || IsPropertyNames(schema) || IsMinProperties(schema) || IsMaxProperties(schema) || IsRequired(schema) || IsUnevaluatedProperties(schema));
}
function HasArrayType(schema) {
  return HasTypeName(schema, "array");
}
function HasArrayKeywords(schema) {
  return IsSchemaObject(schema) && (IsAdditionalItems(schema) || IsItems(schema) || IsContains(schema) || IsMaxContains(schema) || IsMaxItems(schema) || IsMinContains(schema) || IsMinItems(schema) || IsPrefixItems(schema) || IsUnevaluatedItems(schema) || IsUniqueItems(schema));
}
function HasStringType(schema) {
  return HasTypeName(schema, "string");
}
function HasStringKeywords(schema) {
  return IsSchemaObject(schema) && (IsMinLength4(schema) || IsMaxLength4(schema) || IsFormat(schema) || IsPattern(schema));
}
function HasNumberType(schema) {
  return HasTypeName(schema, "number") || HasTypeName(schema, "bigint");
}
function HasNumberKeywords(schema) {
  return IsSchemaObject(schema) && (IsMinimum(schema) || IsMaximum(schema) || IsExclusiveMaximum(schema) || IsExclusiveMinimum(schema) || IsMultipleOf2(schema));
}
function BuildSchemaPushStack(stack, context, schema, value) {
  return context.UseUnevaluated() ? emit_exports.And(emit_exports.And(context.Push(), BuildSchema(stack, context, schema, value)), context.Pop()) : BuildSchema(stack, context, schema, value);
}
function BuildSchema(stack, context, schema, value) {
  stack.Push(schema);
  const conditions = [];
  if (IsSchemaBoolean(schema))
    return BuildSchemaBoolean(stack, context, schema, value);
  if (IsType(schema))
    conditions.push(BuildType(stack, context, schema, value));
  if (HasObjectKeywords(schema)) {
    const constraints = [];
    if (IsRequired(schema))
      constraints.push(BuildRequired(stack, context, schema, value));
    if (IsAdditionalProperties(schema))
      constraints.push(BuildAdditionalProperties(stack, context, schema, value));
    if (IsDependencies(schema))
      constraints.push(BuildDependencies(stack, context, schema, value));
    if (IsDependentRequired(schema))
      constraints.push(BuildDependentRequired(stack, context, schema, value));
    if (IsDependentSchemas(schema))
      constraints.push(BuildDependentSchemas(stack, context, schema, value));
    if (IsPatternProperties(schema))
      constraints.push(BuildPatternProperties(stack, context, schema, value));
    if (IsProperties(schema))
      constraints.push(BuildProperties(stack, context, schema, value));
    if (IsPropertyNames(schema))
      constraints.push(BuildPropertyNames(stack, context, schema, value));
    if (IsMinProperties(schema))
      constraints.push(BuildMinProperties(stack, context, schema, value));
    if (IsMaxProperties(schema))
      constraints.push(BuildMaxProperties(stack, context, schema, value));
    const reduced = emit_exports.ReduceAnd(constraints);
    const guarded = emit_exports.Or(emit_exports.Not(emit_exports.IsObjectNotArray(value)), reduced);
    conditions.push(HasObjectType(schema) ? reduced : guarded);
  }
  if (HasArrayKeywords(schema)) {
    const constraints = [];
    if (IsAdditionalItems(schema))
      constraints.push(BuildAdditionalItems(stack, context, schema, value));
    if (IsContains(schema))
      constraints.push(BuildContains(stack, context, schema, value));
    if (IsItems(schema))
      constraints.push(BuildItems(stack, context, schema, value));
    if (IsMaxContains(schema))
      constraints.push(BuildMaxContains(stack, context, schema, value));
    if (IsMaxItems(schema))
      constraints.push(BuildMaxItems(stack, context, schema, value));
    if (IsMinContains(schema))
      constraints.push(BuildMinContains(stack, context, schema, value));
    if (IsMinItems(schema))
      constraints.push(BuildMinItems(stack, context, schema, value));
    if (IsPrefixItems(schema))
      constraints.push(BuildPrefixItems(stack, context, schema, value));
    if (IsUniqueItems(schema))
      constraints.push(BuildUniqueItems(stack, context, schema, value));
    const reduced = emit_exports.ReduceAnd(constraints);
    const guarded = emit_exports.Or(emit_exports.Not(emit_exports.IsArray(value)), reduced);
    conditions.push(HasArrayType(schema) ? reduced : guarded);
  }
  if (HasStringKeywords(schema)) {
    const constraints = [];
    if (IsMaxLength4(schema))
      constraints.push(BuildMaxLength(stack, context, schema, value));
    if (IsMinLength4(schema))
      constraints.push(BuildMinLength(stack, context, schema, value));
    if (IsFormat(schema))
      constraints.push(BuildFormat(stack, context, schema, value));
    if (IsPattern(schema))
      constraints.push(BuildPattern(stack, context, schema, value));
    const reduced = emit_exports.ReduceAnd(constraints);
    const guarded = emit_exports.Or(emit_exports.Not(emit_exports.IsString(value)), reduced);
    conditions.push(HasStringType(schema) ? reduced : guarded);
  }
  if (HasNumberKeywords(schema)) {
    const constraints = [];
    if (IsExclusiveMaximum(schema))
      constraints.push(BuildExclusiveMaximum(stack, context, schema, value));
    if (IsExclusiveMinimum(schema))
      constraints.push(BuildExclusiveMinimum(stack, context, schema, value));
    if (IsMaximum(schema))
      constraints.push(BuildMaximum(stack, context, schema, value));
    if (IsMinimum(schema))
      constraints.push(BuildMinimum(stack, context, schema, value));
    if (IsMultipleOf2(schema))
      constraints.push(BuildMultipleOf(stack, context, schema, value));
    const reduced = emit_exports.ReduceAnd(constraints);
    const guarded = emit_exports.Or(emit_exports.Not(emit_exports.Or(emit_exports.IsNumber(value), emit_exports.IsBigInt(value))), reduced);
    conditions.push(HasNumberType(schema) ? reduced : guarded);
  }
  if (IsRef(schema))
    conditions.push(BuildRef(stack, context, schema, value));
  if (IsRecursiveRef(schema))
    conditions.push(BuildRecursiveRef(stack, context, schema, value));
  if (IsDynamicRef(schema))
    conditions.push(BuildDynamicRef(stack, context, schema, value));
  if (IsConst(schema))
    conditions.push(BuildConst(stack, context, schema, value));
  if (IsEnum(schema))
    conditions.push(BuildEnum(stack, context, schema, value));
  if (IsIf(schema))
    conditions.push(BuildIf(stack, context, schema, value));
  if (IsNot(schema))
    conditions.push(BuildNot(stack, context, schema, value));
  if (IsAllOf(schema))
    conditions.push(BuildAllOf(stack, context, schema, value));
  if (IsAnyOf(schema))
    conditions.push(BuildAnyOf(stack, context, schema, value));
  if (IsOneOf(schema))
    conditions.push(BuildOneOf(stack, context, schema, value));
  if (IsUnevaluatedItems(schema))
    conditions.push(emit_exports.Or(emit_exports.Not(emit_exports.IsArray(value)), BuildUnevaluatedItems(stack, context, schema, value)));
  if (IsUnevaluatedProperties(schema))
    conditions.push(emit_exports.Or(emit_exports.Not(emit_exports.IsObject(value)), BuildUnevaluatedProperties(stack, context, schema, value)));
  if (IsRefine(schema))
    conditions.push(BuildRefine(stack, context, schema, value));
  const result = emit_exports.ReduceAnd(conditions);
  stack.Pop(schema);
  return result;
}
function CheckSchemaPushStack(stack, context, schema, value) {
  return context.Push() && CheckSchema(stack, context, schema, value) && context.Pop();
}
function CheckSchema(stack, context, schema, value) {
  stack.Push(schema);
  const result = IsSchemaBoolean(schema) ? CheckSchemaBoolean(stack, context, schema, value) : (!IsType(schema) || CheckType(stack, context, schema, value)) && (!(guard_exports.IsObject(value) && !guard_exports.IsArray(value)) || (!IsRequired(schema) || CheckRequired(stack, context, schema, value)) && (!IsAdditionalProperties(schema) || CheckAdditionalProperties(stack, context, schema, value)) && (!IsDependencies(schema) || CheckDependencies(stack, context, schema, value)) && (!IsDependentRequired(schema) || CheckDependentRequired(stack, context, schema, value)) && (!IsDependentSchemas(schema) || CheckDependentSchemas(stack, context, schema, value)) && (!IsPatternProperties(schema) || CheckPatternProperties(stack, context, schema, value)) && (!IsProperties(schema) || CheckProperties(stack, context, schema, value)) && (!IsPropertyNames(schema) || CheckPropertyNames(stack, context, schema, value)) && (!IsMinProperties(schema) || CheckMinProperties(stack, context, schema, value)) && (!IsMaxProperties(schema) || CheckMaxProperties(stack, context, schema, value))) && (!guard_exports.IsArray(value) || (!IsAdditionalItems(schema) || CheckAdditionalItems(stack, context, schema, value)) && (!IsContains(schema) || CheckContains(stack, context, schema, value)) && (!IsItems(schema) || CheckItems(stack, context, schema, value)) && (!IsMaxContains(schema) || CheckMaxContains(stack, context, schema, value)) && (!IsMaxItems(schema) || CheckMaxItems(stack, context, schema, value)) && (!IsMinContains(schema) || CheckMinContains(stack, context, schema, value)) && (!IsMinItems(schema) || CheckMinItems(stack, context, schema, value)) && (!IsPrefixItems(schema) || CheckPrefixItems(stack, context, schema, value)) && (!IsUniqueItems(schema) || CheckUniqueItems(stack, context, schema, value))) && (!guard_exports.IsString(value) || (!IsMaxLength4(schema) || CheckMaxLength(stack, context, schema, value)) && (!IsMinLength4(schema) || CheckMinLength(stack, context, schema, value)) && (!IsFormat(schema) || CheckFormat(stack, context, schema, value)) && (!IsPattern(schema) || CheckPattern(stack, context, schema, value))) && (!(guard_exports.IsNumber(value) || guard_exports.IsBigInt(value)) || (!IsExclusiveMaximum(schema) || CheckExclusiveMaximum(stack, context, schema, value)) && (!IsExclusiveMinimum(schema) || CheckExclusiveMinimum(stack, context, schema, value)) && (!IsMaximum(schema) || CheckMaximum(stack, context, schema, value)) && (!IsMinimum(schema) || CheckMinimum(stack, context, schema, value)) && (!IsMultipleOf2(schema) || CheckMultipleOf(stack, context, schema, value))) && (!IsRef(schema) || CheckRef(stack, context, schema, value)) && (!IsRecursiveRef(schema) || CheckRecursiveRef(stack, context, schema, value)) && (!IsDynamicRef(schema) || CheckDynamicRef(stack, context, schema, value)) && (!IsConst(schema) || CheckConst(stack, context, schema, value)) && (!IsEnum(schema) || CheckEnum(stack, context, schema, value)) && (!IsIf(schema) || CheckIf(stack, context, schema, value)) && (!IsNot(schema) || CheckNot(stack, context, schema, value)) && (!IsAllOf(schema) || CheckAllOf(stack, context, schema, value)) && (!IsAnyOf(schema) || CheckAnyOf(stack, context, schema, value)) && (!IsOneOf(schema) || CheckOneOf(stack, context, schema, value)) && (!IsUnevaluatedItems(schema) || (!guard_exports.IsArray(value) || CheckUnevaluatedItems(stack, context, schema, value))) && (!IsUnevaluatedProperties(schema) || (!guard_exports.IsObject(value) || CheckUnevaluatedProperties(stack, context, schema, value))) && (!IsRefine(schema) || CheckRefine(stack, context, schema, value));
  stack.Pop(schema);
  return result;
}
function ErrorSchemaPushStack(stack, context, schemaPath, instancePath, schema, value) {
  return context.Push() && ErrorSchema(stack, context, schemaPath, instancePath, schema, value) && context.Pop();
}
function ErrorSchema(stack, context, schemaPath, instancePath, schema, value) {
  if (context.AtCapacity())
    return false;
  stack.Push(schema);
  const result = IsSchemaBoolean(schema) ? ErrorSchemaBoolean(stack, context, schemaPath, instancePath, schema, value) : !!(+(!IsType(schema) || ErrorType(stack, context, schemaPath, instancePath, schema, value)) & +(!(guard_exports.IsObject(value) && !guard_exports.IsArray(value)) || !!(+(!IsRequired(schema) || ErrorRequired(stack, context, schemaPath, instancePath, schema, value)) & +(!IsAdditionalProperties(schema) || ErrorAdditionalProperties(stack, context, schemaPath, instancePath, schema, value)) & +(!IsDependencies(schema) || ErrorDependencies(stack, context, schemaPath, instancePath, schema, value)) & +(!IsDependentRequired(schema) || ErrorDependentRequired(stack, context, schemaPath, instancePath, schema, value)) & +(!IsDependentSchemas(schema) || ErrorDependentSchemas(stack, context, schemaPath, instancePath, schema, value)) & +(!IsPatternProperties(schema) || ErrorPatternProperties(stack, context, schemaPath, instancePath, schema, value)) & +(!IsProperties(schema) || ErrorProperties(stack, context, schemaPath, instancePath, schema, value)) & +(!IsPropertyNames(schema) || ErrorPropertyNames(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMinProperties(schema) || ErrorMinProperties(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMaxProperties(schema) || ErrorMaxProperties(stack, context, schemaPath, instancePath, schema, value)))) & +(!guard_exports.IsArray(value) || !!(+(!IsAdditionalItems(schema) || ErrorAdditionalItems(stack, context, schemaPath, instancePath, schema, value)) & +(!IsContains(schema) || ErrorContains(stack, context, schemaPath, instancePath, schema, value)) & +(!IsItems(schema) || ErrorItems(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMaxContains(schema) || ErrorMaxContains(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMaxItems(schema) || ErrorMaxItems(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMinContains(schema) || ErrorMinContains(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMinItems(schema) || ErrorMinItems(stack, context, schemaPath, instancePath, schema, value)) & +(!IsPrefixItems(schema) || ErrorPrefixItems(stack, context, schemaPath, instancePath, schema, value)) & +(!IsUniqueItems(schema) || ErrorUniqueItems(stack, context, schemaPath, instancePath, schema, value)))) & +(!guard_exports.IsString(value) || !!(+(!IsMaxLength4(schema) || ErrorMaxLength(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMinLength4(schema) || ErrorMinLength(stack, context, schemaPath, instancePath, schema, value)) & +(!IsFormat(schema) || ErrorFormat(stack, context, schemaPath, instancePath, schema, value)) & +(!IsPattern(schema) || ErrorPattern(stack, context, schemaPath, instancePath, schema, value)))) & +(!(guard_exports.IsNumber(value) || guard_exports.IsBigInt(value)) || !!(+(!IsExclusiveMaximum(schema) || ErrorExclusiveMaximum(stack, context, schemaPath, instancePath, schema, value)) & +(!IsExclusiveMinimum(schema) || ErrorExclusiveMinimum(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMaximum(schema) || ErrorMaximum(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMinimum(schema) || ErrorMinimum(stack, context, schemaPath, instancePath, schema, value)) & +(!IsMultipleOf2(schema) || ErrorMultipleOf(stack, context, schemaPath, instancePath, schema, value)))) & +(!IsRef(schema) || ErrorRef(stack, context, schemaPath, instancePath, schema, value)) & +(!IsRecursiveRef(schema) || ErrorRecursiveRef(stack, context, schemaPath, instancePath, schema, value)) & +(!IsDynamicRef(schema) || ErrorDynamicRef(stack, context, schemaPath, instancePath, schema, value)) & +(!IsConst(schema) || ErrorConst(stack, context, schemaPath, instancePath, schema, value)) & +(!IsEnum(schema) || ErrorEnum(stack, context, schemaPath, instancePath, schema, value)) & +(!IsIf(schema) || ErrorIf(stack, context, schemaPath, instancePath, schema, value)) & +(!IsNot(schema) || ErrorNot(stack, context, schemaPath, instancePath, schema, value)) & +(!IsAllOf(schema) || ErrorAllOf(stack, context, schemaPath, instancePath, schema, value)) & +(!IsAnyOf(schema) || ErrorAnyOf(stack, context, schemaPath, instancePath, schema, value)) & +(!IsOneOf(schema) || ErrorOneOf(stack, context, schemaPath, instancePath, schema, value)) & +(!IsUnevaluatedItems(schema) || (!guard_exports.IsArray(value) || ErrorUnevaluatedItems(stack, context, schemaPath, instancePath, schema, value))) & +(!IsUnevaluatedProperties(schema) || (!guard_exports.IsObject(value) || ErrorUnevaluatedProperties(stack, context, schemaPath, instancePath, schema, value)))) && (!IsRefine(schema) || ErrorRefine(stack, context, schemaPath, instancePath, schema, value));
  stack.Pop(schema);
  return result;
}

// node_modules/typebox/build/schema/engine/_functions.mjs
var index2 = [0];
var names2 = /* @__PURE__ */ new Map();
var funcs = /* @__PURE__ */ new Map();
function NextName() {
  return `${index2[0]++}`;
}
function CreateName(schema, href) {
  if (!names2.has(schema))
    names2.set(schema, /* @__PURE__ */ new Map());
  const hrefs = names2.get(schema);
  if (hrefs.has(href))
    return hrefs.get(href);
  const name = NextName();
  hrefs.set(href, name);
  return name;
}
function CreateCallExpression(context, _schema, name, value) {
  return context.UseUnevaluated() ? emit_exports.Call(`check_${name}`, ["context", value]) : emit_exports.Call(`check_${name}`, [value]);
}
function CreateFunctionExpression(stack, context, schema, name) {
  const expression = BuildSchema(stack, context, schema, "value");
  return context.UseUnevaluated() ? emit_exports.ConstDeclaration(`check_${name}`, emit_exports.ArrowFunction(["context", "value"], expression)) : emit_exports.ConstDeclaration(`check_${name}`, emit_exports.ArrowFunction(["value"], expression));
}
function ResetFunctions() {
  index2[0] = 0;
  names2.clear();
  funcs.clear();
}
function GetFunctions() {
  return [...funcs.values()];
}
function CreateFunction(stack, context, schema, value) {
  const name = CreateName(schema, stack.LexicalBaseURL());
  const call = CreateCallExpression(context, schema, name, value);
  if (funcs.has(name))
    return call;
  funcs.set(name, "");
  funcs.set(name, CreateFunctionExpression(stack, context, schema, name));
  return call;
}

// node_modules/typebox/build/schema/resolve/resolve.mjs
var resolve_exports = {};
__export(resolve_exports, {
  Base: () => Base,
  DefaultBase: () => DefaultBase,
  DynamicRef: () => DynamicRef,
  Ref: () => Ref,
  ResolveDynamicRef: () => ResolveDynamicRef,
  ResolveRecursiveRef: () => ResolveRecursiveRef,
  ResolveRef: () => ResolveRef,
  Resource: () => Resource
});

// node_modules/typebox/build/schema/pointer/pointer.mjs
var pointer_exports = {};
__export(pointer_exports, {
  Delete: () => Delete,
  Get: () => Get3,
  Has: () => Has2,
  Indices: () => Indices,
  Set: () => Set4
});
function AssertNotRoot(indices) {
  if (indices.length === 0)
    throw Error("Cannot set root");
}
function AssertCanSet(value) {
  if (!guard_exports.IsObject(value))
    throw Error("Cannot set value");
}
function AssertIndex(index3) {
  if (guard_exports.IsUnsafePropertyKey(index3))
    throw Error("Pointer contains unsafe property key");
}
function AssertIndices(indices) {
  for (const index3 of indices)
    AssertIndex(index3);
}
function IsNumericIndex(index3) {
  return /^(0|[1-9]\d*)$/.test(index3);
}
function TakeIndexRight(indices) {
  return [
    indices.slice(0, indices.length - 1),
    indices.slice(indices.length - 1)[0]
  ];
}
function HasIndex(index3, value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, index3);
}
function GetIndex(index3, value) {
  return guard_exports.IsObject(value) && !guard_exports.IsUnsafePropertyKey(index3) ? value[index3] : void 0;
}
function GetIndices(indices, value) {
  return indices.reduce((value2, index3) => GetIndex(index3, value2), value);
}
function Indices(pointer) {
  if (guard_exports.IsEqual(pointer.length, 0))
    return [];
  const indices = pointer.split("/").map((index3) => index3.replace(/~1/g, "/").replace(/~0/g, "~"));
  return indices.length > 0 && indices[0] === "" ? indices.slice(1) : indices;
}
function Has2(value, pointer) {
  let current = value;
  return Indices(pointer).every((index3) => {
    if (!HasIndex(index3, current))
      return false;
    current = current[index3];
    return true;
  });
}
function Get3(value, pointer) {
  const indices = Indices(pointer);
  return GetIndices(indices, value);
}
function Set4(value, pointer, next) {
  const indices = Indices(pointer);
  AssertNotRoot(indices);
  AssertIndices(indices);
  const [head, index3] = TakeIndexRight(indices);
  const parent = GetIndices(head, value);
  AssertCanSet(parent);
  parent[index3] = next;
  return value;
}
function Delete(value, pointer) {
  const indices = Indices(pointer);
  AssertNotRoot(indices);
  AssertIndices(indices);
  const [head, index3] = TakeIndexRight(indices);
  const parent = GetIndices(head, value);
  AssertCanSet(parent);
  if (guard_exports.IsArray(parent) && IsNumericIndex(index3)) {
    parent.splice(+index3, 1);
  } else {
    delete parent[index3];
  }
  return value;
}

// node_modules/typebox/build/schema/resolve/resolve.mjs
var DefaultBase = "https://json-schema.org";
function FindDynamicAnchor(schema, name) {
  if (guard_exports.IsObject(schema) && IsDynamicAnchor(schema) && guard_exports.IsEqual(schema.$dynamicAnchor, name)) {
    return schema;
  }
  if (guard_exports.IsObject(schema)) {
    for (const key of guard_exports.Keys(schema)) {
      const result = FindDynamicAnchor(schema[key], name);
      if (result)
        return result;
    }
  }
  return void 0;
}
function FindBase(schema, base, target) {
  if (guard_exports.IsEqual(schema, target))
    return base.href;
  const nextBase = IsSchemaObject(schema) && IsId(schema) ? new URL(schema.$id, base.href) : base;
  if (guard_exports.IsArray(schema)) {
    for (const item of schema) {
      const result = FindBase(item, nextBase, target);
      if (!guard_exports.IsUndefined(result))
        return result;
    }
  } else if (guard_exports.IsObject(schema)) {
    for (const key of guard_exports.Keys(schema)) {
      const result = FindBase(schema[key], nextBase, target);
      if (!guard_exports.IsUndefined(result))
        return result;
    }
  }
  return void 0;
}
function MatchId(schema, base, ref) {
  if (guard_exports.IsEqual(schema.$id, ref.hash))
    return schema;
  const absoluteRef = new URL(ref.href, base.href);
  if (guard_exports.IsEqual(base.pathname, absoluteRef.pathname))
    return ref.hash.startsWith("#") ? MatchHash(schema, ref) : schema;
  return void 0;
}
function MatchAnchor(schema, base, ref) {
  const absoluteAnchor = new URL(`#${schema.$anchor}`, base.href);
  const absoluteRef = new URL(ref.href, base.href);
  return guard_exports.IsEqual(absoluteAnchor.href, absoluteRef.href) ? schema : void 0;
}
function MatchDynamicAnchor(schema, base, ref) {
  const absoluteAnchor = new URL(`#${schema.$dynamicAnchor}`, base.href);
  const absoluteRef = new URL(ref.href, base.href);
  const isMatch = guard_exports.IsEqual(absoluteAnchor.href, absoluteRef.href);
  return isMatch ? schema : void 0;
}
function MatchHash(schema, ref) {
  if (ref.href.endsWith("#"))
    return schema;
  if (!ref.hash.startsWith("#"))
    return void 0;
  const fragment = decodeURIComponent(ref.hash.slice(1));
  if (!fragment.startsWith("/"))
    return void 0;
  const result = pointer_exports.Get(schema, fragment);
  return result;
}
function Match2(schema, base, ref) {
  if (IsId(schema)) {
    const result = MatchId(schema, base, ref);
    if (!guard_exports.IsUndefined(result))
      return result;
  }
  if (IsAnchor(schema)) {
    const result = MatchAnchor(schema, base, ref);
    if (!guard_exports.IsUndefined(result))
      return result;
  }
  if (IsDynamicAnchor(schema)) {
    const result = MatchDynamicAnchor(schema, base, ref);
    if (!guard_exports.IsUndefined(result))
      return result;
  }
  return MatchHash(schema, ref);
}
function FromArray2(schema, base, ref) {
  return schema.reduce((result, item) => {
    const match = FromValue2(item, base, ref);
    return !guard_exports.IsUndefined(match) ? match : result;
  }, void 0);
}
function SkipProperty(key) {
  return guard_exports.IsEqual(key, "const") || guard_exports.IsEqual(key, "enum");
}
function FromObject2(schema, base, ref) {
  return guard_exports.Keys(schema).reduce((result, key) => {
    if (SkipProperty(key))
      return result;
    const match = FromValue2(schema[key], base, ref);
    return !guard_exports.IsUndefined(match) ? match : result;
  }, void 0);
}
function FromValue2(schema, base, ref) {
  const nextBase = IsSchemaObject(schema) && IsId(schema) ? new URL(schema.$id, base.href) : base;
  if (IsSchemaObject(schema)) {
    const result = Match2(schema, nextBase, ref);
    if (!guard_exports.IsUndefined(result))
      return result;
  }
  if (guard_exports.IsArray(schema))
    return FromArray2(schema, nextBase, ref);
  if (guard_exports.IsObject(schema))
    return FromObject2(schema, nextBase, ref);
  return void 0;
}
function Base(schema, base, target) {
  return FindBase(schema, new URL(base || ".", DefaultBase), target);
}
function Resource(context, schema, base, ref) {
  const result = Ref(context, schema, base, ref, false);
  return IsSchemaObject(result) && IsId(result) ? result : void 0;
}
function CanonicalHref(url) {
  return url.href.split("#")[0];
}
function RefContext(context, ref) {
  return guard_exports.HasPropertyKey(context, ref) ? context[ref] : void 0;
}
function RefLocal(schema, base, ref) {
  return FromValue2(schema, base, ref);
}
function RefRemote(context, base, ref) {
  const canonicalHref = CanonicalHref(ref);
  if (guard_exports.IsEqual(canonicalHref, CanonicalHref(base)))
    return void 0;
  if (!guard_exports.HasPropertyKey(context, canonicalHref))
    return void 0;
  const remoteSchema = context[canonicalHref];
  const remoteBase = IsSchemaObject(remoteSchema) && IsId(remoteSchema) ? new URL(remoteSchema.$id, canonicalHref) : new URL(canonicalHref);
  const result = guard_exports.IsEqual(ref.hash, "") ? remoteSchema : FromValue2(remoteSchema, remoteBase, ref);
  return result;
}
function LegacyRetrievedResource(root, lexicalSchema, referenceBase, ref, schema) {
  if (!ref.$ref.startsWith("#"))
    return void 0;
  if (guard_exports.HasPropertyKey(root, "$schema"))
    return void 0;
  const targetBase = Base(lexicalSchema, referenceBase, schema);
  if (guard_exports.IsUndefined(targetBase) || guard_exports.IsEqual(targetBase, referenceBase))
    return void 0;
  return { target: schema, base: targetBase, root: lexicalSchema };
}
function RemoteRetrievedResource(context, canonical2, schema) {
  const remoteRoot = context[canonical2];
  if (!IsSchemaObject(remoteRoot))
    return void 0;
  return { target: schema, base: canonical2, root: remoteRoot };
}
function FindRetrievedResource(stackframe, ref, schema, canonical2, isRemote) {
  const remote = isRemote ? RemoteRetrievedResource(stackframe.context, canonical2, schema) : void 0;
  if (!guard_exports.IsUndefined(remote))
    return remote;
  return LegacyRetrievedResource(stackframe.root, stackframe.lexicalSchema, stackframe.referenceBase, ref, schema);
}
function FindResolvedResource(context, root, referenceBase, canonical2, schema, ids) {
  if (IsId(schema))
    return void 0;
  const resource = Resource(context, root, referenceBase, canonical2);
  if (!resource || ids.includes(resource))
    return void 0;
  return { target: schema, resource };
}
function Ref(remotes, schema, base, ref, applySchemaId = true) {
  const initialBase = new URL(base || ".", DefaultBase);
  const resolvedBase = applySchemaId && IsId(schema) ? new URL(schema.$id, initialBase) : initialBase;
  const initialRef = new URL(ref, resolvedBase.href);
  return RefContext(remotes, ref) ?? RefLocal(schema, resolvedBase, initialRef) ?? RefRemote(remotes, resolvedBase, initialRef);
}
function DynamicRef(context, root, base, schema, dynamicRef, dynamicAnchors) {
  const initialBase = new URL(base || ".", DefaultBase);
  const fragmentRoot = dynamicRef.$dynamicRef.startsWith("#") ? schema : root;
  const fragmentTarget = Ref(context, fragmentRoot, base, dynamicRef.$dynamicRef, false);
  if (guard_exports.IsUndefined(fragmentTarget)) {
    const fragment2 = new URL(dynamicRef.$dynamicRef, initialBase).hash;
    if (!fragment2.startsWith("#/") && fragment2.startsWith("#")) {
      const name = decodeURIComponent(fragment2.slice(1));
      const anchorTarget2 = dynamicAnchors.find((anchor) => guard_exports.IsEqual(anchor.$dynamicAnchor, name)) ?? FindDynamicAnchor(root, name);
      return anchorTarget2;
    }
    return void 0;
  }
  if (!IsSchemaObject(fragmentTarget) || !IsDynamicAnchor(fragmentTarget))
    return fragmentTarget;
  const fragment = new URL(dynamicRef.$dynamicRef, initialBase).hash;
  if (fragment.startsWith("#/"))
    return fragmentTarget;
  const anchorTarget = dynamicAnchors.find((anchor) => guard_exports.IsEqual(anchor.$dynamicAnchor, fragmentTarget.$dynamicAnchor));
  return anchorTarget ?? fragmentTarget;
}
function ResolveRef(stackframe, ref) {
  const source = stackframe.inRetrievedFrame ? stackframe.lexicalSchema : stackframe.root;
  const refRoot = ref.$ref.startsWith("#") ? stackframe.lexicalSchema : source;
  const schema = Ref(stackframe.context, refRoot, stackframe.referenceBase, ref.$ref, false);
  if (!schema || !IsSchemaObject(schema))
    return { schema };
  const canonical2 = new URL(ref.$ref, stackframe.referenceBase).href.split("#")[0];
  const isRemote = !guard_exports.IsEqual(canonical2, stackframe.resourceBase);
  const retrievedResource = FindRetrievedResource(stackframe, ref, schema, canonical2, isRemote);
  const resolvedResource = isRemote ? FindResolvedResource(stackframe.context, stackframe.root, stackframe.referenceBase, canonical2, schema, stackframe.ids) : void 0;
  return { schema, retrievedResource, resolvedResource };
}
function ResolveRecursiveRef(stackframe, recursiveRef) {
  const refRoot = IsRecursiveAnchorTrue(stackframe.lexicalSchema) ? stackframe.recursiveAnchors[0] : stackframe.lexicalSchema;
  return Ref(stackframe.context, refRoot, stackframe.lexicalBase, recursiveRef.$recursiveRef, false);
}
function ResolveDynamicRef(stackframe, dynamicRef) {
  return DynamicRef(stackframe.context, stackframe.root, stackframe.lexicalBase, stackframe.lexicalSchema, dynamicRef, stackframe.dynamicAnchors);
}

// node_modules/typebox/build/schema/engine/_stack.mjs
var __classPrivateFieldGet = function(receiver, state2, kind, f) {
  if (kind === "a" && !f) throw new TypeError("Private accessor was defined without a getter");
  if (typeof state2 === "function" ? receiver !== state2 || !f : !state2.has(receiver)) throw new TypeError("Cannot read private member from an object whose class did not declare it");
  return kind === "m" ? f : kind === "a" ? f.call(receiver) : f ? f.value : state2.get(receiver);
};
var _Stack_instances;
var _Stack_StackFrame;
var _Stack_ApplyRefResult;
var _Stack_BuildBase;
var _Stack_ResourceBaseURL;
var _Stack_ReferenceBaseURL;
var _Stack_LexicalSchema;
var _Stack_RegisterResourceAnchorArray;
var _Stack_UnregisterResourceAnchorArray;
var _Stack_RegisterResourceAnchors;
var _Stack_UnregisterResourceAnchors;
var _Stack_RegisterResource;
var _Stack_UnregisterResource;
var _Stack_EnterResolvedResource;
var _Stack_ExitResolvedResource;
var Stack = class {
  constructor(context, schema) {
    _Stack_instances.add(this);
    this.context = context;
    this.schema = schema;
    this.ids = [];
    this.resourceIds = [];
    this.anchors = [];
    this.recursiveAnchors = [];
    this.dynamicAnchors = [];
    this.retrievedResources = /* @__PURE__ */ new Map();
    this.retrievedFrames = [];
    this.resolvedResources = /* @__PURE__ */ new Map();
    this.pendingResource = true;
  }
  // ----------------------------------------------------------------
  // LexicalBaseURL
  // ----------------------------------------------------------------
  LexicalBaseURL() {
    return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_BuildBase).call(this, this.ids);
  }
  // ----------------------------------------------------------------
  // Push
  // ----------------------------------------------------------------
  Push(schema) {
    if (!IsSchemaObject(schema))
      return;
    if (IsId(schema))
      __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResource).call(this, schema);
    if (IsAnchor(schema))
      this.anchors.push(schema);
    if (IsRecursiveAnchorTrue(schema))
      this.recursiveAnchors.push(schema);
    if (IsDynamicAnchor(schema))
      this.dynamicAnchors.push(schema);
    const retrievedResource = this.retrievedResources.get(schema);
    if (retrievedResource) {
      this.retrievedFrames.push({
        schema: retrievedResource.root,
        base: retrievedResource.base,
        idDepth: this.ids.length,
        resourceDepth: this.resourceIds.length
      });
    }
  }
  // ----------------------------------------------------------------
  // Pop
  // ----------------------------------------------------------------
  Pop(schema) {
    if (!IsSchemaObject(schema))
      return;
    if (IsId(schema))
      __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResource).call(this, schema);
    if (IsAnchor(schema))
      this.anchors.pop();
    if (IsRecursiveAnchorTrue(schema))
      this.recursiveAnchors.pop();
    if (IsDynamicAnchor(schema))
      this.dynamicAnchors.pop();
    if (this.retrievedResources.has(schema))
      this.retrievedFrames.pop();
    __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ExitResolvedResource).call(this, schema);
  }
  // ----------------------------------------------------------------
  // Ref
  // ----------------------------------------------------------------
  Ref(ref) {
    const result = resolve_exports.ResolveRef(__classPrivateFieldGet(this, _Stack_instances, "m", _Stack_StackFrame).call(this), ref);
    __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ApplyRefResult).call(this, result);
    return result.schema;
  }
  // ----------------------------------------------------------------
  // RecursiveRef
  // ----------------------------------------------------------------
  RecursiveRef(recursiveRef) {
    const result = resolve_exports.ResolveRecursiveRef(__classPrivateFieldGet(this, _Stack_instances, "m", _Stack_StackFrame).call(this), recursiveRef);
    if (result)
      this.pendingResource = true;
    return result;
  }
  // ----------------------------------------------------------------
  // DynamicRef
  // ----------------------------------------------------------------
  DynamicRef(dynamicRef) {
    const result = resolve_exports.ResolveDynamicRef(__classPrivateFieldGet(this, _Stack_instances, "m", _Stack_StackFrame).call(this), dynamicRef);
    if (result)
      this.pendingResource = true;
    return result;
  }
};
_Stack_instances = /* @__PURE__ */ new WeakSet(), _Stack_StackFrame = function _Stack_StackFrame2() {
  return {
    context: this.context,
    root: this.schema,
    ids: this.ids,
    lexicalSchema: __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_LexicalSchema).call(this),
    lexicalBase: this.LexicalBaseURL(),
    referenceBase: __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ReferenceBaseURL).call(this),
    resourceBase: __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ResourceBaseURL).call(this),
    recursiveAnchors: this.recursiveAnchors,
    dynamicAnchors: this.dynamicAnchors,
    inRetrievedFrame: this.retrievedFrames.length > 0
  };
}, _Stack_ApplyRefResult = function _Stack_ApplyRefResult2(result) {
  if (!guard_exports.IsUndefined(result.schema))
    this.pendingResource = true;
  if (!guard_exports.IsUndefined(result.resolvedResource)) {
    __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_EnterResolvedResource).call(this, result.resolvedResource.target, result.resolvedResource.resource);
  }
  if (!guard_exports.IsUndefined(result.retrievedResource)) {
    this.retrievedResources.set(result.retrievedResource.target, {
      base: result.retrievedResource.base,
      root: result.retrievedResource.root
    });
  }
}, _Stack_BuildBase = function _Stack_BuildBase2(stack) {
  const frame = this.retrievedFrames[this.retrievedFrames.length - 1];
  const base = frame ? new URL(frame.base) : new URL(resolve_exports.DefaultBase);
  const scoped = frame ? stack.slice(frame.idDepth) : stack;
  return scoped.reduce((result, schema) => new URL(schema.$id, result), base).href;
}, _Stack_ResourceBaseURL = function _Stack_ResourceBaseURL2() {
  const frame = this.retrievedFrames[this.retrievedFrames.length - 1];
  if (!frame)
    return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_BuildBase).call(this, this.resourceIds);
  return this.resourceIds.slice(frame.resourceDepth).reduce((result, schema) => new URL(schema.$id, result), new URL(frame.base)).href;
}, _Stack_ReferenceBaseURL = function _Stack_ReferenceBaseURL2() {
  if (this.retrievedFrames.length > 0)
    return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ResourceBaseURL).call(this);
  const lexical = this.ids[this.ids.length - 1];
  if (lexical && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(lexical.$id))
    return this.LexicalBaseURL();
  return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_ResourceBaseURL).call(this);
}, _Stack_LexicalSchema = function _Stack_LexicalSchema2() {
  const frame = this.retrievedFrames[this.retrievedFrames.length - 1];
  if (frame)
    return this.ids.length > frame.idDepth ? this.ids[this.ids.length - 1] : frame.schema;
  return this.ids.length > 0 ? this.ids[this.ids.length - 1] : this.schema;
}, _Stack_RegisterResourceAnchorArray = function _Stack_RegisterResourceAnchorArray2(schema) {
  schema.forEach((schema2) => __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResourceAnchors).call(this, schema2, false));
}, _Stack_UnregisterResourceAnchorArray = function _Stack_UnregisterResourceAnchorArray2(schema) {
  schema.forEach((schema2) => __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResourceAnchors).call(this, schema2, false));
}, _Stack_RegisterResourceAnchors = function _Stack_RegisterResourceAnchors2(schema, isRoot = true) {
  if (IsSchemaBoolean(schema))
    return;
  if (guard_exports.IsArray(schema))
    return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResourceAnchorArray).call(this, schema);
  if (!IsSchemaObject(schema))
    return;
  const current = schema;
  if (!isRoot && IsId(current))
    return;
  if (!isRoot && IsDynamicAnchor(current))
    this.dynamicAnchors.push(current);
  for (const key of guard_exports.Keys(current))
    __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResourceAnchors2).call(this, current[key], false);
}, _Stack_UnregisterResourceAnchors = function _Stack_UnregisterResourceAnchors2(schema, isRoot = true) {
  if (IsSchemaBoolean(schema))
    return;
  if (guard_exports.IsArray(schema))
    return __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResourceAnchorArray).call(this, schema);
  if (!IsSchemaObject(schema))
    return;
  const current = schema;
  if (!isRoot && IsId(current))
    return;
  if (!isRoot && IsDynamicAnchor(current))
    this.dynamicAnchors.pop();
  for (const key of guard_exports.Keys(current))
    __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResourceAnchors2).call(this, current[key], false);
}, _Stack_RegisterResource = function _Stack_RegisterResource2(schema) {
  this.ids.push(schema);
  const isResource = this.pendingResource;
  this.pendingResource = false;
  if (isResource)
    this.resourceIds.push(schema);
  __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResourceAnchors).call(this, schema, true);
}, _Stack_UnregisterResource = function _Stack_UnregisterResource2(schema) {
  this.ids.pop();
  const isResource = this.resourceIds.length > 0 && guard_exports.IsEqual(this.resourceIds[this.resourceIds.length - 1], schema);
  if (isResource)
    this.resourceIds.pop();
  __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResourceAnchors).call(this, schema, true);
}, _Stack_EnterResolvedResource = function _Stack_EnterResolvedResource2(target, resource) {
  __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_RegisterResource).call(this, resource);
  this.resolvedResources.set(target, resource);
}, _Stack_ExitResolvedResource = function _Stack_ExitResolvedResource2(target) {
  if (!this.resolvedResources.has(target))
    return;
  const resource = this.resolvedResources.get(target);
  __classPrivateFieldGet(this, _Stack_instances, "m", _Stack_UnregisterResource).call(this, resource);
  this.resolvedResources.delete(target);
};

// node_modules/typebox/build/system/environment/environment.mjs
var environment_exports = {};
__export(environment_exports, {
  CanEvaluate: () => CanEvaluate,
  Evaluate: () => Evaluate
});

// node_modules/typebox/build/system/environment/evaluate.mjs
var supported = void 0;
function TryEvaluate() {
  try {
    Evaluate("null")();
    return true;
  } catch {
    return false;
  }
}
function CanEvaluate() {
  if (guard_exports.IsUndefined(supported))
    supported = TryEvaluate();
  return supported && settings_exports.Get().useAcceleration;
}
function Evaluate(...args) {
  return new globalThis.Function(...args);
}

// node_modules/typebox/build/system/locale/en_US.mjs
function en_US(error) {
  switch (error.keyword) {
    case "additionalProperties":
      return "must not have additional properties";
    case "anyOf":
      return "must match a schema in anyOf";
    case "boolean":
      return "schema is false";
    case "const":
      return "must be equal to constant";
    case "contains":
      return "must contain at least 1 valid item";
    case "dependencies":
      return `must have properties ${error.params.dependencies.join(", ")} when property ${error.params.property} is present`;
    case "dependentRequired":
      return `must have properties ${error.params.dependencies.join(", ")} when property ${error.params.property} is present`;
    case "enum":
      return "must be equal to one of the allowed values";
    case "exclusiveMaximum":
      return `must be ${error.params.comparison} ${error.params.limit}`;
    case "exclusiveMinimum":
      return `must be ${error.params.comparison} ${error.params.limit}`;
    case "format":
      return `must match format "${error.params.format}"`;
    case "if":
      return `must match "${error.params.failingKeyword}" schema`;
    case "maxItems":
      return `must not have more than ${error.params.limit} items`;
    case "maxLength":
      return `must not have more than ${error.params.limit} characters`;
    case "maxProperties":
      return `must not have more than ${error.params.limit} properties`;
    case "maximum":
      return `must be ${error.params.comparison} ${error.params.limit}`;
    case "minItems":
      return `must not have fewer than ${error.params.limit} items`;
    case "minLength":
      return `must not have fewer than ${error.params.limit} characters`;
    case "minProperties":
      return `must not have fewer than ${error.params.limit} properties`;
    case "minimum":
      return `must be ${error.params.comparison} ${error.params.limit}`;
    case "multipleOf":
      return `must be multiple of ${error.params.multipleOf}`;
    case "not":
      return "must not be valid";
    case "oneOf":
      return "must match exactly one schema in oneOf";
    case "pattern":
      return `must match pattern "${error.params.pattern}"`;
    case "propertyNames":
      return `property names ${error.params.propertyNames.join(", ")} are invalid`;
    case "required":
      return `must have required properties ${error.params.requiredProperties.join(", ")}`;
    case "type":
      return typeof error.params.type === "string" ? `must be ${error.params.type}` : `must be either ${error.params.type.join(" or ")}`;
    case "unevaluatedItems":
      return "must not have unevaluated items";
    case "unevaluatedProperties":
      return "must not have unevaluated properties";
    case "uniqueItems":
      return `must not have duplicate items`;
    case "~refine":
      return error.params.message;
    // deno-coverage-ignore - unreachable
    default:
      return "an unknown validation error occurred";
  }
}

// node_modules/typebox/build/system/locale/_config.mjs
var locale = en_US;
function Get4() {
  return locale;
}

// node_modules/typebox/build/system/memory/memory.mjs
var memory_exports = {};
__export(memory_exports, {
  Assign: () => Assign,
  Clone: () => Clone,
  Create: () => Create,
  Discard: () => Discard,
  Metrics: () => Metrics,
  Update: () => Update
});

// node_modules/typebox/build/system/memory/metrics.mjs
var Metrics = {
  assign: 0,
  create: 0,
  clone: 0,
  discard: 0,
  update: 0
};

// node_modules/typebox/build/system/memory/freeze.mjs
function Freeze(value) {
  return settings_exports.Get().immutableTypes ? Object.freeze(value) : value;
}

// node_modules/typebox/build/system/memory/assign.mjs
function Assign(left, right) {
  Metrics.assign += 1;
  return Freeze({ ...left, ...right });
}

// node_modules/typebox/build/system/memory/clone.mjs
function FromClassInstance(value) {
  return value;
}
function IsSchemaObject2(value) {
  return guard_exports.HasPropertyKey(value, "~kind") || guard_exports.HasPropertyKey(value, "~unsafe");
}
function FromSchemaObject(value) {
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    descriptor.value = FromValue3(descriptor.value);
    if (guard_exports.IsEqual(descriptor.enumerable, true)) {
      result[key] = descriptor.value;
    } else {
      Object.defineProperty(result, key, descriptor);
    }
  }
  return result;
}
function FromPlainObject(value) {
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    result[key] = FromValue3(value[key]);
  }
  for (const key of guard_exports.Symbols(value)) {
    result[key] = FromValue3(value[key]);
  }
  return result;
}
function FromObject3(value) {
  return guard_exports.IsClassInstance(value) ? FromClassInstance(value) : IsSchemaObject2(value) ? FromSchemaObject(value) : FromPlainObject(value);
}
function FromArray3(value) {
  return value.map((element) => FromValue3(element));
}
function FromTypedArray(value) {
  return value.slice();
}
function FromRegExp2(value) {
  return new RegExp(value.source, value.flags);
}
function FromMap(value) {
  return new Map(FromValue3([...value.entries()]));
}
function FromSet(value) {
  return new Set(FromValue3([...value.values()]));
}
function FromValue3(value) {
  return globals_exports.IsTypeArray(value) ? FromTypedArray(value) : globals_exports.IsRegExp(value) ? FromRegExp2(value) : globals_exports.IsMap(value) ? FromMap(value) : globals_exports.IsSet(value) ? FromSet(value) : guard_exports.IsArray(value) ? FromArray3(value) : guard_exports.IsObject(value) ? FromObject3(value) : value;
}
function Clone(value) {
  Metrics.clone += 1;
  return FromValue3(value);
}

// node_modules/typebox/build/system/memory/create.mjs
function MergeHidden(left, right) {
  for (const key of Object.keys(right)) {
    Object.defineProperty(left, key, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: right[key]
    });
  }
  return left;
}
function Merge(left, right) {
  return { ...left, ...right };
}
function Create(hidden, enumerable, options = {}) {
  Metrics.create += 1;
  const withOptions = Merge(enumerable, options);
  const withHidden = settings_exports.Get().enumerableKind ? Merge(withOptions, hidden) : MergeHidden(withOptions, hidden);
  return Freeze(withHidden);
}

// node_modules/typebox/build/system/memory/discard.mjs
function Discard(value, propertyKeys) {
  Metrics.discard += 1;
  const result = {};
  for (const key of guard_exports.Keys(value)) {
    if (propertyKeys.includes(key))
      continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    descriptor.value = Clone(descriptor.value);
    Object.defineProperty(result, key, descriptor);
  }
  return Freeze(result);
}

// node_modules/typebox/build/system/memory/update.mjs
function Update(current, hidden, enumerable) {
  Metrics.update += 1;
  const settings2 = settings_exports.Get();
  const result = Clone(current);
  for (const key of Object.keys(hidden)) {
    Object.defineProperty(result, key, {
      configurable: true,
      writable: true,
      enumerable: settings2.enumerableKind,
      value: hidden[key]
    });
  }
  for (const key of Object.keys(enumerable)) {
    Object.defineProperty(result, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: enumerable[key]
    });
  }
  return Freeze(result);
}

// node_modules/typebox/build/schema/build.mjs
function CreateCode(build) {
  const functions = build.Functions().join(";\n");
  const statements = build.UseUnevaluated() ? ["const context = new CheckContext({}, {})", `return ${build.Entry()}`] : [`return ${build.Entry()}`];
  return `${functions}; return (value) => { ${statements.join("; ")} }`;
}
function CreateEvaluatedCheck(build, code) {
  const factory = environment_exports.Evaluate("CheckContext", "Guard", "Format", "Hashing", build.External().identifier, code);
  return factory(CheckContext, guard_exports, format_exports, hash_exports, build.External().variables);
}
function CreateDynamicCheck(build) {
  const stack = new Stack(build.Context(), build.Schema());
  const context = new CheckContext();
  return (value) => CheckSchema(stack, context, build.Schema(), value);
}
function CreateCheck(build, code) {
  return environment_exports.CanEvaluate() ? CreateEvaluatedCheck(build, code) : CreateDynamicCheck(build);
}
var EvaluateResult = class {
  constructor(isAccelerated, code, check) {
    this.isAccelerated = isAccelerated;
    this.code = code;
    this.check = check;
  }
  IsAccelerated() {
    return this.isAccelerated;
  }
  Code() {
    return this.code;
  }
  Check(value) {
    return this.check(value);
  }
};
var BuildResult = class {
  constructor(context, schema, external, functions, entry, useUnevaluated) {
    this.context = context;
    this.schema = schema;
    this.external = external;
    this.functions = functions;
    this.entry = entry;
    this.useUnevaluated = useUnevaluated;
  }
  /** Returns the Context used for this build */
  Context() {
    return this.context;
  }
  /** Returns the Schema used for this build */
  Schema() {
    return this.schema;
  }
  /** Returns true if this build requires a Unevaluated context */
  UseUnevaluated() {
    return this.useUnevaluated;
  }
  /** Returns external variables */
  External() {
    return this.external;
  }
  /** Returns check functions */
  Functions() {
    return this.functions;
  }
  /** Return entry function call. */
  Entry() {
    return this.entry;
  }
  /** Evaluates the build into a validation function */
  Evaluate() {
    const code = CreateCode(this);
    const check = CreateCheck(this, code);
    return new EvaluateResult(environment_exports.CanEvaluate(), code, check);
  }
};
function Build(...args) {
  const [context, schema] = arguments_exports.Match(args, {
    2: (context2, schema2) => [context2, schema2],
    1: (schema2) => [{}, schema2]
  });
  ResetExternal();
  ResetFunctions();
  const stack = new Stack(context, schema);
  const build = new BuildContext(HasUnevaluated(context, schema));
  const call = CreateFunction(stack, build, schema, "value");
  const functions = GetFunctions();
  const externals = GetExternal();
  return new BuildResult(context, schema, externals, functions, call, build.UseUnevaluated());
}

// node_modules/typebox/build/schema/errors.mjs
function Errors(...args) {
  const [context, schema, value] = arguments_exports.Match(args, {
    3: (context2, schema2, value2) => [context2, schema2, value2],
    2: (schema2, value2) => [{}, schema2, value2]
  });
  const stack = new Stack(context, schema);
  const errorContext = new ErrorContext();
  const result = ErrorSchema(stack, errorContext, "#", "", schema, value);
  const errors = errorContext.GetErrors();
  const locale2 = Get4();
  const localized = errors.map((error) => ({ ...error, message: locale2(error) }));
  return [result, localized];
}

// node_modules/typebox/build/schema/check.mjs
function Check(...args) {
  const [context, schema, value] = arguments_exports.Match(args, {
    3: (context2, schema2, value2) => [context2, schema2, value2],
    2: (schema2, value2) => [{}, schema2, value2]
  });
  const stack = new Stack(context, schema);
  const checkContext = new CheckContext();
  return CheckSchema(stack, checkContext, schema, value);
}

// node_modules/typebox/build/value/check/check.mjs
function Check2(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  return Check(context, type, value);
}

// node_modules/typebox/build/value/errors/errors.mjs
function Errors2(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  const [_, errors] = Errors(context, type, value);
  return errors;
}

// node_modules/typebox/build/value/assert/assert.mjs
var AssertError = class extends Error {
  constructor(source, value, errors) {
    super(source);
    Object.defineProperty(this, "cause", {
      value: { source, errors, value },
      writable: false,
      configurable: false,
      enumerable: false
    });
  }
};
function Assert(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  const check = Check2(context, type, value);
  if (!check)
    throw new AssertError("Assert", value, Errors2(context, type, value));
}

// node_modules/typebox/build/type/types/schema.mjs
function IsKind(value, kind) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.IsEqual(value["~kind"], kind);
}
function IsSchema2(value) {
  return guard_exports.IsObject(value);
}

// node_modules/typebox/build/type/types/deferred.mjs
function Deferred(action, parameters, options) {
  return memory_exports.Create({ "~kind": "Deferred" }, { type: "deferred", action, parameters, options }, {});
}
function IsDeferred(value) {
  return IsKind(value, "Deferred");
}

// node_modules/typebox/build/type/engine/readonly/instantiate_add.mjs
function AddReadonlyOperation(type) {
  return memory_exports.Update(type, { "~readonly": true }, {});
}
function AddReadonlyAction(type, options) {
  const result = memory_exports.Update(AddReadonlyOperation(type), {}, options);
  return result;
}
function AddReadonlyInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return AddReadonlyAction(instantiatedType, options);
}

// node_modules/typebox/build/type/engine/optional/instantiate_add.mjs
function AddOptionalOperation(type) {
  return memory_exports.Update(type, { "~optional": true }, {});
}
function AddOptionalAction(type, options) {
  const result = memory_exports.Update(AddOptionalOperation(type), {}, options);
  return result;
}
function AddOptionalInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return AddOptionalAction(instantiatedType, options);
}

// node_modules/typebox/build/type/types/array.mjs
function _Array_(items, options) {
  return memory_exports.Create({ "~kind": "Array" }, { type: "array", items }, options);
}
function IsArray3(value) {
  return IsKind(value, "Array");
}
function ArrayOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "items"]);
}

// node_modules/typebox/build/type/types/constructor.mjs
function Constructor(parameters, instanceType, options = {}) {
  return memory_exports.Create({ "~kind": "Constructor" }, { type: "constructor", parameters, instanceType }, options);
}
function IsConstructor3(value) {
  return IsKind(value, "Constructor");
}
function ConstructorOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "parameters", "instanceType"]);
}

// node_modules/typebox/build/type/types/function.mjs
function _Function_(parameters, returnType, options = {}) {
  return memory_exports.Create({ ["~kind"]: "Function" }, { type: "function", parameters, returnType }, options);
}
function IsFunction3(value) {
  return IsKind(value, "Function");
}
function FunctionOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "parameters", "returnType"]);
}

// node_modules/typebox/build/type/types/ref.mjs
function Ref2(ref, options) {
  return memory_exports.Create({ ["~kind"]: "Ref" }, { $ref: ref }, options);
}
function IsRef2(value) {
  return IsKind(value, "Ref");
}

// node_modules/typebox/build/type/types/generic.mjs
function Generic(parameters, expression) {
  return memory_exports.Create({ "~kind": "Generic" }, { type: "generic", parameters, expression });
}
function IsGeneric(value) {
  return IsKind(value, "Generic");
}

// node_modules/typebox/build/type/types/any.mjs
function Any(options) {
  return memory_exports.Create({ ["~kind"]: "Any" }, {}, options);
}
function IsAny(value) {
  return IsKind(value, "Any");
}

// node_modules/typebox/build/type/types/never.mjs
var NeverPattern = "(?!)";
function Never(options) {
  return memory_exports.Create({ "~kind": "Never" }, { not: {} }, options);
}
function IsNever(value) {
  return IsKind(value, "Never");
}

// node_modules/typebox/build/type/action/_add_optional.mjs
function AddOptionalDeferred(type, options = {}) {
  return Deferred("AddOptional", [type], options);
}
function AddOptional(type, options = {}) {
  return AddOptionalAction(type, options);
}

// node_modules/typebox/build/type/types/_optional.mjs
function Optional(type) {
  return AddOptional(type);
}
function IsOptional(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "~optional");
}

// node_modules/typebox/build/type/types/properties.mjs
function RequiredArray(properties) {
  return guard_exports.Keys(properties).filter((key) => !IsOptional(properties[key]));
}
function PropertyKeys(properties) {
  return guard_exports.Keys(properties);
}
function PropertyValues(properties) {
  return guard_exports.Values(properties);
}

// node_modules/typebox/build/type/types/object.mjs
function _Object_(properties, options = {}) {
  const requiredKeys = RequiredArray(properties);
  const required = requiredKeys.length > 0 ? { required: requiredKeys } : {};
  return memory_exports.Create({ "~kind": "Object" }, { type: "object", ...required, properties }, options);
}
function IsObject3(value) {
  return IsKind(value, "Object");
}
function ObjectOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "properties", "required"]);
}

// node_modules/typebox/build/type/types/unknown.mjs
function Unknown(options) {
  return memory_exports.Create({ ["~kind"]: "Unknown" }, {}, options);
}
function IsUnknown(value) {
  return IsKind(value, "Unknown");
}

// node_modules/typebox/build/type/types/cyclic.mjs
function Cyclic($defs, $ref, options) {
  const defs = guard_exports.Keys($defs).reduce((result, key) => {
    return { ...result, [key]: memory_exports.Update($defs[key], {}, { $id: key }) };
  }, {});
  return memory_exports.Create({ ["~kind"]: "Cyclic" }, { $defs: defs, $ref }, options);
}
function IsCyclic(value) {
  return IsKind(value, "Cyclic");
}

// node_modules/typebox/build/type/types/unsafe.mjs
function Unsafe(schema) {
  return memory_exports.Update(schema, { ["~unsafe"]: null }, {});
}
function IsUnsafe(value) {
  return guard_exports.IsObjectNotArray(value) && guard_exports.HasPropertyKey(value, "~unsafe") && guard_exports.IsNull(value["~unsafe"]);
}

// node_modules/typebox/build/type/types/infer.mjs
function Infer(...args) {
  const [name, extends_] = arguments_exports.Match(args, {
    2: (name2, extends_2) => [name2, extends_2, extends_2],
    1: (name2) => [name2, Unknown(), Unknown()]
  });
  return memory_exports.Create({ ["~kind"]: "Infer" }, { type: "infer", name, extends: extends_ }, {});
}
function IsInfer(value) {
  return IsKind(value, "Infer");
}

// node_modules/typebox/build/type/types/dependent.mjs
function Dependent(if_, then_, else_, options = {}) {
  return memory_exports.Create({ "~kind": "Dependent" }, { if: if_, then: then_, else: else_ }, options);
}
function IsDependent(value) {
  return IsKind(value, "Dependent");
}
function DependentOptions(type) {
  return memory_exports.Discard(type, ["~kind", "if", "then", "else"]);
}

// node_modules/typebox/build/type/engine/enum/typescript_enum_to_enum_values.mjs
function IsTypeScriptEnumLike(value) {
  return guard_exports.IsObjectNotArray(value);
}
function TypeScriptEnumToEnumValues(type) {
  const keys = guard_exports.Keys(type).filter((key) => isNaN(key));
  return keys.reduce((result, key) => [...result, type[key]], []);
}

// node_modules/typebox/build/type/types/enum.mjs
function IsEnumValue(value) {
  return guard_exports.IsString(value) || guard_exports.IsNumber(value);
}
function Enum(value, options) {
  const values = IsTypeScriptEnumLike(value) ? TypeScriptEnumToEnumValues(value) : value;
  return memory_exports.Create({ "~kind": "Enum" }, { enum: values }, options);
}
function IsEnum2(value) {
  return IsKind(value, "Enum");
}

// node_modules/typebox/build/type/types/intersect.mjs
function Intersect(types, options = {}) {
  return memory_exports.Create({ "~kind": "Intersect" }, { allOf: types }, options);
}
function IsIntersect(value) {
  return IsKind(value, "Intersect");
}
function IntersectOptions(type) {
  return memory_exports.Discard(type, ["~kind", "allOf"]);
}

// node_modules/typebox/build/type/types/_codec.mjs
var EncodeBuilder = class {
  constructor(type, decode) {
    this.type = type;
    this.decode = decode;
  }
  Encode(callback) {
    const type = this.type;
    const decode = IsCodec(type) ? (value) => this.decode(type["~codec"].decode(value)) : this.decode;
    const encode = IsCodec(type) ? (value) => type["~codec"].encode(callback(value)) : callback;
    const codec = { decode, encode };
    return memory_exports.Update(this.type, { "~codec": codec }, {});
  }
};
var DecodeBuilder = class {
  constructor(type) {
    this.type = type;
  }
  Decode(callback) {
    return new EncodeBuilder(this.type, callback);
  }
};
function Codec(type) {
  return new DecodeBuilder(type);
}
function Decode2(type, callback) {
  return Codec(type).Decode(callback).Encode(() => {
    throw Error("Encode not implemented");
  });
}
function Encode2(type, callback) {
  return Codec(type).Decode(() => {
    throw Error("Decode not implemented");
  }).Encode(callback);
}
function IsCodec(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "~codec") && guard_exports.IsObject(value["~codec"]) && guard_exports.HasPropertyKey(value["~codec"], "encode") && guard_exports.HasPropertyKey(value["~codec"], "decode");
}

// node_modules/typebox/build/type/types/_immutable.mjs
function Immutable(type) {
  return AddImmutable(type);
}
function IsImmutable(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "~immutable");
}

// node_modules/typebox/build/type/action/_add_readonly.mjs
function AddReadonlyDeferred(type, options = {}) {
  return Deferred("AddReadonly", [type], options);
}
function AddReadonly(type, options = {}) {
  return AddReadonlyAction(type, options);
}

// node_modules/typebox/build/type/types/_readonly.mjs
function Readonly(type) {
  return AddReadonly(type);
}
function IsReadonly(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "~readonly");
}

// node_modules/typebox/build/type/types/_refine.mjs
function RefineAdd(type, refinement) {
  const refinements = IsRefine2(type) ? [...type["~refine"], refinement] : [refinement];
  return memory_exports.Update(type, { "~refine": refinements }, {});
}
function Refine(...args) {
  const [type, check, error] = arguments_exports.Match(args, {
    3: (type2, check2, error2) => [type2, check2, error2],
    2: (type2, check2) => [type2, check2, () => "Refine Error"]
  });
  return RefineAdd(type, { check, error });
}
function IsRefinement(value) {
  return guard_exports.IsObjectNotArray(value) && guard_exports.HasPropertyKey(value, "check") && guard_exports.HasPropertyKey(value, "error") && guard_exports.IsFunction(value.check) && guard_exports.IsFunction(value.error);
}
function IsRefine2(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "~refine") && guard_exports.IsArray(value["~refine"]) && guard_exports.Every(value["~refine"], 0, (value2) => IsRefinement(value2));
}

// node_modules/typebox/build/type/types/bigint.mjs
var BigIntPattern = "-?(?:0|[1-9][0-9]*)n";
function BigInt2(options) {
  return memory_exports.Create({ "~kind": "BigInt" }, { type: "bigint" }, options);
}
function IsBigInt3(value) {
  return IsKind(value, "BigInt");
}

// node_modules/typebox/build/type/types/boolean.mjs
function Boolean2(options) {
  return memory_exports.Create({ "~kind": "Boolean" }, { type: "boolean" }, options);
}
function IsBoolean4(value) {
  return IsKind(value, "Boolean");
}

// node_modules/typebox/build/type/types/identifier.mjs
function Identifier(name) {
  return memory_exports.Create({ "~kind": "Identifier" }, { name });
}
function IsIdentifier2(value) {
  return IsKind(value, "Identifier");
}

// node_modules/typebox/build/type/types/integer.mjs
var IntegerPattern = "-?(?:0|[1-9][0-9]*)";
function Integer(options) {
  return memory_exports.Create({ "~kind": "Integer" }, { type: "integer" }, options);
}
function IsInteger3(value) {
  return IsKind(value, "Integer");
}

// node_modules/typebox/build/type/types/literal.mjs
var InvalidLiteralValue = class extends Error {
  constructor(value) {
    super(`Invalid Literal value`);
    Object.defineProperty(this, "cause", {
      value: { value },
      writable: false,
      configurable: false,
      enumerable: false
    });
  }
};
function LiteralTypeName(value) {
  return guard_exports.IsBigInt(value) ? "bigint" : guard_exports.IsBoolean(value) ? "boolean" : guard_exports.IsNumber(value) ? "number" : guard_exports.IsString(value) ? "string" : (() => {
    throw new InvalidLiteralValue(value);
  })();
}
function Literal(value, options) {
  return memory_exports.Create({ "~kind": "Literal" }, { type: LiteralTypeName(value), const: value }, options);
}
function IsLiteralValue(value) {
  return guard_exports.IsBigInt(value) || guard_exports.IsBoolean(value) || guard_exports.IsNumber(value) || guard_exports.IsString(value);
}
function IsLiteralBigInt(value) {
  return IsLiteral(value) && guard_exports.IsBigInt(value.const);
}
function IsLiteralBoolean(value) {
  return IsLiteral(value) && guard_exports.IsBoolean(value.const);
}
function IsLiteralNumber(value) {
  return IsLiteral(value) && guard_exports.IsNumber(value.const);
}
function IsLiteralString(value) {
  return IsLiteral(value) && guard_exports.IsString(value.const);
}
function IsLiteral(value) {
  return IsKind(value, "Literal");
}

// node_modules/typebox/build/type/types/null.mjs
function Null(options) {
  return memory_exports.Create({ "~kind": "Null" }, { type: "null" }, options);
}
function IsNull3(value) {
  return IsKind(value, "Null");
}

// node_modules/typebox/build/type/types/number.mjs
var NumberPattern = "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?";
function Number2(options) {
  return memory_exports.Create({ "~kind": "Number" }, { type: "number" }, options);
}
function IsNumber4(value) {
  return IsKind(value, "Number");
}

// node_modules/typebox/build/type/types/symbol.mjs
function Symbol2(options) {
  return memory_exports.Create({ "~kind": "Symbol" }, { type: "symbol" }, options);
}
function IsSymbol3(value) {
  return IsKind(value, "Symbol");
}

// node_modules/typebox/build/type/types/parameter.mjs
function Parameter(...args) {
  const [name, extends_, equals] = arguments_exports.Match(args, {
    3: (name2, extends_2, equals2) => [name2, extends_2, equals2],
    2: (name2, extends_2) => [name2, extends_2, extends_2],
    1: (name2) => [name2, Unknown(), Unknown()]
  });
  return memory_exports.Create({ "~kind": "Parameter" }, { name, extends: extends_, equals }, {});
}
function IsParameter(value) {
  return IsKind(value, "Parameter");
}

// node_modules/typebox/build/type/types/string.mjs
var StringPattern = ".*";
function String2(options) {
  return memory_exports.Create({ "~kind": "String" }, { type: "string" }, options);
}
function IsString4(value) {
  return IsKind(value, "String");
}

// node_modules/typebox/build/type/types/union.mjs
function Union(anyOf, options = {}) {
  return memory_exports.Create({ "~kind": "Union" }, { anyOf }, options);
}
function IsUnion(value) {
  return IsKind(value, "Union");
}
function UnionOptions(type) {
  return memory_exports.Discard(type, ["~kind", "anyOf"]);
}

// node_modules/typebox/build/type/engine/patterns/pattern.mjs
function ParsePatternIntoTypes(pattern) {
  const parsed = Pattern(pattern);
  const result = guard_exports.IsEqual(parsed.length, 2) ? parsed[0] : [];
  return result;
}

// node_modules/typebox/build/type/engine/template_literal/is_finite.mjs
function FromLiteral(_value) {
  return true;
}
function FromTypesReduce(types) {
  return guard_exports.ShiftLeft(types, (left, right) => FromType(left) ? FromTypesReduce(right) : false, () => true);
}
function FromTypes(types) {
  const result = guard_exports.IsEqual(types.length, 0) ? false : FromTypesReduce(types);
  return result;
}
function FromType(type) {
  return IsUnion(type) ? FromTypes(type.anyOf) : IsLiteral(type) ? FromLiteral(type.const) : false;
}
function IsTemplateLiteralFinite(types) {
  const result = FromTypes(types);
  return result;
}

// node_modules/typebox/build/type/engine/template_literal/create.mjs
function TemplateLiteralCreate(pattern) {
  return memory_exports.Create({ ["~kind"]: "TemplateLiteral" }, { type: "string", pattern }, {});
}

// node_modules/typebox/build/type/engine/template_literal/decode.mjs
function FromLiteralPush(variants, value, result = []) {
  return guard_exports.ShiftLeft(variants, (left, right) => FromLiteralPush(right, value, [...result, `${left}${value}`]), () => result);
}
function FromLiteral2(variants, value) {
  return guard_exports.IsEqual(variants.length, 0) ? [`${value}`] : FromLiteralPush(variants, value);
}
function FromUnion(variants, types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => FromUnion(variants, right, [...result, ...FromType2(variants, left)]), () => result);
}
function FromType2(variants, type) {
  const result = IsUnion(type) ? FromUnion(variants, type.anyOf) : IsLiteral(type) ? FromLiteral2(variants, type.const) : Unreachable();
  return result;
}
function DecodeFromSpan(variants, types) {
  return guard_exports.ShiftLeft(types, (left, right) => DecodeFromSpan(FromType2(variants, left), right), () => variants);
}
function VariantsToLiterals(variants) {
  return variants.map((variant) => Literal(variant));
}
function DecodeTypesAsUnion(types) {
  const variants = DecodeFromSpan([], types);
  const literals = VariantsToLiterals(variants);
  const result = Union(literals);
  return result;
}
function DecodeTypes(types) {
  return guard_exports.IsEqual(types.length, 0) ? Unreachable() : (
    // Literal('') :
    guard_exports.IsEqual(types.length, 1) && IsLiteral(types[0]) ? types[0] : DecodeTypesAsUnion(types)
  );
}
function TemplateLiteralDecodeUnsafe(pattern) {
  const types = ParsePatternIntoTypes(pattern);
  const result = guard_exports.IsEqual(types.length, 0) ? String2() : IsTemplateLiteralFinite(types) ? DecodeTypes(types) : TemplateLiteralCreate(pattern);
  return result;
}
function TemplateLiteralDecode(pattern) {
  const decoded = TemplateLiteralDecodeUnsafe(pattern);
  const result = IsTemplateLiteral(decoded) ? String2() : decoded;
  return result;
}

// node_modules/typebox/build/type/engine/record/record_create.mjs
function CreateRecord(key, value) {
  const type = "object";
  const patternProperties = { [key]: value };
  return memory_exports.Create({ ["~kind"]: "Record" }, { type, patternProperties });
}

// node_modules/typebox/build/type/engine/record/from_key_any.mjs
function FromAnyKey(value) {
  return CreateRecord(StringKey, value);
}

// node_modules/typebox/build/type/engine/record/from_key_boolean.mjs
function FromBooleanKey(value) {
  return _Object_({ true: value, false: value });
}

// node_modules/typebox/build/type/types/tuple.mjs
function Tuple(types, options = {}) {
  const [items, minItems, additionalItems] = [types, types.length, false];
  return memory_exports.Create({ ["~kind"]: "Tuple" }, { type: "array", additionalItems, items, minItems }, options);
}
function IsTuple(value) {
  return IsKind(value, "Tuple");
}
function TupleOptions(type) {
  return memory_exports.Discard(type, ["~kind", "type", "items", "minItems", "additionalItems"]);
}

// node_modules/typebox/build/type/engine/readonly/instantiate_remove.mjs
function RemoveReadonlyOperation(type) {
  return memory_exports.Discard(type, ["~readonly"]);
}
function RemoveReadonlyAction(type, options) {
  const result = memory_exports.Update(RemoveReadonlyOperation(type), {}, options);
  return result;
}
function RemoveReadonlyInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return RemoveReadonlyAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/_remove_readonly.mjs
function RemoveReadonlyDeferred(type, options = {}) {
  return Deferred("RemoveReadonly", [type], options);
}
function RemoveReadonly(type, options = {}) {
  return RemoveReadonlyAction(type, options);
}

// node_modules/typebox/build/type/engine/optional/instantiate_remove.mjs
function RemoveOptionalOperation(type) {
  return memory_exports.Discard(type, ["~optional"]);
}
function RemoveOptionalAction(type, options) {
  const result = memory_exports.Update(RemoveOptionalOperation(type), {}, options);
  return result;
}
function RemoveOptionalInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return RemoveOptionalAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/_remove_optional.mjs
function RemoveOptionalDeferred(type, options = {}) {
  return Deferred("RemoveOptional", [type], options);
}
function RemoveOptional(type, options = {}) {
  return RemoveOptionalAction(type, options);
}

// node_modules/typebox/build/type/engine/tuple/to_object.mjs
function TupleElementsToProperties(types) {
  const result = types.reduceRight((result2, right, index3) => {
    return { [index3]: right, ...result2 };
  }, {});
  return result;
}
function TupleToObject(type) {
  const properties = TupleElementsToProperties(type.items);
  const result = _Object_(properties);
  return result;
}

// node_modules/typebox/build/type/engine/evaluate/composite.mjs
function CanComposite(type) {
  return IsObject3(type) || IsTuple(type);
}
function IsReadonlyProperty(left, right) {
  return IsReadonly(left) ? IsReadonly(right) ? true : false : false;
}
function IsOptionalProperty(left, right) {
  return IsOptional(left) ? IsOptional(right) ? true : false : false;
}
function CompositeProperty(left, right) {
  const isReadonly = IsReadonlyProperty(left, right);
  const isOptional = IsOptionalProperty(left, right);
  const evaluated = EvaluateIntersect([left, right]);
  const property = RemoveReadonly(RemoveOptional(evaluated));
  return isReadonly && isOptional ? AddReadonly(AddOptional(property)) : isReadonly && !isOptional ? AddReadonly(property) : !isReadonly && isOptional ? AddOptional(property) : property;
}
function CompositePropertyKey(left, right, key) {
  return key in left ? key in right ? CompositeProperty(left[key], right[key]) : left[key] : key in right ? right[key] : Never();
}
function CompositeProperties(left, right) {
  const keys = /* @__PURE__ */ new Set([...guard_exports.Keys(left), ...guard_exports.Keys(right)]);
  const result = [...keys].reduce((result2, key) => {
    return { ...result2, [key]: CompositePropertyKey(left, right, key) };
  }, {});
  return result;
}
function GetProperties(type) {
  const result = IsObject3(type) ? type.properties : IsTuple(type) ? TupleElementsToProperties(type.items) : {};
  return result;
}
function Composite(left, right) {
  const leftProperties = GetProperties(left);
  const rightProperties = GetProperties(right);
  const properties = CompositeProperties(leftProperties, rightProperties);
  const result = _Object_(properties);
  return result;
}

// node_modules/typebox/build/type/engine/evaluate/narrow.mjs
function NarrowCompareRule(left, right) {
  const result = Compare(left, right);
  return guard_exports.IsEqual(result, CompareResultLeftInside) ? left : guard_exports.IsEqual(result, CompareResultRightInside) ? right : guard_exports.IsEqual(result, CompareResultEqual) ? right : Never();
}
function NarrowCompositeRule(left, right) {
  const canCompositeLeft = CanComposite(left);
  const canCompositeRight = CanComposite(right);
  return canCompositeLeft && canCompositeRight ? Composite(left, right) : canCompositeLeft && !canCompositeRight ? left : !canCompositeLeft && canCompositeRight ? right : NarrowCompareRule(left, right);
}
function Narrow(left, right) {
  return IsNever(left) ? left : IsAny(left) ? left : IsUnknown(left) ? right : IsNever(right) ? right : IsAny(right) ? right : IsUnknown(right) ? left : NarrowCompositeRule(left, right);
}

// node_modules/typebox/build/type/engine/evaluate/distribute.mjs
function ShouldEvaluate(left, right) {
  const result = IsUnion(left) || IsUnion(right);
  return result;
}
function DistributeOperation(left, right) {
  const evaluatedLeft = EvaluateType(left);
  const evaluatedRight = EvaluateType(right);
  const shouldEvaluate = ShouldEvaluate(evaluatedLeft, evaluatedRight);
  const result = shouldEvaluate ? EvaluateIntersect([evaluatedLeft, evaluatedRight]) : Narrow(evaluatedLeft, evaluatedRight);
  return result;
}
function DistributeType(type, types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => DistributeType(type, right, [...result, DistributeOperation(left, type)]), () => guard_exports.IsEqual(result.length, 0) ? [type] : result);
}
function DistributeUnion(types, distribution, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => DistributeUnion(right, distribution, [...result, ...Distribute([left], distribution)]), () => result);
}
function Distribute(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => IsUnion(left) ? Distribute(right, DistributeUnion(left.anyOf, result)) : Distribute(right, DistributeType(left, result)), () => result);
}

// node_modules/typebox/build/type/engine/exclude/operation.mjs
function ExcludeType(left, right) {
  const check = Extends({}, left, right);
  const result = result_exports.IsExtendsTrueLike(check) ? [] : [left];
  return result;
}
function ExcludeUnion(left, right, result = []) {
  return guard_exports.ShiftLeft(left, (head, tail) => ExcludeUnion(tail, right, [...result, ...ExcludeType(head, right)]), () => result);
}
function ExcludeOperation(left, right) {
  const evaluated = EvaluateType(left);
  const canonical2 = IsUnion(evaluated) ? evaluated.anyOf : [evaluated];
  const remaining = ExcludeUnion(canonical2, right);
  const result = EvaluateUnion(remaining);
  return result;
}

// node_modules/typebox/build/type/engine/evaluate/evaluate.mjs
function EvaluateDependent(if_, then_, else_) {
  const intersected = EvaluateIntersect([if_, then_]);
  const excluded2 = ExcludeOperation(else_, if_);
  const result = EvaluateUnion([intersected, excluded2]);
  return result;
}
function EvaluateEnum(values, result = []) {
  return guard_exports.ShiftLeft(values, (left, right) => EvaluateEnum(right, [...result, Literal(left)]), () => EvaluateUnion(result));
}
function EvaluateIntersect(types) {
  const distribution = Distribute(types);
  const broadend = Broaden(distribution);
  const result = EvaluateUnion(broadend);
  return result;
}
function EvaluateTemplateLiteral(pattern) {
  const evaluated = TemplateLiteralDecode(pattern);
  const result = EvaluateType(evaluated);
  return result;
}
function EvaluateUnion(types) {
  const broadend = Broaden(types);
  const result = EvaluateUnionFast(broadend);
  return result;
}
function EvaluateType(type) {
  const result = IsDependent(type) ? EvaluateDependent(type.if, type.then, type.else) : IsEnum2(type) ? EvaluateEnum(type.enum) : IsIntersect(type) ? EvaluateIntersect(type.allOf) : IsTemplateLiteral(type) ? EvaluateTemplateLiteral(type.pattern) : IsUnion(type) ? EvaluateUnion(type.anyOf) : type;
  return result;
}
function EvaluateUnionFast(types) {
  const result = guard_exports.IsEqual(types.length, 1) ? types[0] : guard_exports.IsEqual(types.length, 0) ? Never() : Union(types);
  return result;
}

// node_modules/typebox/build/type/engine/record/from_key_enum.mjs
function FromEnumKey(values, value) {
  const unionKey = EvaluateEnum(values);
  const result = FromKey(unionKey, value);
  return result;
}

// node_modules/typebox/build/type/engine/record/from_key_integer.mjs
function FromIntegerKey(_key, value) {
  const result = CreateRecord(IntegerKey, value);
  return result;
}

// node_modules/typebox/build/type/engine/record/from_key_intersect.mjs
function FromIntersectKey(types, value) {
  const evaluatedKey = EvaluateIntersect(types);
  const result = FromKey(evaluatedKey, value);
  return result;
}

// node_modules/typebox/build/type/engine/record/from_key_literal.mjs
function FromLiteralKey(key, value) {
  return guard_exports.IsString(key) || guard_exports.IsNumber(key) ? _Object_({ [key]: value }) : guard_exports.IsEqual(key, false) ? _Object_({ false: value }) : guard_exports.IsEqual(key, true) ? _Object_({ true: value }) : _Object_({});
}

// node_modules/typebox/build/type/engine/record/from_key_number.mjs
function FromNumberKey(_key, value) {
  const result = CreateRecord(NumberKey, value);
  return result;
}

// node_modules/typebox/build/type/engine/record/from_key_string.mjs
function FromStringKey(key, value) {
  return guard_exports.HasPropertyKey(key, "pattern") && (guard_exports.IsString(key.pattern) || key.pattern instanceof RegExp) ? CreateRecord(key.pattern.toString(), value) : CreateRecord(StringKey, value);
}

// node_modules/typebox/build/type/engine/record/from_key_template_literal.mjs
function FromTemplateKey(pattern, value) {
  const types = ParsePatternIntoTypes(pattern);
  const finite = IsTemplateLiteralFinite(types);
  const result = finite ? FromKey(EvaluateTemplateLiteral(pattern), value) : CreateRecord(pattern, value);
  return result;
}

// node_modules/typebox/build/type/engine/evaluate/flatten.mjs
function FlattenType(type) {
  const result = IsUnion(type) ? Flatten(type.anyOf) : [type];
  return result;
}
function Flatten(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => Flatten(right, [...result, ...FlattenType(left)]), () => result);
}

// node_modules/typebox/build/type/engine/record/from_key_union.mjs
function StringOrNumberCheck(types) {
  return types.some((type) => IsString4(type) || IsNumber4(type) || IsInteger3(type));
}
function TryBuildRecord(types, value) {
  return guard_exports.IsEqual(StringOrNumberCheck(types), true) ? CreateRecord(StringKey, value) : void 0;
}
function CreateProperties(types, value) {
  return types.reduce((result, left) => {
    return IsLiteral(left) && (guard_exports.IsString(left.const) || guard_exports.IsNumber(left.const)) ? { ...result, [left.const]: value } : result;
  }, {});
}
function CreateObject(types, value) {
  const properties = CreateProperties(types, value);
  const result = _Object_(properties);
  return result;
}
function FromUnionKey(types, value) {
  const flattened = Flatten(types);
  const record = TryBuildRecord(flattened, value);
  return IsSchema2(record) ? record : CreateObject(flattened, value);
}

// node_modules/typebox/build/type/engine/record/from_key.mjs
function FromKey(key, value) {
  const result = IsAny(key) ? FromAnyKey(value) : IsBoolean4(key) ? FromBooleanKey(value) : IsEnum2(key) ? FromEnumKey(key.enum, value) : IsInteger3(key) ? FromIntegerKey(key, value) : IsIntersect(key) ? FromIntersectKey(key.allOf, value) : IsLiteral(key) ? FromLiteralKey(key.const, value) : IsNumber4(key) ? FromNumberKey(key, value) : IsUnion(key) ? FromUnionKey(key.anyOf, value) : IsString4(key) ? FromStringKey(key, value) : IsTemplateLiteral(key) ? FromTemplateKey(key.pattern, value) : _Object_({});
  return result;
}

// node_modules/typebox/build/type/engine/record/instantiate.mjs
function RecordAction(key, value, options) {
  const result = CanInstantiate([key]) ? memory_exports.Update(FromKey(key, value), {}, options) : RecordDeferred(key, value, options);
  return result;
}
function RecordInstantiate(context, state2, key, value, options) {
  const instantiatedKey = InstantiateType(context, state2, key);
  const instantiatedValue = InstantiateType(context, state2, value);
  return RecordAction(instantiatedKey, instantiatedValue, options);
}

// node_modules/typebox/build/type/types/record.mjs
var IntegerKey = `^${IntegerPattern}$`;
var NumberKey = `^${NumberPattern}$`;
var StringKey = `^${StringPattern}$`;
function RecordDeferred(key, value, options = {}) {
  return Deferred("Record", [key, value], options);
}
function Record(key, value, options = {}) {
  return RecordAction(key, value, options);
}
function RecordFromPattern(pattern, value) {
  return CreateRecord(pattern, value);
}
function RecordPatternToType(pattern) {
  const result = guard_exports.IsEqual(pattern, StringKey) ? String2() : guard_exports.IsEqual(pattern, IntegerKey) ? Integer() : guard_exports.IsEqual(pattern, NumberKey) ? Number2() : TemplateLiteralDecodeUnsafe(pattern);
  return result;
}
function RecordPattern(type) {
  return guard_exports.Keys(type.patternProperties)[0];
}
function RecordKey(type) {
  const pattern = RecordPattern(type);
  const result = RecordPatternToType(pattern);
  return result;
}
function RecordValue(type) {
  return type.patternProperties[RecordPattern(type)];
}
function IsRecord(value) {
  return IsKind(value, "Record");
}

// node_modules/typebox/build/type/types/rest.mjs
function Rest(type) {
  return memory_exports.Create({ "~kind": "Rest" }, { type: "rest", items: type }, {});
}
function IsRest(value) {
  return IsKind(value, "Rest");
}

// node_modules/typebox/build/type/types/this.mjs
function This(options) {
  return memory_exports.Create({ ["~kind"]: "This" }, { $ref: "#" }, options);
}
function IsThis(value) {
  return IsKind(value, "This");
}

// node_modules/typebox/build/type/types/undefined.mjs
function Undefined(options) {
  return memory_exports.Create({ "~kind": "Undefined" }, { type: "undefined" }, options);
}
function IsUndefined3(value) {
  return IsKind(value, "Undefined");
}

// node_modules/typebox/build/type/types/void.mjs
function Void(options) {
  return memory_exports.Create({ "~kind": "Void" }, { type: "void" }, options);
}
function IsVoid(value) {
  return IsKind(value, "Void");
}

// node_modules/typebox/build/type/script/mapping.mjs
function IntrinsicOrCall(ref, parameters) {
  return guard_exports.IsEqual(ref, "Array") ? _Array_(parameters[0]) : guard_exports.IsEqual(ref, "Capitalize") ? CapitalizeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "ConstructorParameters") ? ConstructorParametersDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Evaluate") ? EvaluateDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Exclude") ? ExcludeDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Extract") ? ExtractDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Index") ? IndexDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "InstanceType") ? InstanceTypeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Lowercase") ? LowercaseDeferred(parameters[0]) : guard_exports.IsEqual(ref, "NonNullable") ? NonNullableDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Omit") ? OmitDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Parameters") ? ParametersDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Partial") ? PartialDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Pick") ? PickDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Readonly") ? ReadonlyObjectDeferred(parameters[0]) : guard_exports.IsEqual(ref, "KeyOf") ? KeyOfDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Record") ? RecordDeferred(parameters[0], parameters[1]) : guard_exports.IsEqual(ref, "Required") ? RequiredDeferred(parameters[0]) : guard_exports.IsEqual(ref, "ReturnType") ? ReturnTypeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Uncapitalize") ? UncapitalizeDeferred(parameters[0]) : guard_exports.IsEqual(ref, "Uppercase") ? UppercaseDeferred(parameters[0]) : CallConstruct(Ref2(ref), parameters);
}
function Unreachable2() {
  throw Error("Unreachable");
}
function DelimitedDecode(input, result = []) {
  return guard_exports.ShiftLeft(input, (left, right) => DelimitedDecode(right, [...result, left[1]]), () => result);
}
function Delimited(input) {
  return guard_exports.IsEqual(input.length, 3) ? [input[0], ...DelimitedDecode(input[1])] : [];
}
function GenericParameterExtendsEqualsMapping(input) {
  return Parameter(input[0], input[2], input[4]);
}
function GenericParameterExtendsMapping(input) {
  return Parameter(input[0], input[2], input[2]);
}
function GenericParameterEqualsMapping(input) {
  return Parameter(input[0], Unknown(), input[2]);
}
function GenericParameterIdentifierMapping(input) {
  return Parameter(input, Unknown(), Unknown());
}
function GenericParameterMapping(input) {
  return input;
}
function GenericParameterListMapping(input) {
  return Delimited(input);
}
function GenericParametersMapping(input) {
  return input[1];
}
function GenericCallArgumentListMapping(input) {
  return Delimited(input);
}
function GenericCallArgumentsMapping(input) {
  return input[1];
}
function GenericCallMapping(input) {
  return IntrinsicOrCall(input[0], input[1]);
}
function OptionalSemiColonMapping(input) {
  return null;
}
function KeywordStringMapping(input) {
  return String2();
}
function KeywordNumberMapping(input) {
  return Number2();
}
function KeywordBooleanMapping(input) {
  return Boolean2();
}
function KeywordUndefinedMapping(input) {
  return Undefined();
}
function KeywordNullMapping(input) {
  return Null();
}
function KeywordIntegerMapping(input) {
  return Integer();
}
function KeywordBigIntMapping(input) {
  return BigInt2();
}
function KeywordUnknownMapping(input) {
  return Unknown();
}
function KeywordAnyMapping(input) {
  return Any();
}
function KeywordObjectMapping(input) {
  return _Object_({});
}
function KeywordNeverMapping(input) {
  return Never();
}
function KeywordSymbolMapping(input) {
  return Symbol2();
}
function KeywordVoidMapping(input) {
  return Void();
}
function KeywordThisMapping(input) {
  return This();
}
function LiteralBigIntMapping(input) {
  return Literal(BigInt(input));
}
function LiteralBooleanMapping(input) {
  return Literal(guard_exports.IsEqual(input, "true"));
}
function LiteralNumberMapping(input) {
  return Literal(parseFloat(input));
}
function LiteralStringMapping(input) {
  return Literal(input);
}
function TemplateInterpolateMapping(input) {
  return input[1];
}
function TemplateSpanMapping(input) {
  return Literal(input);
}
function TemplateBodyMapping(input) {
  return guard_exports.IsEqual(input.length, 3) ? [input[0], input[1], ...input[2]] : [input[0]];
}
function TemplateLiteralTypesMapping(input) {
  return input[1];
}
function TemplateLiteralMapping(input) {
  return TemplateLiteralDeferred(input);
}
function DependentMapping(input) {
  return guard_exports.IsEqual(input.length, 6) ? Dependent(input[1], input[3], input[5]) : Dependent(input[1], input[3], Unknown());
}
function KeyOfMapping(input) {
  return input.length > 0;
}
function IndexArrayMapping(input) {
  return input.reduce((result, current) => {
    return guard_exports.IsEqual(current.length, 3) ? [...result, [current[1]]] : [...result, []];
  }, []);
}
function ExtendsMapping(input) {
  return guard_exports.IsEqual(input.length, 6) ? [input[1], input[3], input[5]] : [];
}
function BaseMapping(input) {
  return guard_exports.IsArray(input) && guard_exports.IsEqual(input.length, 3) ? input[1] : input;
}
function WithMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? input[1] : [];
}
function FactorIndexArray(Type2, indexArray) {
  return indexArray.reduce((result, left) => {
    const _left = left;
    return guard_exports.IsEqual(_left.length, 1) ? IndexDeferred(result, _left[0]) : guard_exports.IsEqual(_left.length, 0) ? _Array_(result) : Unreachable2();
  }, Type2);
}
function FactorExtends(type, extend) {
  return guard_exports.IsEqual(extend.length, 3) ? ConditionalDeferred(type, extend[0], extend[1], extend[2]) : type;
}
function FactorWith(type, withClause) {
  return guard_exports.IsArray(withClause) && guard_exports.IsEqual(withClause.length, 0) ? type : WithDeferred(type, withClause);
}
function FactorMapping(input) {
  const [keyOf, type, indexArray, extend, withClause] = input;
  return FactorWith(keyOf ? FactorExtends(KeyOfDeferred(FactorIndexArray(type, indexArray)), extend) : FactorExtends(FactorIndexArray(type, indexArray), extend), withClause);
}
function ExprBinaryMapping(left, rest) {
  return guard_exports.IsEqual(rest.length, 3) ? (() => {
    const [operator, right, next] = rest;
    const Schema = ExprBinaryMapping(right, next);
    if (guard_exports.IsEqual(operator, "&")) {
      return IsIntersect(Schema) ? Intersect([left, ...Schema.allOf]) : Intersect([left, Schema]);
    }
    if (guard_exports.IsEqual(operator, "|")) {
      return IsUnion(Schema) ? Union([left, ...Schema.anyOf]) : Union([left, Schema]);
    }
    Unreachable2();
  })() : left;
}
function ExprTermTailMapping(input) {
  return input;
}
function ExprTermMapping(input) {
  const [left, rest] = input;
  return ExprBinaryMapping(left, rest);
}
function ExprTailMapping(input) {
  return input;
}
function ExprMapping(input) {
  const [left, rest] = input;
  return ExprBinaryMapping(left, rest);
}
function ExprReadonlyMapping(input) {
  return AddImmutableDeferred(input[1]);
}
function ExprPipeMapping(input) {
  return input[1];
}
function GenericTypeMapping(input) {
  return Generic(input[0], input[2]);
}
function InferTypeMapping(input) {
  return guard_exports.IsEqual(input.length, 4) ? Infer(input[1], input[3]) : guard_exports.IsEqual(input.length, 2) ? Infer(input[1], Unknown()) : Unreachable2();
}
function TypeMapping(input) {
  return input;
}
function PropertyKeyNumberMapping(input) {
  return `${input}`;
}
function PropertyKeyIdentMapping(input) {
  return input;
}
function PropertyKeyQuotedMapping(input) {
  return input;
}
function PropertyKeyIndexMapping(input) {
  return IsInteger3(input[3]) ? IntegerKey : IsNumber4(input[3]) ? NumberKey : IsSymbol3(input[3]) ? StringKey : IsString4(input[3]) ? StringKey : Unreachable2();
}
function PropertyKeyMapping(input) {
  return input;
}
function ReadonlyMapping(input) {
  return input.length > 0;
}
function OptionalMapping(input) {
  return input.length > 0;
}
function PropertyMapping(input) {
  const [isReadonly, key, isOptional, _colon, type] = input;
  return {
    [key]: isReadonly && isOptional ? AddReadonlyDeferred(AddOptionalDeferred(type)) : isReadonly && !isOptional ? AddReadonlyDeferred(type) : !isReadonly && isOptional ? AddOptionalDeferred(type) : type
  };
}
function PropertyDelimiterMapping(input) {
  return input;
}
function PropertyListMapping(input) {
  return Delimited(input);
}
function PropertiesReduce(propertyList) {
  return propertyList.reduce((result, left) => {
    const isPatternProperties = guard_exports.HasPropertyKey(left, IntegerKey) || guard_exports.HasPropertyKey(left, NumberKey) || guard_exports.HasPropertyKey(left, StringKey);
    return isPatternProperties ? [result[0], memory_exports.Assign(result[1], left)] : [memory_exports.Assign(result[0], left), result[1]];
  }, [{}, {}]);
}
function PropertiesMapping(input) {
  return PropertiesReduce(input[1]);
}
function _Object_Mapping(input) {
  const [properties, patternProperties] = input;
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return _Object_(properties, options);
}
function ElementNamedMapping(input) {
  return guard_exports.IsEqual(input.length, 5) ? AddReadonlyDeferred(AddOptionalDeferred(input[4])) : guard_exports.IsEqual(input.length, 3) ? input[2] : guard_exports.IsEqual(input.length, 4) ? guard_exports.IsEqual(input[2], "readonly") ? AddReadonlyDeferred(input[3]) : AddOptionalDeferred(input[3]) : Unreachable2();
}
function ElementBaseMapping(input) {
  if (!guard_exports.IsArray(input) || !guard_exports.IsEqual(input.length, 3))
    return input;
  const [isReadonly, type, isOptional] = input;
  return isReadonly && isOptional ? AddReadonlyDeferred(AddOptionalDeferred(type)) : isReadonly && !isOptional ? AddReadonlyDeferred(type) : !isReadonly && isOptional ? AddOptionalDeferred(type) : type;
}
function ElementMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? Rest(input[1]) : guard_exports.IsEqual(input.length, 1) ? input[0] : Unreachable2();
}
function ElementListMapping(input) {
  return Delimited(input);
}
function _Tuple_Mapping(input) {
  return Tuple(input[1]);
}
function ParameterReadonlyOptionalMapping(input) {
  return AddReadonlyDeferred(AddOptionalDeferred(input[4]));
}
function ParameterReadonlyMapping(input) {
  return AddReadonlyDeferred(input[3]);
}
function ParameterOptionalMapping(input) {
  return AddOptionalDeferred(input[3]);
}
function ParameterTypeMapping(input) {
  return input[2];
}
function ParameterBaseMapping(input) {
  return input;
}
function ParameterMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? Rest(input[1]) : guard_exports.IsEqual(input.length, 1) ? input[0] : Unreachable2();
}
function ParameterListMapping(input) {
  return Delimited(input);
}
function _Function_Mapping(input) {
  return _Function_(input[1], input[4]);
}
function _Constructor_Mapping(input) {
  return Constructor(input[2], input[5]);
}
function ApplyReadonly(state2, type) {
  return guard_exports.IsEqual(state2, "remove") ? RemoveReadonlyDeferred(type) : guard_exports.IsEqual(state2, "add") ? AddReadonlyDeferred(type) : type;
}
function MappedReadonlyMapping(input) {
  return guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "-") ? "remove" : guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "+") ? "add" : guard_exports.IsEqual(input.length, 1) ? "add" : "none";
}
function ApplyOptional(state2, type) {
  return guard_exports.IsEqual(state2, "remove") ? RemoveOptionalDeferred(type) : guard_exports.IsEqual(state2, "add") ? AddOptionalDeferred(type) : type;
}
function MappedOptionalMapping(input) {
  return guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "-") ? "remove" : guard_exports.IsEqual(input.length, 2) && guard_exports.IsEqual(input[0], "+") ? "add" : guard_exports.IsEqual(input.length, 1) ? "add" : "none";
}
function MappedAsMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? [input[1]] : [];
}
function _Mapped_Mapping(input) {
  return guard_exports.IsArray(input[6]) && guard_exports.IsEqual(input[6].length, 1) ? MappedDeferred(Identifier(input[3]), input[5], input[6][0], ApplyReadonly(input[1], ApplyOptional(input[8], input[10]))) : MappedDeferred(Identifier(input[3]), input[5], Ref2(input[3]), ApplyReadonly(input[1], ApplyOptional(input[8], input[10])));
}
function ReferenceMapping(input) {
  return Ref2(input);
}
function WithBigIntMapping(input) {
  return BigInt(input);
}
function WithNumberMapping(input) {
  return parseFloat(input);
}
function WithBooleanMapping(input) {
  return guard_exports.IsEqual(input, "true");
}
function WithStringMapping(input) {
  return input;
}
function WithNullMapping(input) {
  return null;
}
function WithUndefinedMapping(input) {
  return void 0;
}
function WithPropertyMapping(input) {
  return { [input[0]]: input[2] };
}
function WithPropertyListMapping(input) {
  return Delimited(input);
}
function WithObjectMappingReduce(propertyList) {
  return propertyList.reduce((result, left) => {
    return memory_exports.Assign(result, left);
  }, {});
}
function WithObjectMapping(input) {
  return WithObjectMappingReduce(input[1]);
}
function WithElementListMapping(input) {
  return Delimited(input);
}
function WithArrayMapping(input) {
  return input[1];
}
function WithValueMapping(input) {
  return input;
}
function PatternBigIntMapping(input) {
  return BigInt2();
}
function PatternStringMapping(input) {
  return String2();
}
function PatternNumberMapping(input) {
  return Number2();
}
function PatternIntegerMapping(input) {
  return Integer();
}
function PatternNeverMapping(input) {
  return Never();
}
function PatternTextMapping(input) {
  return Literal(input);
}
function PatternBaseMapping(input) {
  return input;
}
function PatternGroupMapping(input) {
  return Union(input[1]);
}
function PatternUnionMapping(input) {
  return input.length === 3 ? [...input[0], ...input[2]] : input.length === 1 ? [...input[0]] : [];
}
function PatternTermMapping(input) {
  return [input[0], ...input[1]];
}
function PatternBodyMapping(input) {
  return input;
}
function PatternMapping(input) {
  return input[1];
}
function InterfaceDeclarationHeritageListMapping(input) {
  return Delimited(input);
}
function InterfaceDeclarationHeritageMapping(input) {
  return guard_exports.IsEqual(input.length, 2) ? input[1] : [];
}
function InterfaceDeclarationGenericMapping(input) {
  const parameters = input[2];
  const heritage = input[3];
  const [properties, patternProperties] = input[4];
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return { [input[1]]: Generic(parameters, InterfaceDeferred(heritage, properties, options)) };
}
function InterfaceDeclarationMapping(input) {
  const heritage = input[2];
  const [properties, patternProperties] = input[3];
  const options = guard_exports.IsEqual(guard_exports.Keys(patternProperties).length, 0) ? {} : { patternProperties };
  return { [input[1]]: InterfaceDeferred(heritage, properties, options) };
}
function TypeAliasDeclarationGenericMapping(input) {
  return { [input[1]]: Generic(input[2], input[4]) };
}
function TypeAliasDeclarationMapping(input) {
  return { [input[1]]: input[3] };
}
function ExportKeywordMapping(input) {
  return null;
}
function ModuleDeclarationDelimiterMapping(input) {
  return input;
}
function ModuleDeclarationListMapping(input) {
  return Delimited(input);
}
function ModuleDeclarationMapping(input) {
  return input[1];
}
function ModuleMapping(input) {
  const [moduleDeclaration, moduleDeclarationList] = [input[0], input[1]];
  return ModuleDeferred(memory_exports.Assign(moduleDeclaration, PropertiesReduce(moduleDeclarationList)[0]));
}
function ScriptMapping(input) {
  return input;
}

// node_modules/typebox/build/type/script/token/internal/match.mjs
function IsMatch(value) {
  return IsEqual(value.length, 2);
}
function Match3(input, ok2, fail) {
  return IsMatch(input) ? ok2(input[0], input[1]) : fail();
}

// node_modules/typebox/build/type/script/token/internal/take.mjs
function TakeVariant(variant, input) {
  return IsEqual(input.indexOf(variant), 0) ? [variant, input.slice(variant.length)] : [];
}
function Take(variants, input) {
  for (let i = 0; i < variants.length; i++) {
    const result = TakeVariant(variants[i], input);
    if (IsMatch(result))
      return result;
  }
  return [];
}

// node_modules/typebox/build/type/script/token/internal/char.mjs
function Range(start, end) {
  return Array.from({ length: end - start + 1 }, (_, i) => String.fromCharCode(start + i));
}
var Alpha = [
  ...Range(97, 122),
  // Lowercase
  ...Range(65, 90)
  // Uppercase
];
var Zero = "0";
var NonZero = Range(49, 57);
var Digit = [Zero, ...NonZero];
var WhiteSpace = " ";
var NewLine = "\n";
var UnderScore = "_";
var Dot = ".";
var DollarSign = "$";
var Hyphen = "-";

// node_modules/typebox/build/type/script/token/internal/trim.mjs
var LineComment = "//";
var OpenComment = "/*";
var CloseComment = "*/";
function DiscardMultilineComment(input) {
  const index3 = input.indexOf(CloseComment);
  const result = IsEqual(index3, -1) ? "" : input.slice(index3 + 2);
  return result;
}
function DiscardLineComment(input) {
  const index3 = input.indexOf(NewLine);
  const result = IsEqual(index3, -1) ? "" : input.slice(index3);
  return result;
}
function TrimStartUntilNewline(input) {
  return input.replace(/^[ \t\r\f\v]+/, "");
}
function TrimWhitespace(input) {
  const trimmed = TrimStartUntilNewline(input);
  return trimmed.startsWith(OpenComment) ? TrimWhitespace(DiscardMultilineComment(trimmed.slice(2))) : trimmed.startsWith(LineComment) ? TrimWhitespace(DiscardLineComment(trimmed.slice(2))) : trimmed;
}
function Trim(input) {
  const trimmed = input.trimStart();
  return trimmed.startsWith(OpenComment) ? Trim(DiscardMultilineComment(trimmed.slice(2))) : trimmed.startsWith(LineComment) ? Trim(DiscardLineComment(trimmed.slice(2))) : trimmed;
}

// node_modules/typebox/build/type/script/token/internal/optional.mjs
function Optional2(value, input) {
  return Match3(Take([value], input), (Optional4, Rest2) => [Optional4, Rest2], () => ["", input]);
}

// node_modules/typebox/build/type/script/token/internal/many.mjs
function IsDiscard(discard, input) {
  return discard.includes(input);
}
function Many(allowed, discard, input, result = "") {
  return Match3(Take(allowed, input), (Char, Rest2) => IsDiscard(discard, Char) ? Many(allowed, discard, Rest2, result) : Many(allowed, discard, Rest2, `${result}${Char}`), () => [result, input]);
}

// node_modules/typebox/build/type/script/token/unsigned_integer.mjs
function TakeNonZero(input) {
  return Take(NonZero, input);
}
var AllowedDigits = [...Digit, UnderScore];
function TakeDigits(input) {
  return Many(AllowedDigits, [UnderScore], input);
}
function TakeUnsignedInteger(input) {
  return Match3(Take([Zero], input), (Zero2, ZeroRest) => [Zero2, ZeroRest], () => Match3(
    TakeNonZero(input),
    (NonZero2, NonZeroRest) => Match3(TakeDigits(NonZeroRest), (Digits, DigitsRest) => [`${NonZero2}${Digits}`, DigitsRest], () => []),
    // fail: did not match Digits
    () => []
  ));
}
function UnsignedInteger(input) {
  return TakeUnsignedInteger(Trim(input));
}

// node_modules/typebox/build/type/script/token/integer.mjs
function TakeSign(input) {
  return Optional2(Hyphen, input);
}
function TakeSignedInteger(input) {
  return Match3(
    TakeSign(input),
    (Sign, SignRest) => Match3(UnsignedInteger(SignRest), (UnsignedInteger2, UnsignedIntegerRest) => [`${Sign}${UnsignedInteger2}`, UnsignedIntegerRest], () => []),
    // fail: did not match unsigned integer
    () => []
  );
}
function Integer2(input) {
  return TakeSignedInteger(Trim(input));
}

// node_modules/typebox/build/type/script/token/bigint.mjs
function TakeBigInt(input) {
  return Match3(
    Integer2(input),
    (Integer3, IntegerRest) => Match3(Take(["n"], IntegerRest), (_N, NRest) => [`${Integer3}`, NRest], () => []),
    // fail: did not match 'n'
    () => []
  );
}
function BigInt3(input) {
  return TakeBigInt(input);
}

// node_modules/typebox/build/type/script/token/const.mjs
function TakeConst(const_, input) {
  return Take([const_], input);
}
function Const(const_, input) {
  return IsEqual(const_, "") ? ["", input] : const_.startsWith(NewLine) ? TakeConst(const_, TrimWhitespace(input)) : const_.startsWith(WhiteSpace) ? TakeConst(const_, input) : TakeConst(const_, Trim(input));
}

// node_modules/typebox/build/type/script/token/ident.mjs
var Initial = [...Alpha, UnderScore, DollarSign];
function TakeInitial(input) {
  return Take(Initial, input);
}
var Remaining = [...Initial, ...Digit];
function TakeRemaining(input, result = "") {
  return Match3(Take(Remaining, input), (Remaining2, RemainingRest) => TakeRemaining(RemainingRest, `${result}${Remaining2}`), () => [result, input]);
}
function TakeIdent(input) {
  return Match3(
    TakeInitial(input),
    (Initial2, InitialRest) => Match3(TakeRemaining(InitialRest), (Remaining2, RemainingRest) => [`${Initial2}${Remaining2}`, RemainingRest], () => []),
    // fail: did not match Remaining
    () => []
  );
}
function Ident(input) {
  return TakeIdent(Trim(input));
}

// node_modules/typebox/build/type/script/token/unsigned_number.mjs
var AllowedDigits2 = [...Digit, UnderScore];
function IsLeadingDot(input) {
  return IsMatch(Take([Dot], input));
}
function TakeFractional(input) {
  return Match3(Many(AllowedDigits2, [UnderScore], input), (Digits, DigitsRest) => IsEqual(Digits, "") ? [] : [Digits, DigitsRest], () => []);
}
function LeadingDot(input) {
  return Match3(
    Take([Dot], input),
    (Dot2, DotRest) => Match3(TakeFractional(DotRest), (Fractional, FractionalRest) => [`0${Dot2}${Fractional}`, FractionalRest], () => []),
    // fail: did not match Fractional
    () => []
  );
}
function LeadingInteger(input) {
  return Match3(
    UnsignedInteger(input),
    (Integer3, IntegerRest) => Match3(
      Take([Dot], IntegerRest),
      (Dot2, DotRest) => Match3(TakeFractional(DotRest), (Fractional, FractionalRest) => [`${Integer3}${Dot2}${Fractional}`, FractionalRest], () => [`${Integer3}`, DotRest]),
      // fail: did not match Fractional, use Integer
      () => [`${Integer3}`, IntegerRest]
    ),
    // fail: did not match Dot, use Integer
    () => []
  );
}
function TakeUnsignedNumber(input) {
  return IsLeadingDot(input) ? LeadingDot(input) : LeadingInteger(input);
}
function UnsignedNumber(input) {
  return TakeUnsignedNumber(Trim(input));
}

// node_modules/typebox/build/type/script/token/number.mjs
function TakeSign2(input) {
  return Optional2(Hyphen, input);
}
function TakeSignedNumber(input) {
  return Match3(
    TakeSign2(input),
    (Sign, SignRest) => Match3(UnsignedNumber(SignRest), (UnsignedInteger2, UnsignedIntegerRest) => [`${Sign}${UnsignedInteger2}`, UnsignedIntegerRest], () => []),
    // fail: did not match unsigned integer
    () => []
  );
}
function Number3(input) {
  return TakeSignedNumber(Trim(input));
}

// node_modules/typebox/build/type/script/token/until.mjs
function TakeOne(input) {
  const result = IsEqual(input, "") ? [] : [input.slice(0, 1), input.slice(1)];
  return result;
}
function IsInputMatchSentinal(end, input) {
  return ShiftLeft(end, (left, right) => input.startsWith(left) ? true : IsInputMatchSentinal(right, input), () => false);
}
function Until(end, input, result = "") {
  return Match3(
    TakeOne(input),
    (One, Rest2) => IsInputMatchSentinal(end, input) ? [result, input] : Until(end, Rest2, `${result}${One}`),
    () => []
  );
}

// node_modules/typebox/build/type/script/token/span.mjs
function MultiLine(start, end, input) {
  return Match3(
    Take([start], input),
    (_, Rest2) => Match3(
      Until([end], Rest2),
      (Until2, UntilRest) => Match3(Take([end], UntilRest), (_2, Rest3) => [`${Until2}`, Rest3], () => []),
      // fail: did not match End
      () => []
    ),
    // fail: did not match Until
    () => []
  );
}
function SingleLine(start, end, input) {
  return Match3(
    Take([start], input),
    (_, Rest2) => Match3(
      Until([NewLine, end], Rest2),
      (Until2, UntilRest) => Match3(Take([end], UntilRest), (_2, EndRest) => [`${Until2}`, EndRest], () => []),
      // fail: did not match End
      () => []
    ),
    // fail: did not match Until
    () => []
  );
}
function Span(start, end, multiLine, input) {
  return multiLine ? MultiLine(start, end, Trim(input)) : SingleLine(start, end, Trim(input));
}

// node_modules/typebox/build/type/script/token/string.mjs
function TakeInitial2(quotes, input) {
  return Take(quotes, input);
}
function TakeSpan(quote, input) {
  return Span(quote, quote, false, input);
}
function TakeString(quotes, input) {
  return Match3(TakeInitial2(quotes, input), (Initial2, InitialRest) => TakeSpan(Initial2, `${Initial2}${InitialRest}`), () => []);
}
function String3(quotes, input) {
  return TakeString(quotes, Trim(input));
}

// node_modules/typebox/build/type/script/token/until_1.mjs
function Until_1(end, input) {
  return Match3(Until(end, input), (Until2, UntilRest) => IsEqual(Until2, "") ? [] : [Until2, UntilRest], () => []);
}

// node_modules/typebox/build/type/script/parser.mjs
var If2 = (result, left, right = () => []) => result.length === 2 ? left(result) : right();
var GenericParameterExtendsEquals = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const("extends", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => If2(Const("=", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [GenericParameterExtendsEqualsMapping(_0), input2]);
var GenericParameterExtends = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const("extends", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParameterExtendsMapping(_0), input2]);
var GenericParameterEquals = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const("=", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParameterEqualsMapping(_0), input2]);
var GenericParameterIdentifier = (input) => If2(Ident(input), ([_0, input2]) => [GenericParameterIdentifierMapping(_0), input2]);
var GenericParameter = (input) => If2(If2(GenericParameterExtendsEquals(input), ([_0, input2]) => [_0, input2], () => If2(GenericParameterExtends(input), ([_0, input2]) => [_0, input2], () => If2(GenericParameterEquals(input), ([_0, input2]) => [_0, input2], () => If2(GenericParameterIdentifier(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [GenericParameterMapping(_0), input2]);
var GenericParameterList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(GenericParameter(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => GenericParameterList_0(input2, [...result, _0]), () => [result, input]);
var GenericParameterList = (input) => If2(If2(If2(GenericParameter(input), ([_0, input2]) => If2(GenericParameterList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [GenericParameterListMapping(_0), input2]);
var GenericParameters = (input) => If2(If2(Const("<", input), ([_0, input2]) => If2(GenericParameterList(input2), ([_1, input3]) => If2(Const(">", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericParametersMapping(_0), input2]);
var GenericCallArgumentList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => GenericCallArgumentList_0(input2, [...result, _0]), () => [result, input]);
var GenericCallArgumentList = (input) => If2(If2(If2(Type(input), ([_0, input2]) => If2(GenericCallArgumentList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [GenericCallArgumentListMapping(_0), input2]);
var GenericCallArguments = (input) => If2(If2(Const("<", input), ([_0, input2]) => If2(GenericCallArgumentList(input2), ([_1, input3]) => If2(Const(">", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericCallArgumentsMapping(_0), input2]);
var GenericCall = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(GenericCallArguments(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [GenericCallMapping(_0), input2]);
var OptionalSemiColon = (input) => If2(If2(If2(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [OptionalSemiColonMapping(_0), input2]);
var KeywordString = (input) => If2(Const("string", input), ([_0, input2]) => [KeywordStringMapping(_0), input2]);
var KeywordNumber = (input) => If2(Const("number", input), ([_0, input2]) => [KeywordNumberMapping(_0), input2]);
var KeywordBoolean = (input) => If2(Const("boolean", input), ([_0, input2]) => [KeywordBooleanMapping(_0), input2]);
var KeywordUndefined = (input) => If2(Const("undefined", input), ([_0, input2]) => [KeywordUndefinedMapping(_0), input2]);
var KeywordNull = (input) => If2(Const("null", input), ([_0, input2]) => [KeywordNullMapping(_0), input2]);
var KeywordInteger = (input) => If2(Const("integer", input), ([_0, input2]) => [KeywordIntegerMapping(_0), input2]);
var KeywordBigInt = (input) => If2(Const("bigint", input), ([_0, input2]) => [KeywordBigIntMapping(_0), input2]);
var KeywordUnknown = (input) => If2(Const("unknown", input), ([_0, input2]) => [KeywordUnknownMapping(_0), input2]);
var KeywordAny = (input) => If2(Const("any", input), ([_0, input2]) => [KeywordAnyMapping(_0), input2]);
var KeywordObject = (input) => If2(Const("object", input), ([_0, input2]) => [KeywordObjectMapping(_0), input2]);
var KeywordNever = (input) => If2(Const("never", input), ([_0, input2]) => [KeywordNeverMapping(_0), input2]);
var KeywordSymbol = (input) => If2(Const("symbol", input), ([_0, input2]) => [KeywordSymbolMapping(_0), input2]);
var KeywordVoid = (input) => If2(Const("void", input), ([_0, input2]) => [KeywordVoidMapping(_0), input2]);
var KeywordThis = (input) => If2(Const("this", input), ([_0, input2]) => [KeywordThisMapping(_0), input2]);
var TemplateInterpolate = (input) => If2(If2(Const("${", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [TemplateInterpolateMapping(_0), input2]);
var TemplateSpan = (input) => If2(Until(["${", "`"], input), ([_0, input2]) => [TemplateSpanMapping(_0), input2]);
var TemplateBody = (input) => If2(If2(If2(TemplateSpan(input), ([_0, input2]) => If2(TemplateInterpolate(input2), ([_1, input3]) => If2(TemplateBody(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2(If2(TemplateSpan(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2(If2(TemplateSpan(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [TemplateBodyMapping(_0), input2]);
var TemplateLiteralTypes = (input) => If2(If2(Const("`", input), ([_0, input2]) => If2(TemplateBody(input2), ([_1, input3]) => If2(Const("`", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [TemplateLiteralTypesMapping(_0), input2]);
var TemplateLiteral = (input) => If2(TemplateLiteralTypes(input), ([_0, input2]) => [TemplateLiteralMapping(_0), input2]);
var Dependent2 = (input) => If2(If2(If2(Const("if", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const("then", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => If2(Const("else", input5), ([_4, input6]) => If2(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_0, input2], () => If2(If2(Const("if", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const("then", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [DependentMapping(_0), input2]);
var LiteralBigInt = (input) => If2(BigInt3(input), ([_0, input2]) => [LiteralBigIntMapping(_0), input2]);
var LiteralBoolean = (input) => If2(If2(Const("true", input), ([_0, input2]) => [_0, input2], () => If2(Const("false", input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [LiteralBooleanMapping(_0), input2]);
var LiteralNumber = (input) => If2(Number3(input), ([_0, input2]) => [LiteralNumberMapping(_0), input2]);
var LiteralString = (input) => If2(String3(["'", '"'], input), ([_0, input2]) => [LiteralStringMapping(_0), input2]);
var KeyOf = (input) => If2(If2(If2(Const("keyof", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [KeyOfMapping(_0), input2]);
var IndexArray_0 = (input, result = []) => If2(If2(If2(Const("[", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2(If2(Const("[", input), ([_0, input2]) => If2(Const("]", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => IndexArray_0(input2, [...result, _0]), () => [result, input]);
var IndexArray = (input) => If2(IndexArray_0(input), ([_0, input2]) => [IndexArrayMapping(_0), input2]);
var Extends2 = (input) => If2(If2(If2(Const("extends", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const("?", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => If2(Const(":", input5), ([_4, input6]) => If2(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExtendsMapping(_0), input2]);
var Base2 = (input) => If2(If2(If2(Const("(", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Const(")", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2(KeywordString(input), ([_0, input2]) => [_0, input2], () => If2(KeywordNumber(input), ([_0, input2]) => [_0, input2], () => If2(KeywordBoolean(input), ([_0, input2]) => [_0, input2], () => If2(KeywordUndefined(input), ([_0, input2]) => [_0, input2], () => If2(KeywordNull(input), ([_0, input2]) => [_0, input2], () => If2(KeywordInteger(input), ([_0, input2]) => [_0, input2], () => If2(KeywordBigInt(input), ([_0, input2]) => [_0, input2], () => If2(KeywordUnknown(input), ([_0, input2]) => [_0, input2], () => If2(KeywordAny(input), ([_0, input2]) => [_0, input2], () => If2(KeywordObject(input), ([_0, input2]) => [_0, input2], () => If2(KeywordNever(input), ([_0, input2]) => [_0, input2], () => If2(KeywordSymbol(input), ([_0, input2]) => [_0, input2], () => If2(KeywordVoid(input), ([_0, input2]) => [_0, input2], () => If2(KeywordThis(input), ([_0, input2]) => [_0, input2], () => If2(LiteralBigInt(input), ([_0, input2]) => [_0, input2], () => If2(LiteralBoolean(input), ([_0, input2]) => [_0, input2], () => If2(LiteralNumber(input), ([_0, input2]) => [_0, input2], () => If2(LiteralString(input), ([_0, input2]) => [_0, input2], () => If2(TemplateLiteral(input), ([_0, input2]) => [_0, input2], () => If2(Dependent2(input), ([_0, input2]) => [_0, input2], () => If2(_Object_2(input), ([_0, input2]) => [_0, input2], () => If2(_Tuple_(input), ([_0, input2]) => [_0, input2], () => If2(_Constructor_(input), ([_0, input2]) => [_0, input2], () => If2(_Function_2(input), ([_0, input2]) => [_0, input2], () => If2(_Mapped_(input), ([_0, input2]) => [_0, input2], () => If2(GenericCall(input), ([_0, input2]) => [_0, input2], () => If2(Reference(input), ([_0, input2]) => [_0, input2], () => [])))))))))))))))))))))))))))), ([_0, input2]) => [BaseMapping(_0), input2]);
var With = (input) => If2(If2(If2(Const("with", input), ([_0, input2]) => If2(WithObject(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithMapping(_0), input2]);
var Factor = (input) => If2(If2(KeyOf(input), ([_0, input2]) => If2(Base2(input2), ([_1, input3]) => If2(IndexArray(input3), ([_2, input4]) => If2(Extends2(input4), ([_3, input5]) => If2(With(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [FactorMapping(_0), input2]);
var ExprTermTail = (input) => If2(If2(If2(Const("&", input), ([_0, input2]) => If2(Factor(input2), ([_1, input3]) => If2(ExprTermTail(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExprTermTailMapping(_0), input2]);
var ExprTerm = (input) => If2(If2(Factor(input), ([_0, input2]) => If2(ExprTermTail(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprTermMapping(_0), input2]);
var ExprTail = (input) => If2(If2(If2(Const("|", input), ([_0, input2]) => If2(ExprTerm(input2), ([_1, input3]) => If2(ExprTail(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExprTailMapping(_0), input2]);
var Expr = (input) => If2(If2(ExprTerm(input), ([_0, input2]) => If2(ExprTail(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprMapping(_0), input2]);
var ExprReadonly = (input) => If2(If2(Const("readonly", input), ([_0, input2]) => If2(Expr(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprReadonlyMapping(_0), input2]);
var ExprPipe = (input) => If2(If2(Const("|", input), ([_0, input2]) => If2(Expr(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ExprPipeMapping(_0), input2]);
var GenericType = (input) => If2(If2(GenericParameters(input), ([_0, input2]) => If2(Const("=", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [GenericTypeMapping(_0), input2]);
var InferType = (input) => If2(If2(If2(Const("infer", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(Const("extends", input3), ([_2, input4]) => If2(Expr(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If2(If2(Const("infer", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InferTypeMapping(_0), input2]);
var Type = (input) => If2(If2(InferType(input), ([_0, input2]) => [_0, input2], () => If2(ExprPipe(input), ([_0, input2]) => [_0, input2], () => If2(ExprReadonly(input), ([_0, input2]) => [_0, input2], () => If2(Expr(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [TypeMapping(_0), input2]);
var PropertyKeyNumber = (input) => If2(Number3(input), ([_0, input2]) => [PropertyKeyNumberMapping(_0), input2]);
var PropertyKeyIdent = (input) => If2(Ident(input), ([_0, input2]) => [PropertyKeyIdentMapping(_0), input2]);
var PropertyKeyQuoted = (input) => If2(String3(["'", '"'], input), ([_0, input2]) => [PropertyKeyQuotedMapping(_0), input2]);
var PropertyKeyIndex = (input) => If2(If2(Const("[", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(Const(":", input3), ([_2, input4]) => If2(If2(KeywordInteger(input4), ([_02, input5]) => [_02, input5], () => If2(KeywordNumber(input4), ([_02, input5]) => [_02, input5], () => If2(KeywordString(input4), ([_02, input5]) => [_02, input5], () => If2(KeywordSymbol(input4), ([_02, input5]) => [_02, input5], () => [])))), ([_3, input5]) => If2(Const("]", input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [PropertyKeyIndexMapping(_0), input2]);
var PropertyKey = (input) => If2(If2(PropertyKeyNumber(input), ([_0, input2]) => [_0, input2], () => If2(PropertyKeyIdent(input), ([_0, input2]) => [_0, input2], () => If2(PropertyKeyQuoted(input), ([_0, input2]) => [_0, input2], () => If2(PropertyKeyIndex(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [PropertyKeyMapping(_0), input2]);
var Readonly2 = (input) => If2(If2(If2(Const("readonly", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ReadonlyMapping(_0), input2]);
var Optional3 = (input) => If2(If2(If2(Const("?", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [OptionalMapping(_0), input2]);
var Property = (input) => If2(If2(Readonly2(input), ([_0, input2]) => If2(PropertyKey(input2), ([_1, input3]) => If2(Optional3(input3), ([_2, input4]) => If2(Const(":", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [PropertyMapping(_0), input2]);
var PropertyDelimiter = (input) => If2(If2(If2(Const(",", input), ([_0, input2]) => If2(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const(";", input), ([_0, input2]) => If2(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const(",", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2(If2(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2(If2(Const("\n", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))))), ([_0, input2]) => [PropertyDelimiterMapping(_0), input2]);
var PropertyList_0 = (input, result = []) => If2(If2(PropertyDelimiter(input), ([_0, input2]) => If2(Property(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => PropertyList_0(input2, [...result, _0]), () => [result, input]);
var PropertyList = (input) => If2(If2(If2(Property(input), ([_0, input2]) => If2(PropertyList_0(input2), ([_1, input3]) => If2(If2(PropertyDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [PropertyListMapping(_0), input2]);
var Properties = (input) => If2(If2(Const("{", input), ([_0, input2]) => If2(PropertyList(input2), ([_1, input3]) => If2(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PropertiesMapping(_0), input2]);
var _Object_2 = (input) => If2(Properties(input), ([_0, input2]) => [_Object_Mapping(_0), input2]);
var ElementNamed = (input) => If2(If2(If2(Ident(input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => If2(Const(":", input3), ([_2, input4]) => If2(Const("readonly", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [_0, input2], () => If2(If2(Ident(input), ([_0, input2]) => If2(Const(":", input2), ([_1, input3]) => If2(Const("readonly", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If2(If2(Ident(input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => If2(Const(":", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [_0, input2], () => If2(If2(Ident(input), ([_0, input2]) => If2(Const(":", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [ElementNamedMapping(_0), input2]);
var ElementBase = (input) => If2(If2(ElementNamed(input), ([_0, input2]) => [_0, input2], () => If2(If2(Readonly2(input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => If2(Optional3(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementBaseMapping(_0), input2]);
var Element = (input) => If2(If2(If2(Const("...", input), ([_0, input2]) => If2(ElementBase(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(ElementBase(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementMapping(_0), input2]);
var ElementList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(Element(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ElementList_0(input2, [...result, _0]), () => [result, input]);
var ElementList = (input) => If2(If2(If2(Element(input), ([_0, input2]) => If2(ElementList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ElementListMapping(_0), input2]);
var _Tuple_ = (input) => If2(If2(Const("[", input), ([_0, input2]) => If2(ElementList(input2), ([_1, input3]) => If2(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_Tuple_Mapping(_0), input2]);
var ParameterReadonlyOptional = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => If2(Const(":", input3), ([_2, input4]) => If2(Const("readonly", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [ParameterReadonlyOptionalMapping(_0), input2]);
var ParameterReadonly = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const(":", input2), ([_1, input3]) => If2(Const("readonly", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [ParameterReadonlyMapping(_0), input2]);
var ParameterOptional = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => If2(Const(":", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [ParameterOptionalMapping(_0), input2]);
var ParameterType = (input) => If2(If2(Ident(input), ([_0, input2]) => If2(Const(":", input2), ([_1, input3]) => If2(Type(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [ParameterTypeMapping(_0), input2]);
var ParameterBase = (input) => If2(If2(ParameterReadonlyOptional(input), ([_0, input2]) => [_0, input2], () => If2(ParameterReadonly(input), ([_0, input2]) => [_0, input2], () => If2(ParameterOptional(input), ([_0, input2]) => [_0, input2], () => If2(ParameterType(input), ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [ParameterBaseMapping(_0), input2]);
var Parameter2 = (input) => If2(If2(If2(Const("...", input), ([_0, input2]) => If2(ParameterBase(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(ParameterBase(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ParameterMapping(_0), input2]);
var ParameterList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(Parameter2(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ParameterList_0(input2, [...result, _0]), () => [result, input]);
var ParameterList = (input) => If2(If2(If2(Parameter2(input), ([_0, input2]) => If2(ParameterList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ParameterListMapping(_0), input2]);
var _Function_2 = (input) => If2(If2(Const("(", input), ([_0, input2]) => If2(ParameterList(input2), ([_1, input3]) => If2(Const(")", input3), ([_2, input4]) => If2(Const("=>", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [_Function_Mapping(_0), input2]);
var _Constructor_ = (input) => If2(If2(Const("new", input), ([_0, input2]) => If2(Const("(", input2), ([_1, input3]) => If2(ParameterList(input3), ([_2, input4]) => If2(Const(")", input4), ([_3, input5]) => If2(Const("=>", input5), ([_4, input6]) => If2(Type(input6), ([_5, input7]) => [[_0, _1, _2, _3, _4, _5], input7])))))), ([_0, input2]) => [_Constructor_Mapping(_0), input2]);
var MappedReadonly = (input) => If2(If2(If2(Const("+", input), ([_0, input2]) => If2(Const("readonly", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const("-", input), ([_0, input2]) => If2(Const("readonly", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const("readonly", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [MappedReadonlyMapping(_0), input2]);
var MappedOptional = (input) => If2(If2(If2(Const("+", input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const("-", input), ([_0, input2]) => If2(Const("?", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const("?", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])))), ([_0, input2]) => [MappedOptionalMapping(_0), input2]);
var MappedAs = (input) => If2(If2(If2(Const("as", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [MappedAsMapping(_0), input2]);
var _Mapped_ = (input) => If2(If2(Const("{", input), ([_0, input2]) => If2(MappedReadonly(input2), ([_1, input3]) => If2(Const("[", input3), ([_2, input4]) => If2(Ident(input4), ([_3, input5]) => If2(Const("in", input5), ([_4, input6]) => If2(Type(input6), ([_5, input7]) => If2(MappedAs(input7), ([_6, input8]) => If2(Const("]", input8), ([_7, input9]) => If2(MappedOptional(input9), ([_8, input10]) => If2(Const(":", input10), ([_9, input11]) => If2(Type(input11), ([_10, input12]) => If2(OptionalSemiColon(input12), ([_11, input13]) => If2(Const("}", input13), ([_12, input14]) => [[_0, _1, _2, _3, _4, _5, _6, _7, _8, _9, _10, _11, _12], input14]))))))))))))), ([_0, input2]) => [_Mapped_Mapping(_0), input2]);
var Reference = (input) => If2(Ident(input), ([_0, input2]) => [ReferenceMapping(_0), input2]);
var WithBigInt = (input) => If2(BigInt3(input), ([_0, input2]) => [WithBigIntMapping(_0), input2]);
var WithNumber = (input) => If2(Number3(input), ([_0, input2]) => [WithNumberMapping(_0), input2]);
var WithBoolean = (input) => If2(If2(Const("true", input), ([_0, input2]) => [_0, input2], () => If2(Const("false", input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithBooleanMapping(_0), input2]);
var WithString = (input) => If2(String3(['"', "'"], input), ([_0, input2]) => [WithStringMapping(_0), input2]);
var WithNull = (input) => If2(Const("null", input), ([_0, input2]) => [WithNullMapping(_0), input2]);
var WithUndefined = (input) => If2(Const("undefined", input), ([_0, input2]) => [WithUndefinedMapping(_0), input2]);
var WithProperty = (input) => If2(If2(PropertyKey(input), ([_0, input2]) => If2(Const(":", input2), ([_1, input3]) => If2(WithValue(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithPropertyMapping(_0), input2]);
var WithPropertyList_0 = (input, result = []) => If2(If2(PropertyDelimiter(input), ([_0, input2]) => If2(WithProperty(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => WithPropertyList_0(input2, [...result, _0]), () => [result, input]);
var WithPropertyList = (input) => If2(If2(If2(WithProperty(input), ([_0, input2]) => If2(WithPropertyList_0(input2), ([_1, input3]) => If2(If2(PropertyDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithPropertyListMapping(_0), input2]);
var WithObject = (input) => If2(If2(Const("{", input), ([_0, input2]) => If2(WithPropertyList(input2), ([_1, input3]) => If2(Const("}", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithObjectMapping(_0), input2]);
var WithElementList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(WithValue(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => WithElementList_0(input2, [...result, _0]), () => [result, input]);
var WithElementList = (input) => If2(If2(If2(WithValue(input), ([_0, input2]) => If2(WithElementList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [WithElementListMapping(_0), input2]);
var WithArray = (input) => If2(If2(Const("[", input), ([_0, input2]) => If2(WithElementList(input2), ([_1, input3]) => If2(Const("]", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [WithArrayMapping(_0), input2]);
var WithValue = (input) => If2(If2(WithBigInt(input), ([_0, input2]) => [_0, input2], () => If2(WithNumber(input), ([_0, input2]) => [_0, input2], () => If2(WithBoolean(input), ([_0, input2]) => [_0, input2], () => If2(WithString(input), ([_0, input2]) => [_0, input2], () => If2(WithNull(input), ([_0, input2]) => [_0, input2], () => If2(WithUndefined(input), ([_0, input2]) => [_0, input2], () => If2(WithObject(input), ([_0, input2]) => [_0, input2], () => If2(WithArray(input), ([_0, input2]) => [_0, input2], () => [])))))))), ([_0, input2]) => [WithValueMapping(_0), input2]);
var PatternBigInt = (input) => If2(Const("-?(?:0|[1-9][0-9]*)n", input), ([_0, input2]) => [PatternBigIntMapping(_0), input2]);
var PatternString = (input) => If2(Const(".*", input), ([_0, input2]) => [PatternStringMapping(_0), input2]);
var PatternNumber = (input) => If2(Const("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?", input), ([_0, input2]) => [PatternNumberMapping(_0), input2]);
var PatternInteger = (input) => If2(Const("-?(?:0|[1-9][0-9]*)", input), ([_0, input2]) => [PatternIntegerMapping(_0), input2]);
var PatternNever = (input) => If2(Const("(?!)", input), ([_0, input2]) => [PatternNeverMapping(_0), input2]);
var PatternText = (input) => If2(Until_1(["-?(?:0|[1-9][0-9]*)n", ".*", "-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?", "-?(?:0|[1-9][0-9]*)", "(?!)", "(", ")", "$", "|"], input), ([_0, input2]) => [PatternTextMapping(_0), input2]);
var PatternBase = (input) => If2(If2(PatternBigInt(input), ([_0, input2]) => [_0, input2], () => If2(PatternString(input), ([_0, input2]) => [_0, input2], () => If2(PatternNumber(input), ([_0, input2]) => [_0, input2], () => If2(PatternInteger(input), ([_0, input2]) => [_0, input2], () => If2(PatternNever(input), ([_0, input2]) => [_0, input2], () => If2(PatternGroup(input), ([_0, input2]) => [_0, input2], () => If2(PatternText(input), ([_0, input2]) => [_0, input2], () => []))))))), ([_0, input2]) => [PatternBaseMapping(_0), input2]);
var PatternGroup = (input) => If2(If2(Const("(", input), ([_0, input2]) => If2(PatternBody(input2), ([_1, input3]) => If2(Const(")", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PatternGroupMapping(_0), input2]);
var PatternUnion = (input) => If2(If2(If2(PatternTerm(input), ([_0, input2]) => If2(Const("|", input2), ([_1, input3]) => If2(PatternUnion(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2(If2(PatternTerm(input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [PatternUnionMapping(_0), input2]);
var PatternTerm = (input) => If2(If2(PatternBase(input), ([_0, input2]) => If2(PatternBody(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [PatternTermMapping(_0), input2]);
var PatternBody = (input) => If2(If2(PatternUnion(input), ([_0, input2]) => [_0, input2], () => If2(PatternTerm(input), ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [PatternBodyMapping(_0), input2]);
var Pattern = (input) => If2(If2(Const("^", input), ([_0, input2]) => If2(PatternBody(input2), ([_1, input3]) => If2(Const("$", input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [PatternMapping(_0), input2]);
var InterfaceDeclarationHeritageList_0 = (input, result = []) => If2(If2(Const(",", input), ([_0, input2]) => If2(Type(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => InterfaceDeclarationHeritageList_0(input2, [...result, _0]), () => [result, input]);
var InterfaceDeclarationHeritageList = (input) => If2(If2(If2(Type(input), ([_0, input2]) => If2(InterfaceDeclarationHeritageList_0(input2), ([_1, input3]) => If2(If2(Const(",", input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InterfaceDeclarationHeritageListMapping(_0), input2]);
var InterfaceDeclarationHeritage = (input) => If2(If2(If2(Const("extends", input), ([_0, input2]) => If2(InterfaceDeclarationHeritageList(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [InterfaceDeclarationHeritageMapping(_0), input2]);
var InterfaceDeclarationGeneric = (input) => If2(If2(Const("interface", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(GenericParameters(input3), ([_2, input4]) => If2(InterfaceDeclarationHeritage(input4), ([_3, input5]) => If2(Properties(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [InterfaceDeclarationGenericMapping(_0), input2]);
var InterfaceDeclaration = (input) => If2(If2(Const("interface", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(InterfaceDeclarationHeritage(input3), ([_2, input4]) => If2(Properties(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [InterfaceDeclarationMapping(_0), input2]);
var TypeAliasDeclarationGeneric = (input) => If2(If2(Const("type", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(GenericParameters(input3), ([_2, input4]) => If2(Const("=", input4), ([_3, input5]) => If2(Type(input5), ([_4, input6]) => [[_0, _1, _2, _3, _4], input6]))))), ([_0, input2]) => [TypeAliasDeclarationGenericMapping(_0), input2]);
var TypeAliasDeclaration = (input) => If2(If2(Const("type", input), ([_0, input2]) => If2(Ident(input2), ([_1, input3]) => If2(Const("=", input3), ([_2, input4]) => If2(Type(input4), ([_3, input5]) => [[_0, _1, _2, _3], input5])))), ([_0, input2]) => [TypeAliasDeclarationMapping(_0), input2]);
var ExportKeyword = (input) => If2(If2(If2(Const("export", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ExportKeywordMapping(_0), input2]);
var ModuleDeclarationDelimiter = (input) => If2(If2(If2(Const(";", input), ([_0, input2]) => If2(Const("\n", input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [_0, input2], () => If2(If2(Const(";", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => If2(If2(Const("\n", input), ([_0, input2]) => [[_0], input2]), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [ModuleDeclarationDelimiterMapping(_0), input2]);
var ModuleDeclarationList_0 = (input, result = []) => If2(If2(ModuleDeclarationDelimiter(input), ([_0, input2]) => If2(ModuleDeclaration(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => ModuleDeclarationList_0(input2, [...result, _0]), () => [result, input]);
var ModuleDeclarationList = (input) => If2(If2(If2(ModuleDeclaration(input), ([_0, input2]) => If2(ModuleDeclarationList_0(input2), ([_1, input3]) => If2(If2(ModuleDeclarationDelimiter(input3), ([_02, input4]) => [[_02], input4], () => [[], input3]), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [_0, input2], () => If2([[], input], ([_0, input2]) => [_0, input2], () => [])), ([_0, input2]) => [ModuleDeclarationListMapping(_0), input2]);
var ModuleDeclaration = (input) => If2(If2(ExportKeyword(input), ([_0, input2]) => If2(If2(InterfaceDeclarationGeneric(input2), ([_02, input3]) => [_02, input3], () => If2(InterfaceDeclaration(input2), ([_02, input3]) => [_02, input3], () => If2(TypeAliasDeclarationGeneric(input2), ([_02, input3]) => [_02, input3], () => If2(TypeAliasDeclaration(input2), ([_02, input3]) => [_02, input3], () => [])))), ([_1, input3]) => If2(OptionalSemiColon(input3), ([_2, input4]) => [[_0, _1, _2], input4]))), ([_0, input2]) => [ModuleDeclarationMapping(_0), input2]);
var Module = (input) => If2(If2(ModuleDeclaration(input), ([_0, input2]) => If2(ModuleDeclarationList(input2), ([_1, input3]) => [[_0, _1], input3])), ([_0, input2]) => [ModuleMapping(_0), input2]);
var Script = (input) => If2(If2(Module(input), ([_0, input2]) => [_0, input2], () => If2(GenericType(input), ([_0, input2]) => [_0, input2], () => If2(Type(input), ([_0, input2]) => [_0, input2], () => []))), ([_0, input2]) => [ScriptMapping(_0), input2]);

// node_modules/typebox/build/type/engine/patterns/template.mjs
function ParseTemplateIntoTypes(template) {
  const parsed = TemplateLiteralTypes(`\`${template}\``);
  const result = guard_exports.IsEqual(parsed.length, 2) ? parsed[0] : Unreachable();
  return result;
}

// node_modules/typebox/build/type/engine/template_literal/encode.mjs
function JoinString(input) {
  return input.join("|");
}
function UnwrapTemplateLiteralPattern(pattern) {
  return pattern.slice(1, pattern.length - 1);
}
function EncodeLiteral(value, right, pattern) {
  return EncodeTypes(right, `${pattern}${value}`);
}
function EncodeBigInt(right, pattern) {
  return EncodeTypes(right, `${pattern}${BigIntPattern}`);
}
function EncodeInteger(right, pattern) {
  return EncodeTypes(right, `${pattern}${IntegerPattern}`);
}
function EncodeNumber(right, pattern) {
  return EncodeTypes(right, `${pattern}${NumberPattern}`);
}
function EncodeBoolean(right, pattern) {
  return EncodeType(Union([Literal("false"), Literal("true")]), right, pattern);
}
function EncodeString(right, pattern) {
  return EncodeTypes(right, `${pattern}${StringPattern}`);
}
function EncodeTemplateLiteral(templatePattern, right, pattern) {
  return EncodeTypes(right, `${pattern}${UnwrapTemplateLiteralPattern(templatePattern)}`);
}
function EncodeTemplateLiteralDeferred(types, right, pattern) {
  const templateLiteral = TemplateLiteralAction(types, {});
  const result = EncodeType(templateLiteral, right, pattern);
  return result;
}
function EncodeEnum(values, right, pattern) {
  const evaluated = EvaluateEnum(values);
  return EncodeType(evaluated, right, pattern);
}
function EncodeUnion(types, right, pattern, result = []) {
  return guard_exports.ShiftLeft(types, (head, tail) => EncodeUnion(tail, right, pattern, [...result, EncodeType(head, [], "")]), () => EncodeTypes(right, `${pattern}(${JoinString(result)})`));
}
function EncodeType(type, right, pattern) {
  return IsEnum2(type) ? EncodeEnum(type.enum, right, pattern) : IsInteger3(type) ? EncodeInteger(right, pattern) : IsLiteral(type) ? EncodeLiteral(type.const, right, pattern) : IsBigInt3(type) ? EncodeBigInt(right, pattern) : IsBoolean4(type) ? EncodeBoolean(right, pattern) : IsNumber4(type) ? EncodeNumber(right, pattern) : IsString4(type) ? EncodeString(right, pattern) : IsTemplateLiteral(type) ? EncodeTemplateLiteral(type.pattern, right, pattern) : IsTemplateLiteralDeferred(type) ? EncodeTemplateLiteralDeferred(type.parameters[0], right, pattern) : IsUnion(type) ? EncodeUnion(type.anyOf, right, pattern) : NeverPattern;
}
function EncodeTypes(types, pattern) {
  return guard_exports.ShiftLeft(types, (left, right) => EncodeType(left, right, pattern), () => pattern);
}
function EncodePattern(types) {
  const encoded = EncodeTypes(types, "");
  const result = `^${encoded}$`;
  return result;
}
function TemplateLiteralEncode(types) {
  const pattern = EncodePattern(types);
  const result = TemplateLiteralCreate(pattern);
  return result;
}

// node_modules/typebox/build/type/engine/template_literal/instantiate.mjs
function TemplateLiteralAction(types, options) {
  const result = CanInstantiate(types) ? memory_exports.Update(TemplateLiteralEncode(types), {}, options) : TemplateLiteralDeferred(types, options);
  return result;
}
function TemplateLiteralInstantiate(context, state2, types, options) {
  const instantiatedTypes = InstantiateTypes(context, state2, types);
  return TemplateLiteralAction(instantiatedTypes, options);
}

// node_modules/typebox/build/type/types/template_literal.mjs
function TemplateLiteralDeferred(types, options = {}) {
  return Deferred("TemplateLiteral", [types], options);
}
function IsTemplateLiteralDeferred(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "action") && guard_exports.IsEqual(value.action, "TemplateLiteral");
}
function TemplateLiteralFromTypes(types) {
  return TemplateLiteralAction(types, {});
}
function TemplateLiteralFromString(template) {
  const types = ParseTemplateIntoTypes(template);
  return TemplateLiteralFromTypes(types);
}
function TemplateLiteral2(input, options = {}) {
  const type = guard_exports.IsString(input) ? TemplateLiteralFromString(input) : TemplateLiteralFromTypes(input);
  return memory_exports.Update(type, {}, options);
}
function IsTemplateLiteral(value) {
  return IsKind(value, "TemplateLiteral");
}

// node_modules/typebox/build/type/extends/result.mjs
var result_exports = {};
__export(result_exports, {
  ExtendsFalse: () => ExtendsFalse,
  ExtendsTrue: () => ExtendsTrue,
  ExtendsUnion: () => ExtendsUnion,
  IsExtendsFalse: () => IsExtendsFalse,
  IsExtendsTrue: () => IsExtendsTrue,
  IsExtendsTrueLike: () => IsExtendsTrueLike,
  IsExtendsUnion: () => IsExtendsUnion,
  Match: () => Match4
});
function ExtendsUnion(inferred) {
  return memory_exports.Create({ ["~kind"]: "ExtendsUnion" }, { inferred });
}
function IsExtendsUnion(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "inferred") && guard_exports.IsEqual(value["~kind"], "ExtendsUnion") && guard_exports.IsObject(value.inferred);
}
function ExtendsTrue(inferred) {
  return memory_exports.Create({ ["~kind"]: "ExtendsTrue" }, { inferred });
}
function IsExtendsTrue(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "inferred") && guard_exports.IsEqual(value["~kind"], "ExtendsTrue") && guard_exports.IsObject(value.inferred);
}
function ExtendsFalse() {
  return memory_exports.Create({ ["~kind"]: "ExtendsFalse" }, {});
}
function IsExtendsFalse(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.IsEqual(value["~kind"], "ExtendsFalse");
}
function IsExtendsTrueLike(value) {
  return IsExtendsUnion(value) || IsExtendsTrue(value);
}
function Match4(result, true_, false_) {
  return IsExtendsTrueLike(result) ? true_(result.inferred) : false_();
}

// node_modules/typebox/build/type/extends/extends_right.mjs
function ExtendsRightInfer(inferred, name, left, right) {
  return Match4(ExtendsLeft(inferred, left, right), (checkInferred) => ExtendsTrue(memory_exports.Assign(memory_exports.Assign(inferred, checkInferred), { [name]: left })), () => ExtendsFalse());
}
function ExtendsRightAny(inferred, _left) {
  return ExtendsTrue(inferred);
}
function ExtendsRightDependent(inferred, left, if_, then_, else_) {
  return Match4(ExtendsLeft(inferred, left, if_), (inferred2) => Match4(ExtendsLeft(inferred2, left, then_), (inferred3) => ExtendsTrue(inferred3), () => ExtendsFalse()), () => Match4(ExtendsLeft(inferred, left, else_), (inferred2) => ExtendsTrue(inferred2), () => ExtendsFalse()));
}
function ExtendsRightEnum(inferred, left, right) {
  const evaluated = EvaluateEnum(right);
  return ExtendsLeft(inferred, left, evaluated);
}
function ExtendsRightIntersect(inferred, left, right) {
  return guard_exports.ShiftLeft(right, (head, tail) => Match4(ExtendsLeft(inferred, left, head), (inferred2) => ExtendsRightIntersect(inferred2, left, tail), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsRightTemplateLiteral(inferred, left, right) {
  const evaluated = EvaluateTemplateLiteral(right);
  return ExtendsLeft(inferred, left, evaluated);
}
function ExtendsRightUnion(inferred, left, right) {
  return guard_exports.ShiftLeft(right, (head, tail) => Match4(ExtendsLeft(inferred, left, head), (inferred2) => ExtendsTrue(inferred2), () => ExtendsRightUnion(inferred, left, tail)), () => ExtendsFalse());
}
function ExtendsRight(inferred, left, right) {
  return IsAny(right) ? ExtendsRightAny(inferred, left) : IsDependent(right) ? ExtendsRightDependent(inferred, left, right.if, right.then, right.else) : IsEnum2(right) ? ExtendsRightEnum(inferred, left, right.enum) : IsInfer(right) ? ExtendsRightInfer(inferred, right.name, left, right.extends) : IsIntersect(right) ? ExtendsRightIntersect(inferred, left, right.allOf) : IsTemplateLiteral(right) ? ExtendsRightTemplateLiteral(inferred, left, right.pattern) : IsUnion(right) ? ExtendsRightUnion(inferred, left, right.anyOf) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/any.mjs
function ExtendsAny(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsUnion(inferred);
}

// node_modules/typebox/build/type/extends/array.mjs
function ExtendsImmutable(left, right) {
  const isImmutableLeft = IsImmutable(left);
  const isImmutableRight = IsImmutable(right);
  return isImmutableLeft && isImmutableRight ? true : !isImmutableLeft && isImmutableRight ? true : isImmutableLeft && !isImmutableRight ? false : true;
}
function ExtendsArray(inferred, arrayLeft, left, right) {
  return IsArray3(right) ? ExtendsImmutable(arrayLeft, right) ? ExtendsLeft(inferred, left, right.items) : ExtendsFalse() : ExtendsRight(inferred, arrayLeft, right);
}

// node_modules/typebox/build/type/extends/bigint.mjs
function ExtendsBigInt(inferred, left, right) {
  return IsBigInt3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/boolean.mjs
function ExtendsBoolean(inferred, left, right) {
  return IsBoolean4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/parameters.mjs
function ParameterCompare(inferred, left, leftRest, right, rightRest) {
  const checkLeft = IsInfer(right) ? left : right;
  const checkRight = IsInfer(right) ? right : left;
  const isLeftOptional = IsOptional(left);
  const isRightOptional = IsOptional(right);
  return !isLeftOptional && isRightOptional ? ExtendsFalse() : Match4(ExtendsLeft(inferred, checkLeft, checkRight), (inferred2) => ExtendsParameters(inferred2, leftRest, rightRest), () => ExtendsFalse());
}
function ParameterRight(inferred, left, leftRest, rightRest) {
  return guard_exports.ShiftLeft(rightRest, (head, tail) => ParameterCompare(inferred, left, leftRest, head, tail), () => IsOptional(left) ? ExtendsTrue(inferred) : ExtendsFalse());
}
function ParametersLeft(inferred, left, rightRest) {
  return guard_exports.ShiftLeft(left, (head, tail) => ParameterRight(inferred, head, tail, rightRest), () => ExtendsTrue(inferred));
}
function ExtendsParameters(inferred, left, right) {
  return ParametersLeft(inferred, left, right);
}

// node_modules/typebox/build/type/extends/return_type.mjs
function ExtendsReturnType(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : ExtendsLeft(inferred, left, right);
}

// node_modules/typebox/build/type/extends/constructor.mjs
function ExtendsConstructor(inferred, parameters, returnType, right) {
  return IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : IsConstructor3(right) ? Match4(ExtendsParameters(inferred, parameters, right["parameters"]), (inferred2) => ExtendsReturnType(inferred2, returnType, right["instanceType"]), () => ExtendsFalse()) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/dependent.mjs
function ExtendsDependent(inferred, if_, then_, else_, right) {
  return Match4(ExtendsLeft(inferred, if_, right), () => ExtendsLeft(inferred, then_, right), () => ExtendsLeft(inferred, else_, right));
}

// node_modules/typebox/build/type/extends/enum.mjs
function ExtendsEnum(inferred, left, right) {
  const evaluated = EvaluateEnum(left);
  return ExtendsLeft(inferred, evaluated, right);
}

// node_modules/typebox/build/type/extends/function.mjs
function ExtendsFunction(inferred, parameters, returnType, right) {
  return IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : IsFunction3(right) ? Match4(ExtendsParameters(inferred, parameters, right["parameters"]), (inferred2) => ExtendsReturnType(inferred2, returnType, right["returnType"]), () => ExtendsFalse()) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/integer.mjs
function ExtendsInteger(inferred, left, right) {
  return IsInteger3(right) ? ExtendsTrue(inferred) : IsNumber4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/intersect.mjs
function ExtendsIntersect(inferred, left, right) {
  const evaluated = EvaluateIntersect(left);
  return ExtendsLeft(inferred, evaluated, right);
}

// node_modules/typebox/build/type/extends/literal.mjs
function ExtendsLiteralValue(inferred, left, right) {
  return left === right ? ExtendsTrue(inferred) : ExtendsFalse();
}
function ExtendsLiteralBigInt(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsBigInt3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralBoolean(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsBoolean4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralNumber(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsNumber4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteralString(inferred, left, right) {
  return IsLiteral(right) ? ExtendsLiteralValue(inferred, left, right.const) : IsString4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, Literal(left), right);
}
function ExtendsLiteral(inferred, left, right) {
  return guard_exports.IsBigInt(left.const) ? ExtendsLiteralBigInt(inferred, left.const, right) : guard_exports.IsBoolean(left.const) ? ExtendsLiteralBoolean(inferred, left.const, right) : guard_exports.IsNumber(left.const) ? ExtendsLiteralNumber(inferred, left.const, right) : guard_exports.IsString(left.const) ? ExtendsLiteralString(inferred, left.const, right) : Unreachable();
}

// node_modules/typebox/build/type/extends/never.mjs
function ExtendsNever(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : ExtendsTrue(inferred);
}

// node_modules/typebox/build/type/extends/null.mjs
function ExtendsNull(inferred, left, right) {
  return IsNull3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/number.mjs
function ExtendsNumber(inferred, left, right) {
  return IsNumber4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/object.mjs
function ExtendsPropertyOptional(inferred, left, right) {
  return IsOptional(left) ? IsOptional(right) ? ExtendsTrue(inferred) : ExtendsFalse() : ExtendsTrue(inferred);
}
function ExtendsProperty(inferred, left, right) {
  return (
    // Right TInfer<TNever> is TExtendsFalse
    IsInfer(right) && IsNever(right.extends) ? ExtendsFalse() : Match4(ExtendsLeft(inferred, left, right), (inferred2) => ExtendsPropertyOptional(inferred2, left, right), () => ExtendsFalse())
  );
}
function ExtractInferredProperties(keys, properties) {
  return keys.reduce((result, key) => {
    return key in properties ? IsExtendsTrueLike(properties[key]) ? { ...result, ...properties[key].inferred } : Unreachable() : Unreachable();
  }, {});
}
function ExtendsPropertiesComparer(inferred, left, right) {
  const properties = {};
  for (const rightKey of guard_exports.Keys(right)) {
    properties[rightKey] = rightKey in left ? ExtendsProperty({}, left[rightKey], right[rightKey]) : IsOptional(right[rightKey]) ? IsInfer(right[rightKey]) ? ExtendsTrue(memory_exports.Assign(inferred, { [right[rightKey].name]: right[rightKey].extends })) : ExtendsTrue(inferred) : ExtendsFalse();
  }
  const checked = guard_exports.Values(properties).every((result) => IsExtendsTrueLike(result));
  const extracted = checked ? ExtractInferredProperties(guard_exports.Keys(properties), properties) : {};
  return checked ? ExtendsTrue(extracted) : ExtendsFalse();
}
function ExtendsProperties(inferred, left, right) {
  const compared = ExtendsPropertiesComparer(inferred, left, right);
  return IsExtendsTrueLike(compared) ? ExtendsTrue(memory_exports.Assign(inferred, compared.inferred)) : ExtendsFalse();
}
function ExtendsObjectToObject(inferred, left, right) {
  return ExtendsProperties(inferred, left, right);
}
function RecordMergeInferred(left, right) {
  return guard_exports.Keys(right).reduce((result, key) => {
    return {
      ...result,
      [key]: guard_exports.HasPropertyKey(left, key) ? IsUnion(result[key]) ? Union([...result[key].anyOf, right[key]]) : Union([left[key], right[key]]) : right[key]
    };
  }, left);
}
function ExtendsRecordComparer(properties, keys, type, result) {
  return guard_exports.ShiftLeft(keys, (left, right) => Match4(ExtendsLeft({}, properties[left], type), (inferred) => ExtendsRecordComparer(properties, right, type, RecordMergeInferred(result, inferred)), () => ExtendsFalse()), () => ExtendsTrue(result));
}
function ExtendsObjectToRecord(inferred, properties, _pattern, value) {
  const keys = guard_exports.Keys(properties);
  const result = ExtendsRecordComparer(properties, keys, value, inferred);
  return result;
}
function ExtendsObject(inferred, left, right) {
  return IsRecord(right) ? ExtendsObjectToRecord(inferred, left, RecordPattern(right), RecordValue(right)) : IsObject3(right) ? ExtendsObjectToObject(inferred, left, right.properties) : ExtendsRight(inferred, _Object_(left), right);
}

// node_modules/typebox/build/type/extends/record.mjs
function FromObject4(inferred, properties) {
  return guard_exports.IsEqual(guard_exports.Keys(properties).length, 0) ? ExtendsTrue(inferred) : ExtendsFalse();
}
function FromRecord(inferred, _leftKey, leftValue, _rightKey, rightValue) {
  return ExtendsLeft(inferred, leftValue, rightValue);
}
function ExtendsRecord(inferred, leftPattern, leftValue, right) {
  return IsRecord(right) ? FromRecord(inferred, RecordPatternToType(leftPattern), leftValue, RecordPatternToType(RecordPattern(right)), RecordValue(right)) : IsObject3(right) ? FromObject4(inferred, right.properties) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/string.mjs
function ExtendsString(inferred, left, right) {
  return IsString4(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/symbol.mjs
function ExtendsSymbol(inferred, left, right) {
  return IsSymbol3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/template_literal.mjs
function ExtendsTemplateLiteral(inferred, left, right) {
  const evaluated = EvaluateTemplateLiteral(left);
  return ExtendsLeft(inferred, evaluated, right);
}

// node_modules/typebox/build/type/extends/inference.mjs
function Inferrable(name, type) {
  return memory_exports.Create({ "~kind": "Inferrable" }, { name, type }, {});
}
function IsInferable(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "~kind") && guard_exports.HasPropertyKey(value, "name") && guard_exports.HasPropertyKey(value, "type") && guard_exports.IsEqual(value["~kind"], "Inferrable") && guard_exports.IsString(value.name) && guard_exports.IsObject(value.type);
}
function TryRestInferable(type) {
  return IsRest(type) ? IsInfer(type.items) ? IsArray3(type.items.extends) ? Inferrable(type.items.name, type.items.extends.items) : IsUnknown(type.items.extends) ? Inferrable(type.items.name, type.items.extends) : void 0 : Unreachable() : void 0;
}
function TryInferable(type) {
  return IsInfer(type) ? Inferrable(type.name, type.extends) : void 0;
}
function TryInferResults(rest, right, result = []) {
  return guard_exports.ShiftLeft(rest, (head, tail) => Match4(ExtendsLeft({}, head, right), () => TryInferResults(tail, right, [...result, head]), () => void 0), () => result);
}
function InferTupleResult(inferred, name, left, right) {
  const results = TryInferResults(left, right);
  return guard_exports.IsArray(results) ? ExtendsTrue(memory_exports.Assign(inferred, { [name]: Tuple(results) })) : ExtendsFalse();
}
function InferUnionResult(inferred, name, left, right) {
  const results = TryInferResults(left, right);
  return guard_exports.IsArray(results) ? ExtendsTrue(memory_exports.Assign(inferred, { [name]: Union(results) })) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/tuple.mjs
function Reverse(types) {
  return [...types].reverse();
}
function ApplyReverse(types, reversed) {
  return reversed ? Reverse(types) : types;
}
function Reversed(types) {
  const first = types.length > 0 ? types[0] : void 0;
  const inferrable = IsSchema2(first) ? TryRestInferable(first) : void 0;
  return IsSchema2(inferrable);
}
function ElementsCompare(inferred, reversed, left, leftRest, right, rightRest) {
  return Match4(ExtendsLeft(inferred, left, right), (checkInferred) => Elements(checkInferred, reversed, leftRest, rightRest), () => ExtendsFalse());
}
function ElementsLeft(inferred, reversed, leftRest, right, rightRest) {
  const inferable = TryRestInferable(right);
  return (
    // Rest Inferrable Right Means we delegate to TInferTupleResult to Generate a Result
    IsInferable(inferable) ? InferTupleResult(inferred, inferable["name"], ApplyReverse(leftRest, reversed), inferable["type"]) : guard_exports.ShiftLeft(leftRest, (head, tail) => ElementsCompare(inferred, reversed, head, tail, right, rightRest), () => ExtendsFalse())
  );
}
function ElementsRight(inferred, reversed, leftRest, rightRest) {
  return guard_exports.ShiftLeft(rightRest, (head, tail) => ElementsLeft(inferred, reversed, leftRest, head, tail), () => guard_exports.IsEqual(leftRest.length, 0) ? ExtendsTrue(inferred) : ExtendsFalse());
}
function Elements(inferred, reversed, leftRest, rightRest) {
  return ElementsRight(inferred, reversed, leftRest, rightRest);
}
function ExtendsTupleToTuple(inferred, left, right) {
  const instantiatedRight = InstantiateElements(inferred, State([], []), right);
  const reversed = Reversed(instantiatedRight);
  return Elements(inferred, reversed, ApplyReverse(left, reversed), ApplyReverse(instantiatedRight, reversed));
}
function ExtendsTupleToArray(inferred, left, right) {
  const inferrable = TryInferable(right);
  return IsInferable(inferrable) ? InferUnionResult(inferred, inferrable["name"], left, inferrable["type"]) : guard_exports.ShiftLeft(left, (head, tail) => Match4(ExtendsLeft(inferred, head, right), (inferred2) => ExtendsTupleToArray(inferred2, tail, right), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsTuple(inferred, left, right) {
  const instantiatedLeft = InstantiateElements(inferred, State([], []), left);
  return IsTuple(right) ? ExtendsTupleToTuple(inferred, instantiatedLeft, right.items) : IsArray3(right) ? ExtendsTupleToArray(inferred, instantiatedLeft, right.items) : ExtendsRight(inferred, Tuple(instantiatedLeft), right);
}

// node_modules/typebox/build/type/extends/undefined.mjs
function ExtendsUndefined(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : IsUndefined3(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/union.mjs
function ExtendsUnionSome(inferred, type, unionTypes) {
  return guard_exports.ShiftLeft(unionTypes, (head, tail) => Match4(ExtendsLeft(inferred, type, head), (inferred2) => ExtendsTrue(inferred2), () => ExtendsUnionSome(inferred, type, tail)), () => ExtendsFalse());
}
function ExtendsUnionLeft(inferred, left, right) {
  return guard_exports.ShiftLeft(left, (head, tail) => Match4(ExtendsUnionSome(inferred, head, right), (inferred2) => ExtendsUnionLeft(inferred2, tail, right), () => ExtendsFalse()), () => ExtendsTrue(inferred));
}
function ExtendsUnion2(inferred, left, right) {
  const inferrable = TryInferable(right);
  return IsInferable(inferrable) ? InferUnionResult(inferred, inferrable.name, left, inferrable.type) : IsUnion(right) ? ExtendsUnionLeft(inferred, left, right.anyOf) : ExtendsUnionLeft(inferred, left, [right]);
}

// node_modules/typebox/build/type/extends/unknown.mjs
function ExtendsUnknown(inferred, left, right) {
  return IsInfer(right) ? ExtendsRight(inferred, left, right) : IsAny(right) ? ExtendsTrue(inferred) : IsUnknown(right) ? ExtendsTrue(inferred) : ExtendsFalse();
}

// node_modules/typebox/build/type/extends/void.mjs
function ExtendsVoid(inferred, left, right) {
  return IsVoid(right) ? ExtendsTrue(inferred) : ExtendsRight(inferred, left, right);
}

// node_modules/typebox/build/type/extends/extends_left.mjs
function ExtendsLeft(inferred, left, right) {
  return IsAny(left) ? ExtendsAny(inferred, left, right) : IsArray3(left) ? ExtendsArray(inferred, left, left.items, right) : IsBigInt3(left) ? ExtendsBigInt(inferred, left, right) : IsBoolean4(left) ? ExtendsBoolean(inferred, left, right) : IsConstructor3(left) ? ExtendsConstructor(inferred, left.parameters, left.instanceType, right) : IsDependent(left) ? ExtendsDependent(inferred, left.if, left.then, left.else, right) : IsEnum2(left) ? ExtendsEnum(inferred, left.enum, right) : IsFunction3(left) ? ExtendsFunction(inferred, left.parameters, left.returnType, right) : IsInteger3(left) ? ExtendsInteger(inferred, left, right) : IsIntersect(left) ? ExtendsIntersect(inferred, left.allOf, right) : IsLiteral(left) ? ExtendsLiteral(inferred, left, right) : IsNever(left) ? ExtendsNever(inferred, left, right) : IsNull3(left) ? ExtendsNull(inferred, left, right) : IsNumber4(left) ? ExtendsNumber(inferred, left, right) : IsObject3(left) ? ExtendsObject(inferred, left.properties, right) : IsRecord(left) ? ExtendsRecord(inferred, RecordPattern(left), RecordValue(left), right) : IsString4(left) ? ExtendsString(inferred, left, right) : IsSymbol3(left) ? ExtendsSymbol(inferred, left, right) : IsTemplateLiteral(left) ? ExtendsTemplateLiteral(inferred, left.pattern, right) : IsTuple(left) ? ExtendsTuple(inferred, left.items, right) : IsUndefined3(left) ? ExtendsUndefined(inferred, left, right) : IsUnion(left) ? ExtendsUnion2(inferred, left.anyOf, right) : IsUnknown(left) ? ExtendsUnknown(inferred, left, right) : IsVoid(left) ? ExtendsVoid(inferred, left, right) : ExtendsFalse();
}

// node_modules/typebox/build/type/engine/interface/instantiate.mjs
function InterfaceOperation(heritage, properties) {
  const result = EvaluateIntersect([...heritage, _Object_(properties)]);
  return result;
}
function InterfaceAction(heritage, properties, options) {
  const result = CanInstantiate(heritage) ? memory_exports.Update(InterfaceOperation(heritage, properties), {}, options) : InterfaceDeferred(heritage, properties, options);
  return result;
}
function InterfaceInstantiate(context, state2, heritage, properties, options) {
  const instantiatedHeritage = InstantiateTypes(context, state2, heritage);
  const instantiatedProperties = InstantiateProperties(context, state2, properties);
  return InterfaceAction(instantiatedHeritage, instantiatedProperties, options);
}

// node_modules/typebox/build/type/action/interface.mjs
function InterfaceDeferred(heritage, properties, options = {}) {
  return Deferred("Interface", [heritage, properties], options);
}
function IsInterfaceDeferred(value) {
  return IsSchema2(value) && guard_exports.HasPropertyKey(value, "action") && guard_exports.IsEqual(value.action, "Interface");
}
function Interface(heritage, properties, options = {}) {
  return InterfaceAction(heritage, properties, options);
}

// node_modules/typebox/build/type/engine/cyclic/check.mjs
function FromRef(stack, context, ref) {
  return stack.includes(ref) ? true : FromType3([...stack, ref], context, context[ref]);
}
function FromProperties(stack, context, properties) {
  const types = PropertyValues(properties);
  return FromTypes2(stack, context, types);
}
function FromTypes2(stack, context, types) {
  return guard_exports.ShiftLeft(types, (left, right) => FromType3(stack, context, left) ? true : FromTypes2(stack, context, right), () => false);
}
function FromType3(stack, context, type) {
  return IsRef2(type) ? FromRef(stack, context, type.$ref) : IsArray3(type) ? FromType3(stack, context, type.items) : IsConstructor3(type) ? FromTypes2(stack, context, [...type.parameters, type.instanceType]) : IsFunction3(type) ? FromTypes2(stack, context, [...type.parameters, type.returnType]) : IsInterfaceDeferred(type) ? FromProperties(stack, context, type.parameters[1]) : IsIntersect(type) ? FromTypes2(stack, context, type.allOf) : IsObject3(type) ? FromProperties(stack, context, type.properties) : IsUnion(type) ? FromTypes2(stack, context, type.anyOf) : IsTuple(type) ? FromTypes2(stack, context, type.items) : IsRecord(type) ? FromType3(stack, context, RecordValue(type)) : false;
}
function CyclicCheck(stack, context, type) {
  const result = FromType3(stack, context, type);
  return result;
}

// node_modules/typebox/build/type/engine/cyclic/candidates.mjs
function ResolveCandidateKeys(context, keys) {
  return keys.reduce((result, left) => {
    return CyclicCheck([left], context, context[left]) ? [...result, left] : result;
  }, []);
}
function CyclicCandidates(context) {
  const keys = PropertyKeys(context);
  const result = ResolveCandidateKeys(context, keys);
  return result;
}

// node_modules/typebox/build/type/engine/cyclic/dependencies.mjs
function FromRef2(context, ref, result) {
  return result.includes(ref) ? result : ref in context ? FromType4(context, context[ref], [...result, ref]) : Unreachable();
}
function FromProperties2(context, properties, result) {
  const types = PropertyValues(properties);
  return FromTypes3(context, types, result);
}
function FromTypes3(context, types, result) {
  return types.reduce((result2, left) => {
    return FromType4(context, left, result2);
  }, result);
}
function FromType4(context, type, result) {
  return IsRef2(type) ? FromRef2(context, type.$ref, result) : IsArray3(type) ? FromType4(context, type.items, result) : IsConstructor3(type) ? FromTypes3(context, [...type.parameters, type.instanceType], result) : IsFunction3(type) ? FromTypes3(context, [...type.parameters, type.returnType], result) : IsInterfaceDeferred(type) ? FromProperties2(context, type.parameters[1], result) : IsIntersect(type) ? FromTypes3(context, type.allOf, result) : IsObject3(type) ? FromProperties2(context, type.properties, result) : IsUnion(type) ? FromTypes3(context, type.anyOf, result) : IsTuple(type) ? FromTypes3(context, type.items, result) : IsRecord(type) ? FromType4(context, RecordValue(type), result) : result;
}
function CyclicDependencies(context, key, type) {
  const result = FromType4(context, type, [key]);
  return result;
}

// node_modules/typebox/build/type/engine/cyclic/extends.mjs
function FromRef3(_ref) {
  return Any();
}
function FromProperties3(properties) {
  return guard_exports.Keys(properties).reduce((result, key) => {
    return { ...result, [key]: FromType5(properties[key]) };
  }, {});
}
function FromTypes4(types) {
  return types.reduce((result, left) => {
    return [...result, FromType5(left)];
  }, []);
}
function FromType5(type) {
  return IsRef2(type) ? FromRef3(type.$ref) : IsArray3(type) ? _Array_(FromType5(type.items), ArrayOptions(type)) : IsConstructor3(type) ? Constructor(FromTypes4(type.parameters), FromType5(type.instanceType)) : IsFunction3(type) ? _Function_(FromTypes4(type.parameters), FromType5(type.returnType)) : IsIntersect(type) ? Intersect(FromTypes4(type.allOf)) : IsObject3(type) ? _Object_(FromProperties3(type.properties)) : IsRecord(type) ? Record(RecordKey(type), FromType5(RecordValue(type))) : IsUnion(type) ? Union(FromTypes4(type.anyOf)) : IsTuple(type) ? Tuple(FromTypes4(type.items)) : type;
}
function CyclicAnyFromParameters(defs, ref) {
  return ref in defs ? FromType5(defs[ref]) : Unknown();
}
function CyclicExtends(type) {
  return CyclicAnyFromParameters(type.$defs, type.$ref);
}

// node_modules/typebox/build/type/engine/cyclic/instantiate.mjs
function CyclicInterface(context, heritage, properties) {
  const instantiatedHeritage = InstantiateTypes(context, State([], []), heritage);
  const instantiatedProperties = InstantiateProperties({}, State([], []), properties);
  const evaluatedInterface = EvaluateIntersect([...instantiatedHeritage, _Object_(instantiatedProperties)]);
  return evaluatedInterface;
}
function CyclicDefinitions(context, dependencies) {
  const keys = guard_exports.Keys(context).filter((key) => dependencies.includes(key));
  return keys.reduce((result, key) => {
    const type = context[key];
    const instantiatedType = IsInterfaceDeferred(type) ? CyclicInterface(context, type.parameters[0], type.parameters[1]) : type;
    return { ...result, [key]: instantiatedType };
  }, {});
}
function InstantiateCyclic(context, ref, type) {
  const dependencies = CyclicDependencies(context, ref, type);
  const definitions = CyclicDefinitions(context, dependencies);
  const result = Cyclic(definitions, ref);
  return result;
}

// node_modules/typebox/build/type/engine/cyclic/target.mjs
function Resolve(defs, ref) {
  return ref in defs ? IsRef2(defs[ref]) ? Resolve(defs, defs[ref].$ref) : defs[ref] : Never();
}
function CyclicTarget(defs, ref) {
  const result = Resolve(defs, ref);
  return result;
}

// node_modules/typebox/build/type/extends/extends.mjs
function Canonical(type) {
  return IsCyclic(type) ? CyclicExtends(type) : IsUnsafe(type) ? Unknown() : type;
}
function Extends(inferred, left, right) {
  const canonicalLeft = Canonical(left);
  const canonicalRight = Canonical(right);
  return ExtendsLeft(inferred, canonicalLeft, canonicalRight);
}

// node_modules/typebox/build/type/engine/evaluate/compare.mjs
var CompareResultEqual = 0;
var CompareResultDisjoint = 1;
var CompareResultLeftInside = 2;
var CompareResultRightInside = 3;
function Compare(left, right) {
  const extendsCheck = [Extends({}, left, right), Extends({}, right, left)];
  return result_exports.IsExtendsTrueLike(extendsCheck[0]) && result_exports.IsExtendsTrueLike(extendsCheck[1]) ? CompareResultEqual : result_exports.IsExtendsTrueLike(extendsCheck[0]) && result_exports.IsExtendsFalse(extendsCheck[1]) ? CompareResultLeftInside : result_exports.IsExtendsFalse(extendsCheck[0]) && result_exports.IsExtendsTrueLike(extendsCheck[1]) ? CompareResultRightInside : CompareResultDisjoint;
}

// node_modules/typebox/build/type/engine/evaluate/broaden.mjs
function BroadenFilter(type, types, result = [], all = types) {
  return guard_exports.ShiftLeft(types, (left, right) => {
    const compare = Compare(type, left);
    return guard_exports.IsEqual(compare, CompareResultLeftInside) || guard_exports.IsEqual(compare, CompareResultEqual) ? all : guard_exports.IsEqual(compare, CompareResultDisjoint) ? BroadenFilter(type, right, [...result, left], all) : BroadenFilter(type, right, result, all);
  }, () => [...result, type]);
}
function BroadenType(type, types, result) {
  const evaluated = EvaluateType(type);
  return IsAny(evaluated) ? [evaluated] : (
    // terminate (always the most broad)
    IsUnknown(evaluated) ? [evaluated] : (
      // terminate (always the most broad)
      IsNever(evaluated) ? BroadenTypes(types, result) : (
        // ignored: never is dropped
        IsObject3(evaluated) ? BroadenTypes(types, [...result, evaluated]) : (
          // objects are always considered (too expensive to compare)
          BroadenTypes(types, BroadenFilter(evaluated, result))
        )
      )
    )
  );
}
function BroadenTypes(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => BroadenType(left, right, result), () => result);
}
function Broaden(types) {
  const broadened = BroadenTypes(types);
  const flattened = Flatten(broadened);
  return flattened;
}

// node_modules/typebox/build/type/engine/evaluate/instantiate.mjs
function EvaluateAction(type, options) {
  const result = memory_exports.Update(EvaluateType(type), {}, options);
  return result;
}
function EvaluateInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return EvaluateAction(instantiatedType, options);
}

// node_modules/typebox/build/type/engine/call/distribute_arguments.mjs
function CollectDistributionNames(expression, result = []) {
  return (
    // Conditional
    IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Conditional") ? IsRef2(expression.parameters[0]) ? CollectDistributionNames(expression.parameters[2], CollectDistributionNames(expression.parameters[3], [...result, expression.parameters[0]["$ref"]])) : CollectDistributionNames(expression.parameters[2], CollectDistributionNames(expression.parameters[3], result)) : IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Mapped") ? IsDeferred(expression.parameters[1]) && guard_exports.IsEqual(expression.parameters[1].action, "KeyOf") && IsRef2(expression.parameters[1].parameters[0]) ? [...result, expression.parameters[1].parameters[0]["$ref"]] : result : result
  );
}
function BuildDistributionArray(parameters, names3) {
  return parameters.reduce((result, left) => [...result, names3.includes(left.name)], []);
}
function ZipDistributionArray(arguments_, distributionArray, result = []) {
  return guard_exports.ShiftLeft(arguments_, (argumentLeft, argumentRight) => guard_exports.ShiftLeft(distributionArray, (booleanLeft, booleanRight) => ZipDistributionArray(argumentRight, booleanRight, [...result, [booleanLeft, argumentLeft]]), () => result), () => result);
}
function CanonicalArgument(type) {
  return IsTemplateLiteral(type) ? EvaluateTemplateLiteral(type.pattern) : IsEnum2(type) ? EvaluateEnum(type.enum) : type;
}
function Expand(type) {
  const canonicalArgument = CanonicalArgument(type);
  return IsUnion(canonicalArgument) ? [...canonicalArgument.anyOf] : [canonicalArgument];
}
function Append(current, type) {
  return current.reduce((result, left) => [...result, [...left, type]], []);
}
function Cross(current, variants) {
  return variants.reduce((result, left) => {
    return [...result, ...Append(current, left)];
  }, []);
}
function Distribute2(zipped) {
  return zipped.reduce((result, left) => {
    return guard_exports.IsEqual(left[0], true) ? Cross(result, Expand(left[1])) : Cross(result, [left[1]]);
  }, [[]]);
}
function DistributeArguments(parameters, arguments_, expression) {
  const distributionNames = CollectDistributionNames(expression);
  const distributionArray = BuildDistributionArray(parameters, distributionNames);
  const zippedArguments = ZipDistributionArray(arguments_, distributionArray);
  return IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Conditional") ? Distribute2(zippedArguments) : IsDeferred(expression) && guard_exports.IsEqual(expression.action, "Mapped") ? Distribute2(zippedArguments) : [arguments_];
}

// node_modules/typebox/build/type/engine/call/resolve_target.mjs
function FromNotResolvable() {
  return ["(not-resolvable)", Never()];
}
function FromNotGeneric() {
  return ["(not-generic)", Never()];
}
function FromGeneric(name, parameters, expression) {
  return [name, Generic(parameters, expression)];
}
function FromRef4(context, ref, arguments_) {
  return ref in context ? FromType6(context, ref, context[ref], arguments_) : FromNotResolvable();
}
function FromType6(context, name, target, arguments_) {
  return IsGeneric(target) ? FromGeneric(name, target.parameters, target.expression) : IsRef2(target) ? FromRef4(context, target.$ref, arguments_) : FromNotGeneric();
}
function ResolveTarget(context, target, arguments_) {
  return FromType6(context, "(anonymous)", target, arguments_);
}

// node_modules/typebox/build/type/engine/call/resolve_arguments.mjs
function AssertArgumentExtends(name, type, extends_) {
  if (IsInfer(type) || IsCall(type) || result_exports.IsExtendsTrueLike(Extends({}, type, extends_)))
    return;
  const cause = { parameter: name, expect: extends_, actual: type };
  throw new Error(`Argument for parameter ${name} does not satisfy constraint`, { cause });
}
function BindArgument(context, state2, name, extends_, type) {
  const instantiatedArgument = InstantiateType(context, state2, type);
  AssertArgumentExtends(name, instantiatedArgument, extends_);
  return memory_exports.Assign(context, { [name]: instantiatedArgument });
}
function BindArguments(context, state2, parameterLeft, parameterRight, arguments_) {
  const instantiatedExtends = InstantiateType(context, state2, parameterLeft.extends);
  const instantiatedEquals = InstantiateType(context, state2, parameterLeft.equals);
  return guard_exports.ShiftLeft(arguments_, (left, right) => BindParameters(BindArgument(context, state2, parameterLeft["name"], instantiatedExtends, left), state2, parameterRight, right), () => BindParameters(BindArgument(context, state2, parameterLeft["name"], instantiatedExtends, instantiatedEquals), state2, parameterRight, []));
}
function BindParameters(context, state2, parameters, arguments_) {
  return guard_exports.ShiftLeft(parameters, (left, right) => BindArguments(context, state2, left, right, arguments_), () => context);
}
function ResolveArgumentsContext(context, state2, parameters, arguments_) {
  return BindParameters(context, state2, parameters, arguments_);
}

// node_modules/typebox/build/type/engine/call/instantiate.mjs
var instantiationDepth = 0;
var instantiationCount = 0;
function InstantiationAssert() {
  if (guard_exports.IsLessThan(instantiationCount, settings_exports.Get().maxInstantiationCount))
    return;
  throw Error("Type instantiation is excessively deep and possibly infinite");
}
function InstantiationIncrement() {
  InstantiationAssert();
  instantiationCount++;
  instantiationDepth++;
}
function InstantiationDecrement() {
  instantiationDepth--;
  if (guard_exports.IsEqual(instantiationDepth, 0))
    instantiationCount = 0;
}
function Peek(state2) {
  const result = guard_exports.IsGreaterThan(state2.callstack.length, 0) ? state2.callstack[state2.callstack.length - 1] : "";
  return result;
}
function IsTailCall(state2, name) {
  const result = guard_exports.IsEqual(Peek(state2), name);
  return result;
}
function CallDispatch(context, state2, target, parameters, expression, arguments_) {
  InstantiationIncrement();
  try {
    const argumentsContext = ResolveArgumentsContext(context, state2, parameters, arguments_);
    const returnType = InstantiateType(argumentsContext, State([...state2["callstack"], target["$ref"]], state2["visited"]), expression);
    return InstantiateType(argumentsContext, State([], []), returnType);
  } finally {
    InstantiationDecrement();
  }
}
function CallDistributed(context, state2, target, parameters, expression, distributedArguments) {
  return distributedArguments.reduce((result, arguments_) => {
    const returnType = CallDispatch(context, state2, target, parameters, expression, arguments_);
    return [...result, returnType];
  }, []);
}
function CallImmediate(context, state2, target, parameters, expression, arguments_) {
  const distributedArguments = DistributeArguments(parameters, arguments_, expression);
  const returnTypes = CallDistributed(context, state2, target, parameters, expression, distributedArguments);
  const result = guard_exports.IsEqual(returnTypes.length, 1) ? returnTypes[0] : EvaluateUnion(returnTypes);
  return result;
}
function CallInstantiate(context, state2, target, arguments_) {
  const instantiatedArguments = InstantiateTypes(context, state2, arguments_);
  const resolved = ResolveTarget(context, target, arguments_);
  const name = resolved[0];
  const type = resolved[1];
  const result = IsGeneric(type) ? IsTailCall(state2, name) ? CallConstruct(Ref2(name), instantiatedArguments) : CallImmediate(context, state2, Ref2(name), type.parameters, type.expression, instantiatedArguments) : CallConstruct(target, instantiatedArguments);
  return result;
}

// node_modules/typebox/build/type/types/call.mjs
function CallConstruct(target, arguments_) {
  return memory_exports.Create({ ["~kind"]: "Call" }, { type: "call", target, arguments: arguments_ }, {});
}
function Call2(target, arguments_) {
  return CallInstantiate({}, State([], []), target, arguments_);
}
function IsCall(value) {
  return IsKind(value, "Call");
}

// node_modules/typebox/build/type/engine/immutable/instantiate_remove.mjs
function RemoveImmutableOperation(type) {
  return memory_exports.Discard(type, ["~immutable"]);
}
function RemoveImmutableAction(type, options) {
  const result = memory_exports.Update(RemoveImmutableOperation(type), {}, options);
  return result;
}
function RemoveImmutableInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return RemoveImmutableAction(instantiatedType, options);
}

// node_modules/typebox/build/type/engine/intrinsics/mapping.mjs
function ApplyMapping(mapping, value) {
  return mapping(value);
}

// node_modules/typebox/build/type/engine/intrinsics/from_literal.mjs
function FromLiteral3(mapping, value) {
  return guard_exports.IsString(value) ? Literal(ApplyMapping(mapping, value)) : Literal(value);
}

// node_modules/typebox/build/type/engine/intrinsics/from_template_literal.mjs
function FromTemplateLiteral(mapping, pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType7(mapping, evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/intrinsics/from_union.mjs
function FromUnion2(mapping, types) {
  const result = types.map((type) => FromType7(mapping, type));
  return Union(result);
}

// node_modules/typebox/build/type/engine/intrinsics/from_type.mjs
function FromType7(mapping, type) {
  return IsLiteral(type) ? FromLiteral3(mapping, type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral(mapping, type.pattern) : IsUnion(type) ? FromUnion2(mapping, type.anyOf) : type;
}

// node_modules/typebox/build/type/action/capitalize.mjs
function CapitalizeDeferred(type, options = {}) {
  return Deferred("Capitalize", [type], options);
}
function Capitalize(type, options = {}) {
  return CapitalizeAction(type, options);
}

// node_modules/typebox/build/type/action/lowercase.mjs
function LowercaseDeferred(type, options = {}) {
  return Deferred("Lowercase", [type], options);
}
function Lowercase(type, options = {}) {
  return LowercaseAction(type, options);
}

// node_modules/typebox/build/type/action/uncapitalize.mjs
function UncapitalizeDeferred(type, options = {}) {
  return Deferred("Uncapitalize", [type], options);
}
function Uncapitalize(type, options = {}) {
  return UncapitalizeAction(type, options);
}

// node_modules/typebox/build/type/action/uppercase.mjs
function UppercaseDeferred(type, options = {}) {
  return Deferred("Uppercase", [type], options);
}
function Uppercase(type, options = {}) {
  return UppercaseAction(type, options);
}

// node_modules/typebox/build/type/engine/intrinsics/instantiate.mjs
var CapitalizeMapping = (input) => input[0].toUpperCase() + input.slice(1);
var LowercaseMapping = (input) => input.toLowerCase();
var UncapitalizeMapping = (input) => input[0].toLowerCase() + input.slice(1);
var UppercaseMapping = (input) => input.toUpperCase();
function CapitalizeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(CapitalizeMapping, type), {}, options) : CapitalizeDeferred(type, options);
  return result;
}
function LowercaseAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(LowercaseMapping, type), {}, options) : LowercaseDeferred(type, options);
  return result;
}
function UncapitalizeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(UncapitalizeMapping, type), {}, options) : UncapitalizeDeferred(type, options);
  return result;
}
function UppercaseAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType7(UppercaseMapping, type), {}, options) : UppercaseDeferred(type, options);
  return result;
}
function CapitalizeInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return CapitalizeAction(instantiatedType, options);
}
function LowercaseInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return LowercaseAction(instantiatedType, options);
}
function UncapitalizeInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return UncapitalizeAction(instantiatedType, options);
}
function UppercaseInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return UppercaseAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/conditional.mjs
function ConditionalDeferred(left, right, true_, false_, options = {}) {
  return Deferred("Conditional", [left, right, true_, false_], options);
}
function Conditional(left, right, true_, false_, options = {}) {
  return ConditionalAction({}, State([], []), left, right, true_, false_, options);
}

// node_modules/typebox/build/type/engine/conditional/instantiate.mjs
function ConditionalOperation(context, state2, left, right, true_, false_) {
  const extendsResult = Extends(context, left, right);
  return result_exports.IsExtendsUnion(extendsResult) ? Union([InstantiateType(extendsResult.inferred, state2, true_), InstantiateType(context, state2, false_)]) : result_exports.IsExtendsTrue(extendsResult) ? InstantiateType(extendsResult.inferred, state2, true_) : InstantiateType(context, state2, false_);
}
function ConditionalAction(context, state2, left, right, true_, false_, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ConditionalOperation(context, state2, left, right, true_, false_), {}, options) : ConditionalDeferred(left, right, true_, false_, options);
  return result;
}
function ConditionalInstantiate(context, state2, left, right, true_, false_, options) {
  const instantiatedLeft = InstantiateType(context, state2, left);
  const instantiatedRight = InstantiateType(context, state2, right);
  return ConditionalAction(context, state2, instantiatedLeft, instantiatedRight, true_, false_, options);
}

// node_modules/typebox/build/type/action/constructor_parameters.mjs
function ConstructorParametersDeferred(type, options = {}) {
  return Deferred("ConstructorParameters", [type], options);
}
function ConstructorParameters(type, options = {}) {
  return ConstructorParametersAction(type, options);
}

// node_modules/typebox/build/type/engine/constructor_parameters/instantiate.mjs
function ConstructorParametersOperation(type) {
  const parameters = IsConstructor3(type) ? type["parameters"] : [];
  const instantiatedParameters = InstantiateElements({}, State([], []), parameters);
  const result = Tuple(instantiatedParameters);
  return result;
}
function ConstructorParametersAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ConstructorParametersOperation(type), {}, options) : ConstructorParametersDeferred(type, options);
  return result;
}
function ConstructorParametersInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return ConstructorParametersAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/exclude.mjs
function ExcludeDeferred(left, right, options = {}) {
  return Deferred("Exclude", [left, right], options);
}
function Exclude(left, right, options = {}) {
  return ExcludeAction(left, right, options);
}

// node_modules/typebox/build/type/engine/exclude/instantiate.mjs
function ExcludeAction(left, right, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ExcludeOperation(left, right), {}, options) : ExcludeDeferred(left, right, options);
  return result;
}
function ExcludeInstantiate(context, state2, left, right, options) {
  const instantiatedLeft = InstantiateType(context, state2, left);
  const instantiatedRight = InstantiateType(context, state2, right);
  return ExcludeAction(instantiatedLeft, instantiatedRight, options);
}

// node_modules/typebox/build/type/action/extract.mjs
function ExtractDeferred(left, right, options = {}) {
  return Deferred("Extract", [left, right], options);
}
function Extract(left, right, options = {}) {
  return ExtractAction(left, right, options);
}

// node_modules/typebox/build/type/engine/extract/operation.mjs
function ExtractType(left, right) {
  const check = Extends({}, left, right);
  const result = result_exports.IsExtendsTrueLike(check) ? [left] : [];
  return result;
}
function ExtractUnion(left, right, result = []) {
  return guard_exports.ShiftLeft(left, (head, tail) => ExtractUnion(tail, right, [...result, ...ExtractType(head, right)]), () => result);
}
function ExtractOperation(left, right) {
  const evaluated = EvaluateType(left);
  const canonical2 = IsUnion(evaluated) ? evaluated.anyOf : [evaluated];
  const remaining = ExtractUnion(canonical2, right);
  const result = EvaluateUnion(remaining);
  return result;
}

// node_modules/typebox/build/type/engine/extract/instantiate.mjs
function ExtractAction(left, right, options) {
  const result = CanInstantiate([left, right]) ? memory_exports.Update(ExtractOperation(left, right), {}, options) : ExtractDeferred(left, right, options);
  return result;
}
function ExtractInstantiate(context, state2, left, right, options) {
  const instantiatedLeft = InstantiateType(context, state2, left);
  const instantiatedRight = InstantiateType(context, state2, right);
  return ExtractAction(instantiatedLeft, instantiatedRight, options);
}

// node_modules/typebox/build/type/engine/helpers/keys_to_indexer.mjs
function KeysToLiterals(keys) {
  return keys.reduce((result, left) => {
    return IsLiteralValue(left) ? [...result, Literal(left)] : result;
  }, []);
}
function KeysToIndexer(keys) {
  const literals = KeysToLiterals(keys);
  const result = Union(literals);
  return result;
}

// node_modules/typebox/build/type/action/indexed.mjs
function IndexDeferred(type, indexer, options = {}) {
  return Deferred("Index", [type, indexer], options);
}
function Index(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return IndexAction(type, indexer, options);
}

// node_modules/typebox/build/type/engine/object/from_cyclic.mjs
function FromCyclic(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const result = FromType8(target);
  return result;
}

// node_modules/typebox/build/type/engine/object/from_dependent.mjs
function FromDependent(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType8(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/object/from_intersect.mjs
function CollapseIntersectProperties(left, right) {
  const leftKeys = guard_exports.Keys(left).filter((key) => !guard_exports.HasPropertyKey(right, key));
  const rightKeys = guard_exports.Keys(right).filter((key) => !guard_exports.HasPropertyKey(left, key));
  const sharedKeys = guard_exports.Keys(left).filter((key) => guard_exports.HasPropertyKey(right, key));
  const leftProperties = leftKeys.reduce((result, key) => ({ ...result, [key]: left[key] }), {});
  const rightProperties = rightKeys.reduce((result, key) => ({ ...result, [key]: right[key] }), {});
  const sharedProperties = sharedKeys.reduce((result, key) => ({ ...result, [key]: EvaluateIntersect([left[key], right[key]]) }), {});
  const unique = memory_exports.Assign(leftProperties, rightProperties);
  const shared = memory_exports.Assign(unique, sharedProperties);
  return shared;
}
function FromIntersect(types) {
  return types.reduce((result, left) => {
    return CollapseIntersectProperties(result, FromType8(left));
  }, {});
}

// node_modules/typebox/build/type/engine/object/from_object.mjs
function FromObject5(properties) {
  return properties;
}

// node_modules/typebox/build/type/engine/object/from_tuple.mjs
function FromTuple(types) {
  const object2 = TupleToObject(Tuple(types));
  const result = FromType8(object2);
  return result;
}

// node_modules/typebox/build/type/engine/object/from_union.mjs
function CollapseUnionProperties(left, right) {
  const sharedKeys = guard_exports.Keys(left).filter((key) => key in right);
  const result = sharedKeys.reduce((result2, key) => {
    return { ...result2, [key]: EvaluateUnion([left[key], right[key]]) };
  }, {});
  return result;
}
function ReduceVariants(types, result) {
  return guard_exports.ShiftLeft(types, (left, right) => ReduceVariants(right, CollapseUnionProperties(result, FromType8(left))), () => result);
}
function FromUnion3(types) {
  return guard_exports.ShiftLeft(types, (left, right) => ReduceVariants(right, FromType8(left)), () => Unreachable());
}

// node_modules/typebox/build/type/engine/object/from_type.mjs
function FromType8(type) {
  return IsCyclic(type) ? FromCyclic(type.$defs, type.$ref) : IsDependent(type) ? FromDependent(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect(type.allOf) : IsUnion(type) ? FromUnion3(type.anyOf) : IsTuple(type) ? FromTuple(type.items) : IsObject3(type) ? FromObject5(type.properties) : {};
}

// node_modules/typebox/build/type/engine/object/collapse.mjs
function CollapseToObject(type) {
  const properties = FromType8(type);
  const result = _Object_(properties);
  return result;
}

// node_modules/typebox/build/type/engine/helpers/keys.mjs
var integerKeyPattern = new RegExp("^(?:0|[1-9][0-9]*)$");
function ConvertToIntegerKey(value) {
  const normal = `${value}`;
  return integerKeyPattern.test(normal) ? parseInt(normal) : value;
}

// node_modules/typebox/build/type/engine/indexed/from_array.mjs
function NormalizeLiteral(value) {
  return Literal(ConvertToIntegerKey(value));
}
function NormalizeIndexerTypes(types) {
  return types.map((type) => NormalizeIndexer(type));
}
function NormalizeIndexer(type) {
  return IsIntersect(type) ? Intersect(NormalizeIndexerTypes(type.allOf)) : IsUnion(type) ? Union(NormalizeIndexerTypes(type.anyOf)) : IsLiteral(type) ? NormalizeLiteral(type.const) : type;
}
function FromArray4(type, indexer) {
  const normalizedIndexer = NormalizeIndexer(indexer);
  const check = Extends({}, normalizedIndexer, Number2());
  const result = (
    // indexer
    result_exports.IsExtendsTrueLike(check) ? type : IsLiteral(indexer) && guard_exports.IsEqual(indexer.const, "length") ? Number2() : Never()
  );
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_cyclic.mjs
function FromCyclic2(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const result = FromType9(target);
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_dependent.mjs
function FromDependent2(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType9(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_enum.mjs
function FromEnum(values) {
  const evaluated = EvaluateEnum(values);
  const result = FromType9(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_intersect.mjs
function FromIntersect2(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType9(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_literal.mjs
function FromLiteral4(value) {
  const result = [`${value}`];
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_template_literal.mjs
function FromTemplateLiteral2(pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType9(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/indexable/from_union.mjs
function FromUnion4(types) {
  return types.reduce((result, left) => {
    return [...result, ...FromType9(left)];
  }, []);
}

// node_modules/typebox/build/type/engine/indexable/from_type.mjs
function FromType9(type) {
  return IsCyclic(type) ? FromCyclic2(type.$defs, type.$ref) : IsDependent(type) ? FromDependent2(type.if, type.then, type.else) : IsEnum2(type) ? FromEnum(type.enum) : IsIntersect(type) ? FromIntersect2(type.allOf) : IsLiteral(type) ? FromLiteral4(type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral2(type.pattern) : IsUnion(type) ? FromUnion4(type.anyOf) : [];
}

// node_modules/typebox/build/type/engine/indexable/to_indexable_keys.mjs
function ToIndexableKeys(type) {
  const result = FromType9(type);
  return result;
}

// node_modules/typebox/build/type/engine/this/expand_this.mjs
function FromTypes5(properties, types) {
  return types.map((type) => FromType10(properties, type));
}
function FromType10(properties, type) {
  return IsArray3(type) ? _Array_(FromType10(properties, type.items)) : IsConstructor3(type) ? Constructor(FromTypes5(properties, type.parameters), FromType10(properties, type.instanceType)) : IsFunction3(type) ? _Function_(FromTypes5(properties, type.parameters), FromType10(properties, type.returnType)) : IsTuple(type) ? Tuple(FromTypes5(properties, type.items)) : IsUnion(type) ? Union(FromTypes5(properties, type.anyOf)) : IsIntersect(type) ? Intersect(FromTypes5(properties, type.allOf)) : IsThis(type) ? _Object_(properties) : type;
}
function ExpandThis(properties, type) {
  const result = FromType10(properties, type);
  return result;
}

// node_modules/typebox/build/type/engine/indexed/from_object.mjs
function IndexProperty(properties, key) {
  const selectedType = key in properties ? properties[key] : Never();
  const result = ExpandThis(properties, selectedType);
  return result;
}
function IndexProperties(properties, keys) {
  return keys.reduce((result, left) => {
    return [...result, IndexProperty(properties, left)];
  }, []);
}
function FromIndexer(properties, indexer) {
  const keys = ToIndexableKeys(indexer);
  const variants = IndexProperties(properties, keys);
  const result = EvaluateUnion(variants);
  return result;
}
var NumericKeyPattern = new RegExp(IntegerKey);
function NumericKeys(keys) {
  const result = keys.filter((key) => NumericKeyPattern.test(key));
  return result;
}
function FromIndexerNumber(properties) {
  const keys = PropertyKeys(properties);
  const numericKeys = NumericKeys(keys);
  const variants = IndexProperties(properties, numericKeys);
  const result = EvaluateUnion(variants);
  return result;
}
function FromObject6(properties, indexer) {
  const result = IsNumber4(indexer) ? FromIndexerNumber(properties) : FromIndexer(properties, indexer);
  return result;
}

// node_modules/typebox/build/type/engine/indexed/array_indexer.mjs
function ConvertLiteral(value) {
  return Literal(ConvertToIntegerKey(value));
}
function ArrayIndexerTypes(types) {
  return types.map((type) => FormatArrayIndexer(type));
}
function FormatArrayIndexer(type) {
  return IsIntersect(type) ? Intersect(ArrayIndexerTypes(type.allOf)) : IsUnion(type) ? Union(ArrayIndexerTypes(type.anyOf)) : IsLiteral(type) ? ConvertLiteral(type.const) : type;
}

// node_modules/typebox/build/type/engine/indexed/from_tuple.mjs
function IndexElementsWithIndexer(types, indexer) {
  return types.reduceRight((result, right, index3) => {
    const check = Extends({}, Literal(index3), indexer);
    return result_exports.IsExtendsTrueLike(check) ? [right, ...result] : result;
  }, []);
}
function FromTupleWithIndexer(types, indexer) {
  const formattedArrayIndexer = FormatArrayIndexer(indexer);
  const elements = IndexElementsWithIndexer(types, formattedArrayIndexer);
  return EvaluateUnionFast(elements);
}
function FromTupleWithoutIndexer(types) {
  return EvaluateUnionFast(types);
}
function FromTuple2(types, indexer) {
  return (
    // length (intrinsic)
    IsLiteral(indexer) && guard_exports.IsEqual(indexer.const, "length") ? Literal(types.length) : IsNumber4(indexer) || IsInteger3(indexer) ? FromTupleWithoutIndexer(types) : FromTupleWithIndexer(types, indexer)
  );
}

// node_modules/typebox/build/type/engine/indexed/from_type.mjs
function FromType11(type, indexer) {
  return IsArray3(type) ? FromArray4(type.items, indexer) : IsObject3(type) ? FromObject6(type.properties, indexer) : IsTuple(type) ? FromTuple2(type.items, indexer) : Never();
}

// node_modules/typebox/build/type/engine/indexed/instantiate.mjs
function NormalizeType(type) {
  const result = IsCyclic(type) || IsDependent(type) || IsIntersect(type) || IsUnion(type) ? CollapseToObject(type) : type;
  return result;
}
function IndexAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType11(NormalizeType(type), indexer), {}, options) : IndexDeferred(type, indexer, options);
  return result;
}
function IndexInstantiate(context, state2, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  const instantiatedIndexer = InstantiateType(context, state2, indexer);
  return IndexAction(instantiatedType, instantiatedIndexer, options);
}

// node_modules/typebox/build/type/action/instance_type.mjs
function InstanceTypeDeferred(type, options = {}) {
  return Deferred("InstanceType", [type], options);
}
function InstanceType(type, options = {}) {
  return InstanceTypeAction(type, options);
}

// node_modules/typebox/build/type/engine/instance_type/instantiate.mjs
function InstanceTypeOperation(type) {
  return IsConstructor3(type) ? type["instanceType"] : Never();
}
function InstanceTypeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(InstanceTypeOperation(type), {}, options) : InstanceTypeDeferred(type, options);
  return result;
}
function InstanceTypeInstantiate(context, state2, type, options = {}) {
  const instantiatedType = InstantiateType(context, state2, type);
  return InstanceTypeAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/keyof.mjs
function KeyOfDeferred(type, options = {}) {
  return Deferred("KeyOf", [type], options);
}
function KeyOf2(type, options = {}) {
  return KeyOfAction(type, options);
}

// node_modules/typebox/build/type/engine/keyof/from_any.mjs
function FromAny() {
  return Union([Number2(), String2(), Symbol2()]);
}

// node_modules/typebox/build/type/engine/keyof/from_array.mjs
function FromArray5(_type) {
  return Number2();
}

// node_modules/typebox/build/type/engine/keyof/from_object.mjs
function FromPropertyKeys(keys) {
  const result = keys.reduce((result2, left) => {
    return IsLiteralValue(left) ? [...result2, Literal(ConvertToIntegerKey(left))] : Unreachable();
  }, []);
  return result;
}
function FromObject7(properties) {
  const propertyKeys = guard_exports.Keys(properties);
  const variants = FromPropertyKeys(propertyKeys);
  const result = EvaluateUnionFast(variants);
  return result;
}

// node_modules/typebox/build/type/engine/keyof/from_record.mjs
function FromRecord2(type) {
  return RecordKey(type);
}

// node_modules/typebox/build/type/engine/keyof/from_tuple.mjs
function FromTuple3(types) {
  const result = types.map((_, index3) => Literal(index3));
  return EvaluateUnionFast(result);
}

// node_modules/typebox/build/type/engine/keyof/from_type.mjs
function FromType12(type) {
  return IsAny(type) ? FromAny() : IsArray3(type) ? FromArray5(type.items) : IsObject3(type) ? FromObject7(type.properties) : IsRecord(type) ? FromRecord2(type) : IsTuple(type) ? FromTuple3(type.items) : Never();
}

// node_modules/typebox/build/type/engine/keyof/instantiate.mjs
function NormalizeType2(type) {
  const result = IsCyclic(type) || IsDependent(type) || IsIntersect(type) || IsUnion(type) ? CollapseToObject(type) : type;
  return result;
}
function KeyOfAction(type, options) {
  return CanInstantiate([type]) ? memory_exports.Update(FromType12(NormalizeType2(type)), {}, options) : KeyOfDeferred(type, options);
}
function KeyOfInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return KeyOfAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/mapped.mjs
function MappedDeferred(identifier, type, as, property, options = {}) {
  return Deferred("Mapped", [identifier, type, as, property], options);
}
function Mapped(identifier, type, as, property, options = {}) {
  return MappedAction({}, State([], []), identifier, type, as, property, options);
}

// node_modules/typebox/build/type/engine/mapped/mapped_variants.mjs
function FromTemplateLiteral3(pattern) {
  const evaluated = EvaluateTemplateLiteral(pattern);
  const result = FromType13(evaluated);
  return result;
}
function FromUnion5(types) {
  return types.reduce((result, left) => {
    return [...result, ...FromType13(left)];
  }, []);
}
function FromEnum2(values) {
  const evaluated = EvaluateEnum(values);
  const result = FromType13(evaluated);
  return result;
}
function FromLiteral5(value) {
  const result = guard_exports.IsNumber(value) ? [Literal(`${value}`)] : [Literal(value)];
  return result;
}
function FromType13(type) {
  const result = IsEnum2(type) ? FromEnum2(type.enum) : IsLiteral(type) ? FromLiteral5(type.const) : IsTemplateLiteral(type) ? FromTemplateLiteral3(type.pattern) : IsUnion(type) ? FromUnion5(type.anyOf) : [type];
  return result;
}
function MappedVariants(type) {
  const result = FromType13(type);
  return result;
}

// node_modules/typebox/build/type/engine/mapped/mapped_operation.mjs
function CanonicalAs(instantiatedAs) {
  const result = IsTemplateLiteral(instantiatedAs) ? EvaluateTemplateLiteral(instantiatedAs.pattern) : instantiatedAs;
  return result;
}
function MappedVariant(context, state2, identifier, variant, as, property) {
  const variantContext = memory_exports.Assign(context, { [identifier["name"]]: variant });
  const instantiatedAs = InstantiateType(variantContext, state2, as);
  const canonicalAs = CanonicalAs(instantiatedAs);
  const instantiatedProperty = InstantiateType(variantContext, state2, property);
  return IsLiteralNumber(canonicalAs) || IsLiteralString(canonicalAs) ? { [canonicalAs.const]: instantiatedProperty } : {};
}
function MappedProperties(context, state2, identifier, variants, as, property) {
  return variants.reduce((result, left) => {
    return [...result, MappedVariant(context, state2, identifier, left, as, property)];
  }, []);
}
function MappedObjects(properties) {
  return properties.reduce((result, left) => {
    return [...result, _Object_(left)];
  }, []);
}
function MappedOperation(context, state2, identifier, type, as, property) {
  const variants = MappedVariants(type);
  const mappedProperties = MappedProperties(context, state2, identifier, variants, as, property);
  const mappedObjects = MappedObjects(mappedProperties);
  const result = EvaluateIntersect(mappedObjects);
  return result;
}

// node_modules/typebox/build/type/engine/mapped/instantiate.mjs
function MappedAction(context, state2, identifier, type, as, property, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(MappedOperation(context, state2, identifier, type, as, property), {}, options) : MappedDeferred(identifier, type, as, property, options);
  return result;
}
function MappedInstantiate(context, state2, identifier, type, as, property, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return MappedAction(context, state2, identifier, instantiatedType, as, property, options);
}

// node_modules/typebox/build/type/engine/module/instantiate.mjs
function InstantiateCyclics(context, declarations, cyclicKeys) {
  const declarationContext = memory_exports.Assign(context, declarations);
  const declarationKeys = guard_exports.Keys(declarations).filter((key) => cyclicKeys.includes(key));
  return declarationKeys.reduce((result, key) => {
    return { ...result, [key]: InstantiateCyclic(declarationContext, key, declarations[key]) };
  }, {});
}
function InstantiateNonCyclics(context, declarations, cyclicKeys) {
  const declarationContext = memory_exports.Assign(context, declarations);
  const declarationKeys = guard_exports.Keys(declarations).filter((key) => !cyclicKeys.includes(key));
  return declarationKeys.reduce((result, key) => {
    return { ...result, [key]: InstantiateType(declarationContext, State([], []), declarations[key]) };
  }, {});
}
function InstantiateModule(context, declarations, options) {
  const cyclicCandidates = CyclicCandidates(declarations);
  const instantiatedCyclics = InstantiateCyclics(context, declarations, cyclicCandidates);
  const instantiatedNonCyclics = InstantiateNonCyclics(context, declarations, cyclicCandidates);
  const instantiatedModule = { ...instantiatedCyclics, ...instantiatedNonCyclics };
  return memory_exports.Update(instantiatedModule, {}, options);
}
function ModuleInstantiate(context, _state, declarations, options) {
  const instantiatedModule = InstantiateModule(context, declarations, options);
  return instantiatedModule;
}

// node_modules/typebox/build/type/action/non_nullable.mjs
function NonNullableDeferred(type, options = {}) {
  return Deferred("NonNullable", [type], options);
}
function NonNullable(type, options = {}) {
  return NonNullableAction(type, options);
}

// node_modules/typebox/build/type/engine/non_nullable/instantiate.mjs
function NonNullableOperation(type) {
  const excluded2 = Union([Null(), Undefined()]);
  return ExcludeAction(type, excluded2, {});
}
function NonNullableAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(NonNullableOperation(type), {}, options) : NonNullableDeferred(type, options);
  return result;
}
function NonNullableInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return NonNullableAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/omit.mjs
function OmitDeferred(type, indexer, options = {}) {
  return Deferred("Omit", [type, indexer], options);
}
function Omit(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return OmitAction(type, indexer, options);
}

// node_modules/typebox/build/type/engine/indexable/to_indexable.mjs
function ToIndexable(type) {
  const collapsed = CollapseToObject(type);
  const result = IsObject3(collapsed) ? collapsed.properties : Unreachable();
  return result;
}

// node_modules/typebox/build/type/engine/omit/from_type.mjs
function FromKeys(properties, keys) {
  const result = guard_exports.Keys(properties).reduce((result2, key) => {
    return keys.includes(key) ? result2 : { ...result2, [key]: properties[key] };
  }, {});
  return result;
}
function FromType14(type, indexer) {
  const indexable = ToIndexable(type);
  const indexableKeys = ToIndexableKeys(indexer);
  const omitted = FromKeys(indexable, indexableKeys);
  const result = _Object_(omitted);
  return result;
}

// node_modules/typebox/build/type/engine/omit/instantiate.mjs
function OmitAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType14(type, indexer), {}, options) : OmitDeferred(type, indexer, options);
  return result;
}
function OmitInstantiate(context, state2, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  const instantiatedIndexer = InstantiateType(context, state2, indexer);
  return OmitAction(instantiatedType, instantiatedIndexer, options);
}

// node_modules/typebox/build/type/action/parameters.mjs
function ParametersDeferred(type, options = {}) {
  return Deferred("Parameters", [type], options);
}
function Parameters(type, options = {}) {
  return ParametersAction(type, options);
}

// node_modules/typebox/build/type/engine/parameters/instantiate.mjs
function ParametersOperation(type) {
  const parameters = IsFunction3(type) ? type["parameters"] : [];
  const instantiatedParameters = InstantiateElements({}, State([], []), parameters);
  const result = Tuple(instantiatedParameters);
  return result;
}
function ParametersAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ParametersOperation(type), {}, options) : ParametersDeferred(type, options);
  return result;
}
function ParametersInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return ParametersAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/partial.mjs
function PartialDeferred(type, options = {}) {
  return Deferred("Partial", [type], options);
}
function Partial(type, options = {}) {
  return PartialAction(type, options);
}

// node_modules/typebox/build/type/engine/partial/from_cyclic.mjs
function FromCyclic3(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType15(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}

// node_modules/typebox/build/type/engine/partial/from_dependent.mjs
function FromDependent3(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType15(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/partial/from_intersect.mjs
function FromIntersect3(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType15(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/partial/from_union.mjs
function FromUnion6(types) {
  const result = types.map((type) => FromType15(type));
  return Union(result);
}

// node_modules/typebox/build/type/engine/partial/from_object.mjs
function FromObject8(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: AddOptional(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}

// node_modules/typebox/build/type/engine/partial/from_type.mjs
function FromType15(type) {
  return IsCyclic(type) ? FromCyclic3(type.$defs, type.$ref) : IsDependent(type) ? FromDependent3(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect3(type.allOf) : IsUnion(type) ? FromUnion6(type.anyOf) : IsObject3(type) ? FromObject8(type.properties) : _Object_({});
}

// node_modules/typebox/build/type/engine/partial/instantiate.mjs
function PartialAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType15(type), {}, options) : PartialDeferred(type, options);
  return result;
}
function PartialInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return PartialAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/pick.mjs
function PickDeferred(type, indexer, options = {}) {
  return Deferred("Pick", [type, indexer], options);
}
function Pick(type, indexer_or_keys, options = {}) {
  const indexer = guard_exports.IsArray(indexer_or_keys) ? KeysToIndexer(indexer_or_keys) : indexer_or_keys;
  return PickAction(type, indexer, options);
}

// node_modules/typebox/build/type/engine/pick/from_type.mjs
function FromKeys2(properties, keys) {
  const result = guard_exports.Keys(properties).reduce((result2, key) => {
    return keys.includes(key) ? memory_exports.Assign(result2, { [key]: properties[key] }) : result2;
  }, {});
  return result;
}
function FromType16(type, indexer) {
  const indexable = ToIndexable(type);
  const keys = ToIndexableKeys(indexer);
  const applied = FromKeys2(indexable, keys);
  const result = _Object_(applied);
  return result;
}

// node_modules/typebox/build/type/engine/pick/instantiate.mjs
function PickAction(type, indexer, options) {
  const result = CanInstantiate([type, indexer]) ? memory_exports.Update(FromType16(type, indexer), {}, options) : PickDeferred(type, indexer, options);
  return result;
}
function PickInstantiate(context, state2, type, indexer, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  const instantiatedIndexer = InstantiateType(context, state2, indexer);
  return PickAction(instantiatedType, instantiatedIndexer, options);
}

// node_modules/typebox/build/type/action/readonly_object.mjs
function ReadonlyObjectDeferred(type, options = {}) {
  return Deferred("ReadonlyObject", [type], options);
}
function ReadonlyObject(type, options = {}) {
  return ReadonlyObjectAction(type, options);
}
var ReadonlyType = ReadonlyObject;

// node_modules/typebox/build/type/engine/readonly_object/from_array.mjs
function FromArray6(type) {
  const result = AddImmutable(_Array_(type));
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_cyclic.mjs
function FromCyclic4(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType17(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_dependent.mjs
function FromDependent4(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType17(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_intersect.mjs
function FromIntersect4(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType17(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_object.mjs
function FromObject9(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: AddReadonly(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_tuple.mjs
function FromTuple4(types) {
  const result = AddImmutable(Tuple(types));
  return result;
}

// node_modules/typebox/build/type/engine/readonly_object/from_union.mjs
function FromUnion7(types) {
  const result = types.map((type) => FromType17(type));
  return Union(result);
}

// node_modules/typebox/build/type/engine/readonly_object/from_type.mjs
function FromType17(type) {
  return IsArray3(type) ? FromArray6(type.items) : IsCyclic(type) ? FromCyclic4(type.$defs, type.$ref) : IsDependent(type) ? FromDependent4(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect4(type.allOf) : IsObject3(type) ? FromObject9(type.properties) : IsTuple(type) ? FromTuple4(type.items) : IsUnion(type) ? FromUnion7(type.anyOf) : type;
}

// node_modules/typebox/build/type/engine/readonly_object/instantiate.mjs
function ReadonlyObjectAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType17(type), {}, options) : ReadonlyObjectDeferred(type);
  return result;
}
function ReadonlyObjectInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return ReadonlyObjectAction(instantiatedType, options);
}

// node_modules/typebox/build/type/engine/ref/instantiate.mjs
function RefInstantiate(context, state2, type, ref) {
  return state2.visited.includes(ref) ? type : ref in context ? InstantiateType(context, State(state2["callstack"], [...state2["visited"], ref]), context[ref]) : type;
}

// node_modules/typebox/build/type/engine/required/from_cyclic.mjs
function FromCyclic5(defs, ref) {
  const target = CyclicTarget(defs, ref);
  const partial = FromType18(target);
  const result = Cyclic(memory_exports.Assign(defs, { [ref]: partial }), ref);
  return result;
}

// node_modules/typebox/build/type/engine/required/from_dependent.mjs
function FromDependent5(if_, then_, else_) {
  const evaluated = EvaluateDependent(if_, then_, else_);
  const result = FromType18(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/required/from_intersect.mjs
function FromIntersect5(types) {
  const evaluated = EvaluateIntersect(types);
  const result = FromType18(evaluated);
  return result;
}

// node_modules/typebox/build/type/engine/required/from_union.mjs
function FromUnion8(types) {
  const result = types.map((type) => FromType18(type));
  return Union(result);
}

// node_modules/typebox/build/type/engine/required/from_object.mjs
function FromObject10(properties) {
  const mapped = guard_exports.Keys(properties).reduce((result2, left) => {
    return { ...result2, [left]: RemoveOptional(properties[left]) };
  }, {});
  const result = _Object_(mapped);
  return result;
}

// node_modules/typebox/build/type/engine/required/from_type.mjs
function FromType18(type) {
  return IsCyclic(type) ? FromCyclic5(type.$defs, type.$ref) : IsDependent(type) ? FromDependent5(type.if, type.then, type.else) : IsIntersect(type) ? FromIntersect5(type.allOf) : IsUnion(type) ? FromUnion8(type.anyOf) : IsObject3(type) ? FromObject10(type.properties) : _Object_({});
}

// node_modules/typebox/build/type/action/required.mjs
function RequiredDeferred(type, options = {}) {
  return Deferred("Required", [type], options);
}
function Required(type, options = {}) {
  return RequiredAction(type, options);
}

// node_modules/typebox/build/type/engine/required/instantiate.mjs
function RequiredAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(FromType18(type), {}, options) : RequiredDeferred(type, options);
  return result;
}
function RequiredInstantiate(context, state2, type, options) {
  const instaniatedType = InstantiateType(context, state2, type);
  return RequiredAction(instaniatedType, options);
}

// node_modules/typebox/build/type/action/return_type.mjs
function ReturnTypeDeferred(type, options = {}) {
  return Deferred("ReturnType", [type], options);
}
function ReturnType(type, options = {}) {
  return ReturnTypeAction(type, options);
}

// node_modules/typebox/build/type/engine/return_type/instantiate.mjs
function ReturnTypeOperation(type) {
  return IsFunction3(type) ? type["returnType"] : Never();
}
function ReturnTypeAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(ReturnTypeOperation(type), {}, options) : ReturnTypeDeferred(type, options);
  return result;
}
function ReturnTypeInstantiate(context, state2, type, options = {}) {
  const instantiatedType = InstantiateType(context, state2, type);
  return ReturnTypeAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/with.mjs
function WithDeferred(type, options) {
  return Deferred("With", [type, options], {});
}
function With2(type, options) {
  return WithAction(type, options);
}

// node_modules/typebox/build/type/engine/with/instantiate.mjs
function WithAction(type, options) {
  const result = CanInstantiate([type]) ? memory_exports.Update(type, {}, options) : WithDeferred(type, options);
  return result;
}
function WithInstantiate(context, state2, type, options) {
  const instaniatedType = InstantiateType(context, state2, type);
  return WithAction(instaniatedType, options);
}

// node_modules/typebox/build/type/engine/rest/spread.mjs
function SpreadElement(type) {
  const result = IsRest(type) ? IsTuple(type.items) ? RestSpread(type.items.items) : IsInfer(type.items) ? [type] : IsRef2(type.items) ? [type] : [Never()] : [type];
  return result;
}
function RestSpread(types) {
  const result = types.reduce((result2, left) => {
    return [...result2, ...SpreadElement(left)];
  }, []);
  return result;
}

// node_modules/typebox/build/type/engine/instantiate.mjs
function State(callstack, visited2) {
  return { callstack, visited: visited2 };
}
function CanInstantiate(types) {
  return guard_exports.ShiftLeft(types, (left, right) => IsRef2(left) ? false : CanInstantiate(right), () => true);
}
function InstantiateProperties(context, state2, properties) {
  return guard_exports.Keys(properties).reduce((result, key) => {
    return { ...result, [key]: InstantiateType(context, state2, properties[key]) };
  }, {});
}
function InstantiateElements(context, state2, types) {
  const elements = InstantiateTypes(context, state2, types);
  const result = RestSpread(elements);
  return result;
}
function InstantiateTypes(context, state2, types) {
  return types.map((type) => InstantiateType(context, state2, type));
}
function WithModifiers(type, instantiatedType) {
  const withOptional = IsOptional(type) ? AddOptionalAction(instantiatedType, {}) : instantiatedType;
  const withReadonly = IsReadonly(type) ? AddReadonlyAction(withOptional, {}) : withOptional;
  const withImmutable = IsImmutable(type) ? AddImmutableAction(withReadonly, {}) : withReadonly;
  return withImmutable;
}
function InstantiateDeferred(context, state2, action, parameters, options) {
  return (
    // Modifiers
    guard_exports.IsEqual(action, "AddImmutable") ? AddImmutableInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "RemoveImmutable") ? RemoveImmutableInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "AddReadonly") ? AddReadonlyInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "RemoveReadonly") ? RemoveReadonlyInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "AddOptional") ? AddOptionalInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "RemoveOptional") ? RemoveOptionalInstantiate(context, state2, parameters[0], options) : (
      // Actions
      guard_exports.IsEqual(action, "Capitalize") ? CapitalizeInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Conditional") ? ConditionalInstantiate(context, state2, parameters[0], parameters[1], parameters[2], parameters[3], options) : guard_exports.IsEqual(action, "ConstructorParameters") ? ConstructorParametersInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Evaluate") ? EvaluateInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Exclude") ? ExcludeInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Extract") ? ExtractInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Index") ? IndexInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "InstanceType") ? InstanceTypeInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Interface") ? InterfaceInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "KeyOf") ? KeyOfInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Lowercase") ? LowercaseInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Mapped") ? MappedInstantiate(context, state2, parameters[0], parameters[1], parameters[2], parameters[3], options) : guard_exports.IsEqual(action, "Module") ? ModuleInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "NonNullable") ? NonNullableInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Pick") ? PickInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Parameters") ? ParametersInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Partial") ? PartialInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Omit") ? OmitInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "ReadonlyObject") ? ReadonlyObjectInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Record") ? RecordInstantiate(context, state2, parameters[0], parameters[1], options) : guard_exports.IsEqual(action, "Required") ? RequiredInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "ReturnType") ? ReturnTypeInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "TemplateLiteral") ? TemplateLiteralInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Uncapitalize") ? UncapitalizeInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "Uppercase") ? UppercaseInstantiate(context, state2, parameters[0], options) : guard_exports.IsEqual(action, "With") ? WithInstantiate(context, state2, parameters[0], parameters[1]) : Deferred(action, parameters, options)
    )
  );
}
function InstantiateImmediate(context, state2, type) {
  const instantiatedType = IsRef2(type) ? RefInstantiate(context, state2, type, type.$ref) : IsArray3(type) ? _Array_(InstantiateType(context, state2, type.items), ArrayOptions(type)) : IsCall(type) ? CallInstantiate(context, state2, type.target, type.arguments) : IsConstructor3(type) ? Constructor(InstantiateTypes(context, state2, type.parameters), InstantiateType(context, state2, type.instanceType), ConstructorOptions(type)) : IsFunction3(type) ? _Function_(InstantiateTypes(context, state2, type.parameters), InstantiateType(context, state2, type.returnType), FunctionOptions(type)) : IsDependent(type) ? Dependent(InstantiateType(context, state2, type.if), InstantiateType(context, state2, type.then), InstantiateType(context, state2, type.else), DependentOptions(type)) : IsIntersect(type) ? Intersect(InstantiateTypes(context, state2, type.allOf), IntersectOptions(type)) : IsObject3(type) ? _Object_(InstantiateProperties(context, state2, type.properties), ObjectOptions(type)) : IsRecord(type) ? RecordFromPattern(RecordPattern(type), InstantiateType(context, state2, RecordValue(type))) : IsRest(type) ? Rest(InstantiateType(context, state2, type.items)) : IsTuple(type) ? Tuple(InstantiateElements(context, state2, type.items), TupleOptions(type)) : IsUnion(type) ? Union(InstantiateTypes(context, state2, type.anyOf), UnionOptions(type)) : type;
  const withModifiers = WithModifiers(type, instantiatedType);
  return withModifiers;
}
function InstantiateType(context, state2, type) {
  const result = IsDeferred(type) ? InstantiateDeferred(context, state2, type.action, type.parameters, type.options) : InstantiateImmediate(context, state2, type);
  return result;
}
function Instantiate(context, type) {
  return InstantiateType(context, State([], []), type);
}

// node_modules/typebox/build/type/engine/immutable/instantiate_add.mjs
function AddImmutableOperation(type) {
  return memory_exports.Update(type, { "~immutable": true }, {});
}
function AddImmutableAction(type, options) {
  const result = memory_exports.Update(AddImmutableOperation(type), {}, options);
  return result;
}
function AddImmutableInstantiate(context, state2, type, options) {
  const instantiatedType = InstantiateType(context, state2, type);
  return AddImmutableAction(instantiatedType, options);
}

// node_modules/typebox/build/type/action/_add_immutable.mjs
function AddImmutableDeferred(type, options = {}) {
  return Deferred("AddImmutable", [type], options);
}
function AddImmutable(type, options = {}) {
  return AddImmutableAction(type, options);
}

// node_modules/typebox/build/type/action/evaluate.mjs
function EvaluateDeferred(type, options = {}) {
  return Deferred("Evaluate", [type], options);
}
function Evaluate2(type, options = {}) {
  return EvaluateAction(type, options);
}

// node_modules/typebox/build/type/action/module.mjs
function ModuleDeferred(declarations, options = {}) {
  return Deferred("Module", [declarations], options);
}
function Module2(declarations, options = {}) {
  return ModuleInstantiate({}, State([], []), declarations, options);
}

// node_modules/typebox/build/type/engine/priority/priority.mjs
function Comparer(left, right) {
  const compareResult = Compare(left, right);
  return guard_exports.IsEqual(compareResult, CompareResultRightInside) ? 1 : guard_exports.IsEqual(compareResult, CompareResultDisjoint) ? 1 : 0;
}
function Insert(type, types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => guard_exports.IsEqual(Comparer(type, left), 1) ? Insert(type, right, [...result, left]) : [...result, type, ...types], () => [...result, type]);
}
function Sort(types, result = []) {
  return guard_exports.ShiftLeft(types, (left, right) => Sort(right, Insert(left, result)), () => result);
}
function Priority(types) {
  const result = Sort(types);
  return result;
}

// node_modules/typebox/build/type/script/script.mjs
function Script2(...args) {
  const [context, input, options] = arguments_exports.Match(args, {
    2: (script, options2) => guard_exports.IsString(script) ? [{}, script, options2] : [script, options2, {}],
    3: (context2, script, options2) => [context2, script, options2],
    1: (script) => [{}, script, {}]
  });
  const result = Script(input);
  const parsed = guard_exports.IsArray(result) && guard_exports.IsEqual(result.length, 2) ? InstantiateType(context, State([], []), result[0]) : Never();
  return memory_exports.Update(parsed, {}, options);
}

// node_modules/typebox/build/value/clean/from_array.mjs
function FromArray7(context, type, value) {
  if (!guard_exports.IsArray(value))
    return value;
  return value.map((value2) => FromType19(context, type.items, value2));
}

// node_modules/typebox/build/value/clean/from_cyclic.mjs
function FromCyclic6(context, type, value) {
  return FromType19({ ...context, ...type.$defs }, Ref2(type.$ref), value);
}

// node_modules/typebox/build/value/clean/from_intersect.mjs
function EvaluateIntersection(context, type) {
  const additionalProperties = guard_exports.HasPropertyKey(type, "unevaluatedProperties") ? { additionalProperties: type.unevaluatedProperties } : {};
  const instantiated = Instantiate(context, type);
  const evaluated = Evaluate2(instantiated);
  return IsObject3(evaluated) ? With2(evaluated, additionalProperties) : evaluated;
}
function FromIntersect6(context, type, value) {
  const evaluated = EvaluateIntersection(context, type);
  return FromType19(context, evaluated, value);
}

// node_modules/typebox/build/value/clean/additional.mjs
function GetAdditionalProperties(type) {
  const additionalProperties = guard_exports.HasPropertyKey(type, "additionalProperties") ? type.additionalProperties : void 0;
  return additionalProperties;
}

// node_modules/typebox/build/value/clean/from_object.mjs
function FromObject11(context, type, value) {
  if (!guard_exports.IsObject(value) || guard_exports.IsArray(value))
    return value;
  const additionalProperties = GetAdditionalProperties(type);
  for (const key of guard_exports.Keys(value)) {
    if (guard_exports.HasPropertyKey(type.properties, key)) {
      value[key] = FromType19(context, type.properties[key], value[key]);
      continue;
    }
    const unknownCheck = (
      // 1. additionalProperties: true
      guard_exports.IsBoolean(additionalProperties) && guard_exports.IsEqual(additionalProperties, true) || IsSchema2(additionalProperties) && Check2(context, additionalProperties, value[key])
    );
    if (unknownCheck) {
      value[key] = FromType19(context, additionalProperties, value[key]);
      continue;
    }
    delete value[key];
  }
  return value;
}

// node_modules/typebox/build/value/clean/from_record.mjs
function FromRecord3(context, type, value) {
  if (!guard_exports.IsObject(value))
    return value;
  const additionalProperties = GetAdditionalProperties(type);
  const [recordPattern, recordValue] = [new RegExp(RecordPattern(type)), RecordValue(type)];
  for (const key of guard_exports.Keys(value)) {
    if (recordPattern.test(key)) {
      value[key] = FromType19(context, recordValue, value[key]);
      continue;
    }
    const unknownCheck = (
      // 1. additionalProperties: true
      guard_exports.IsBoolean(additionalProperties) && guard_exports.IsEqual(additionalProperties, true) || IsSchema2(additionalProperties) && Check2(context, additionalProperties, value[key])
    );
    if (unknownCheck) {
      value[key] = FromType19(context, additionalProperties, value[key]);
      continue;
    }
    delete value[key];
  }
  return value;
}

// node_modules/typebox/build/value/clean/from_ref.mjs
function FromRef5(context, type, value) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType19(context, context[type.$ref], value) : value;
}

// node_modules/typebox/build/value/clean/from_tuple.mjs
function FromTuple5(context, schema, value) {
  if (!guard_exports.IsArray(value))
    return value;
  const length = Math.min(value.length, schema.items.length);
  for (let index3 = 0; index3 < length; index3++) {
    value[index3] = FromType19(context, schema.items[index3], value[index3]);
  }
  return guard_exports.IsGreaterThan(value.length, length) ? value.slice(0, length) : value;
}

// node_modules/typebox/build/value/clone/clone.mjs
function Clone2(value) {
  return Clone(value);
}

// node_modules/typebox/build/value/clean/from_union.mjs
function FromUnion9(context, type, value) {
  for (const schema of type.anyOf) {
    const clean = FromType19(context, schema, Clone2(value));
    if (Check2(context, schema, clean))
      return clean;
  }
  return value;
}

// node_modules/typebox/build/value/clean/from_type.mjs
function FromType19(context, type, value) {
  return IsArray3(type) ? FromArray7(context, type, value) : IsCyclic(type) ? FromCyclic6(context, type, value) : IsIntersect(type) ? FromIntersect6(context, type, value) : IsObject3(type) ? FromObject11(context, type, value) : IsRecord(type) ? FromRecord3(context, type, value) : IsRef2(type) ? FromRef5(context, type, value) : IsTuple(type) ? FromTuple5(context, type, value) : IsUnion(type) ? FromUnion9(context, type, value) : value;
}

// node_modules/typebox/build/value/shared/union_priority_sort.mjs
function Modifiers(type, next) {
  for (const key of guard_default.Keys(type)) {
    if (guard_default.HasPropertyKey(next, key))
      continue;
    next[key] = type[key];
  }
  return next;
}
function FromProperties4(properties) {
  const result = {};
  for (const key of guard_default.Keys(properties))
    result[key] = FromType20(properties[key]);
  return result;
}
function FromPriorityTypes(types) {
  return FromTypes6(Priority(types));
}
function FromTypes6(types) {
  return types.map((type) => FromType20(type));
}
function FromType20(type) {
  const next = IsArray3(type) ? _Array_(FromType20(type.items), ArrayOptions(type)) : IsIntersect(type) ? Intersect(FromTypes6(type.allOf)) : IsUnion(type) ? Union(FromPriorityTypes(type.anyOf)) : IsObject3(type) ? _Object_(FromProperties4(type.properties)) : IsRecord(type) ? Record(RecordKey(type), FromType20(RecordValue(type))) : IsTuple(type) ? Tuple(FromTypes6(type.items)) : type;
  return Modifiers(type, next);
}
function UnionPrioritySort(type) {
  const result = FromType20(type);
  return result;
}

// node_modules/typebox/build/value/clean/clean.mjs
function Clean(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  const sorted = settings_exports.Get().unionPrioritySort ? UnionPrioritySort(type) : type;
  return FromType19(context, sorted, value);
}

// node_modules/typebox/build/value/convert/try/try.mjs
var try_exports = {};
__export(try_exports, {
  Fail: () => Fail,
  IsOk: () => IsOk,
  Ok: () => Ok,
  TryArray: () => TryArray,
  TryBigInt: () => TryBigInt,
  TryBoolean: () => TryBoolean,
  TryNull: () => TryNull,
  TryNumber: () => TryNumber,
  TryString: () => TryString,
  TryUndefined: () => TryUndefined
});

// node_modules/typebox/build/value/convert/try/try_result.mjs
function IsOk(value) {
  return guard_exports.IsObject(value) && guard_exports.HasPropertyKey(value, "value");
}
function Ok(value) {
  return { value };
}
function Fail() {
  return void 0;
}

// node_modules/typebox/build/value/convert/try/try_array.mjs
function TryArray(value) {
  return guard_exports.IsArray(value) ? Ok(value) : Ok([value]);
}

// node_modules/typebox/build/value/convert/try/try_bigint.mjs
function FromBoolean2(value) {
  return guard_exports.IsEqual(value, true) ? Ok(BigInt(1)) : Ok(BigInt(0));
}
var bigintPattern = /^-?(0|[1-9]\d*)n$/;
var decimalPattern = /^-?(0|[1-9]\d*)\.\d+$/;
var integerPattern = /^-?(0|[1-9]\d*)$/;
function IsStringBigIntLike(value) {
  return bigintPattern.test(value);
}
function IsStringDecimalLike(value) {
  return decimalPattern.test(value);
}
function IsStringIntegerLike(value) {
  return integerPattern.test(value);
}
function FromString2(value) {
  const lowercase = value.toLowerCase();
  return IsStringBigIntLike(value) ? Ok(BigInt(value.slice(0, value.length - 1))) : IsStringDecimalLike(value) ? Ok(BigInt(value.split(".")[0])) : IsStringIntegerLike(value) ? Ok(BigInt(value)) : guard_exports.IsEqual(lowercase, "false") ? Ok(BigInt(0)) : guard_exports.IsEqual(lowercase, "true") ? Ok(BigInt(1)) : Fail();
}
function TryBigInt(value) {
  return guard_exports.IsBigInt(value) ? Ok(value) : guard_exports.IsBoolean(value) ? FromBoolean2(value) : guard_exports.IsNumber(value) ? Ok(BigInt(Math.trunc(value))) : guard_exports.IsNull(value) ? Ok(BigInt(0)) : guard_exports.IsString(value) ? FromString2(value) : guard_exports.IsUndefined(value) ? Ok(BigInt(0)) : Fail();
}

// node_modules/typebox/build/value/convert/try/try_boolean.mjs
function FromBigInt2(value) {
  return guard_exports.IsEqual(value, BigInt(0)) ? Ok(false) : guard_exports.IsEqual(value, BigInt(1)) ? Ok(true) : Fail();
}
function FromNumber2(value) {
  return guard_exports.IsEqual(value, 0) ? Ok(false) : guard_exports.IsEqual(value, 1) ? Ok(true) : Fail();
}
function FromString3(value) {
  return guard_exports.IsEqual(value.toLowerCase(), "false") ? Ok(false) : guard_exports.IsEqual(value.toLowerCase(), "true") ? Ok(true) : guard_exports.IsEqual(value, "0") ? Ok(false) : guard_exports.IsEqual(value, "1") ? Ok(true) : Fail();
}
function TryBoolean(value) {
  return guard_exports.IsBigInt(value) ? FromBigInt2(value) : guard_exports.IsBoolean(value) ? Ok(value) : guard_exports.IsNumber(value) ? FromNumber2(value) : guard_exports.IsNull(value) ? Ok(false) : guard_exports.IsString(value) ? FromString3(value) : guard_exports.IsUndefined(value) ? Ok(false) : Fail();
}

// node_modules/typebox/build/value/convert/try/try_null.mjs
function FromBigInt3(value) {
  return guard_exports.IsEqual(value, BigInt(0)) ? Ok(null) : Fail();
}
function FromBoolean3(value) {
  return guard_exports.IsEqual(value, false) ? Ok(null) : Fail();
}
function FromNumber3(value) {
  return guard_exports.IsEqual(value, 0) ? Ok(null) : Fail();
}
function FromString4(value) {
  const lowercase = value.toLowerCase();
  const predicate = guard_exports.IsEqual(lowercase, "undefined") || guard_exports.IsEqual(lowercase, "null") || guard_exports.IsEqual(value, "") || guard_exports.IsEqual(value, "0");
  return predicate ? Ok(null) : Fail();
}
function TryNull(value) {
  return guard_exports.IsBigInt(value) ? FromBigInt3(value) : guard_exports.IsBoolean(value) ? FromBoolean3(value) : guard_exports.IsNumber(value) ? FromNumber3(value) : guard_exports.IsNull(value) ? Ok(null) : guard_exports.IsString(value) ? FromString4(value) : guard_exports.IsUndefined(value) ? Ok(null) : Fail();
}

// node_modules/typebox/build/value/convert/try/try_number.mjs
var maxBigInt = BigInt(Number.MAX_SAFE_INTEGER);
var minBigInt = BigInt(Number.MIN_SAFE_INTEGER);
function FromBigInt4(value) {
  return value <= maxBigInt && value >= minBigInt ? Ok(Number(value)) : Fail();
}
function FromBoolean4(value) {
  return Ok(value ? 1 : 0);
}
function FromString5(value) {
  const coerced = +value;
  if (guard_exports.IsNumber(coerced))
    return Ok(coerced);
  const lowercase = value.toLowerCase();
  if (guard_exports.IsEqual(lowercase, "false"))
    return Ok(0);
  if (guard_exports.IsEqual(lowercase, "true"))
    return Ok(1);
  const result = TryBigInt(value);
  if (IsOk(result))
    return result.value <= maxBigInt && result.value >= minBigInt ? Ok(Number(result.value)) : Fail();
  return Fail();
}
function TryNumber(value) {
  return guard_exports.IsBigInt(value) ? FromBigInt4(value) : guard_exports.IsBoolean(value) ? FromBoolean4(value) : guard_exports.IsNumber(value) ? Ok(value) : guard_exports.IsNull(value) ? Ok(0) : guard_exports.IsString(value) ? FromString5(value) : guard_exports.IsUndefined(value) ? Ok(0) : Fail();
}

// node_modules/typebox/build/value/convert/try/try_string.mjs
function TryString(value) {
  return guard_exports.IsBigInt(value) ? Ok(value.toString()) : guard_exports.IsBoolean(value) ? Ok(value.toString()) : guard_exports.IsNumber(value) ? Ok(value.toString()) : guard_exports.IsNull(value) ? Ok("null") : guard_exports.IsString(value) ? Ok(value) : guard_exports.IsUndefined(value) ? Ok("") : Fail();
}

// node_modules/typebox/build/value/convert/try/try_undefined.mjs
function FromBigInt5(value) {
  return guard_exports.IsEqual(value, BigInt(0)) ? Ok(void 0) : Fail();
}
function FromBoolean5(value) {
  return guard_exports.IsEqual(value, false) ? Ok(void 0) : Fail();
}
function FromNumber4(value) {
  return guard_exports.IsEqual(value, 0) ? Ok(void 0) : Fail();
}
function FromString6(value) {
  const lowercase = value.toLowerCase();
  const predicate = guard_exports.IsEqual(lowercase, "undefined") || guard_exports.IsEqual(lowercase, "null") || guard_exports.IsEqual(value, "") || guard_exports.IsEqual(value, "0");
  return predicate ? Ok(void 0) : Fail();
}
function TryUndefined(value) {
  return guard_exports.IsBigInt(value) ? FromBigInt5(value) : guard_exports.IsBoolean(value) ? FromBoolean5(value) : guard_exports.IsNumber(value) ? FromNumber4(value) : guard_exports.IsNull(value) ? Ok(void 0) : guard_exports.IsString(value) ? FromString6(value) : guard_exports.IsUndefined(value) ? Ok(value) : Fail();
}

// node_modules/typebox/build/value/convert/from_array.mjs
function FromArray8(context, type, value) {
  const result = try_exports.TryArray(value);
  return result.value.map((value2) => FromType21(context, type.items, value2));
}

// node_modules/typebox/build/value/convert/from_bigint.mjs
function FromBigInt6(_context, _type, value) {
  const result = try_exports.TryBigInt(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_boolean.mjs
function FromBoolean6(_context, _type, value) {
  const result = try_exports.TryBoolean(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_cyclic.mjs
function FromCyclic7(context, type, value) {
  return FromType21({ ...context, ...type.$defs }, Ref2(type.$ref), value);
}

// node_modules/typebox/build/value/convert/from_enum.mjs
function FromEnum3(context, type, value) {
  return FromType21(context, Evaluate2(type), value);
}

// node_modules/typebox/build/value/convert/from_integer.mjs
function FromInteger(_context, _type, value) {
  const result = try_exports.TryNumber(value);
  return try_exports.IsOk(result) ? Math.trunc(result.value) : value;
}

// node_modules/typebox/build/value/convert/from_intersect.mjs
function FromIntersect7(context, type, value) {
  const instantiated = Instantiate(context, type);
  const evaluated = Evaluate2(instantiated);
  return FromType21(context, evaluated, value);
}

// node_modules/typebox/build/value/convert/from_literal.mjs
function FromLiteralBigInt(_context, type, value) {
  const result = try_exports.TryBigInt(value);
  return try_exports.IsOk(result) && guard_exports.IsEqual(type.const, result.value) ? result.value : value;
}
function FromLiteralBoolean(_context, type, value) {
  const result = try_exports.TryBoolean(value);
  return try_exports.IsOk(result) && guard_exports.IsEqual(type.const, result.value) ? result.value : value;
}
function FromLiteralNumber(_context, type, value) {
  const result = try_exports.TryNumber(value);
  return try_exports.IsOk(result) && guard_exports.IsEqual(type.const, result.value) ? result.value : value;
}
function FromLiteralString(_context, type, value) {
  const result = try_exports.TryString(value);
  return try_exports.IsOk(result) && guard_exports.IsEqual(type.const, result.value) ? result.value : value;
}
function FromLiteral6(context, type, value) {
  if (guard_exports.IsEqual(type.const, value))
    return value;
  return IsLiteralBigInt(type) ? FromLiteralBigInt(context, type, value) : IsLiteralBoolean(type) ? FromLiteralBoolean(context, type, value) : IsLiteralNumber(type) ? FromLiteralNumber(context, type, value) : IsLiteralString(type) ? FromLiteralString(context, type, value) : Unreachable();
}

// node_modules/typebox/build/value/convert/from_null.mjs
function FromNull2(_context, _type, value) {
  const result = try_exports.TryNull(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_number.mjs
function FromNumber5(_context, _type, value) {
  const result = try_exports.TryNumber(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_additional.mjs
function FromAdditionalProperties(context, entries, additionalProperties, value) {
  const keys = guard_exports.Keys(value);
  for (const [regexp, _] of entries) {
    for (const key of keys) {
      if (!regexp.test(key)) {
        value[key] = FromType21(context, additionalProperties, value[key]);
      }
    }
  }
  return value;
}

// node_modules/typebox/build/value/shared/optional_undefined.mjs
function IsOptionalUndefined(property, key, value) {
  return IsOptional(property) && guard_exports.IsUndefined(value[key]);
}

// node_modules/typebox/build/value/convert/from_object.mjs
function FromProperties5(context, type, value) {
  const entries = guard_exports.EntriesRegExp(type.properties);
  const keys = guard_exports.Keys(value);
  for (const [regexp, property] of entries) {
    for (const key of keys) {
      if (!regexp.test(key) || IsOptionalUndefined(property, key, value))
        continue;
      value[key] = FromType21(context, property, value[key]);
    }
  }
  return guard_exports.HasPropertyKey(type, "additionalProperties") && guard_exports.IsObject(type.additionalProperties) ? FromAdditionalProperties(context, entries, type.additionalProperties, value) : value;
}
function FromObject12(context, type, value) {
  return guard_exports.IsObjectNotArray(value) ? FromProperties5(context, type, value) : value;
}

// node_modules/typebox/build/value/convert/from_record.mjs
function FromPatternProperties(context, type, value) {
  const entries = guard_exports.EntriesRegExp(type.patternProperties);
  const keys = guard_exports.Keys(value);
  for (const [regexp, schema] of entries) {
    for (const key of keys) {
      if (regexp.test(key)) {
        value[key] = FromType21(context, schema, value[key]);
      }
    }
  }
  return guard_exports.HasPropertyKey(type, "additionalProperties") && guard_exports.IsObject(type.additionalProperties) ? FromAdditionalProperties(context, entries, type.additionalProperties, value) : value;
}
function FromRecord4(context, type, value) {
  return guard_exports.IsObjectNotArray(value) ? FromPatternProperties(context, type, value) : value;
}

// node_modules/typebox/build/value/convert/from_ref.mjs
function FromRef6(context, type, value) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType21(context, context[type.$ref], value) : value;
}

// node_modules/typebox/build/value/convert/from_string.mjs
function FromString7(_context, _type, value) {
  const result = try_exports.TryString(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_template_literal.mjs
function FromTemplateLiteral4(context, type, value) {
  return FromType21(context, Evaluate2(type), value);
}

// node_modules/typebox/build/value/convert/from_tuple.mjs
function FromTuple6(context, type, value) {
  if (!guard_exports.IsArray(value))
    return value;
  for (let index3 = 0; index3 < Math.min(type.items.length, value.length); index3++) {
    value[index3] = FromType21(context, type.items[index3], value[index3]);
  }
  return value;
}

// node_modules/typebox/build/value/convert/from_undefined.mjs
function FromUndefined2(_context, _type, value) {
  const result = try_exports.TryUndefined(value);
  return try_exports.IsOk(result) ? result.value : value;
}

// node_modules/typebox/build/value/convert/from_union.mjs
function FromUnion10(context, type, value) {
  const matched = type.anyOf.some((type2) => Check2(context, type2, value));
  if (matched)
    return value;
  const candidates = type.anyOf.map((type2) => FromType21(context, type2, Clone2(value)));
  const selected = candidates.find((value2) => Check2(context, type, value2));
  return guard_exports.IsUndefined(selected) ? value : selected;
}

// node_modules/typebox/build/value/convert/from_void.mjs
function FromVoid(_context, _type, value) {
  const result = try_exports.TryUndefined(value);
  return try_exports.IsOk(result) ? void 0 : value;
}

// node_modules/typebox/build/value/convert/from_type.mjs
function FromType21(context, type, value) {
  return IsArray3(type) ? FromArray8(context, type, value) : IsBigInt3(type) ? FromBigInt6(context, type, value) : IsBoolean4(type) ? FromBoolean6(context, type, value) : IsCyclic(type) ? FromCyclic7(context, type, value) : IsEnum2(type) ? FromEnum3(context, type, value) : IsInteger3(type) ? FromInteger(context, type, value) : IsIntersect(type) ? FromIntersect7(context, type, value) : IsLiteral(type) ? FromLiteral6(context, type, value) : IsNull3(type) ? FromNull2(context, type, value) : IsNumber4(type) ? FromNumber5(context, type, value) : IsObject3(type) ? FromObject12(context, type, value) : IsRecord(type) ? FromRecord4(context, type, value) : IsRef2(type) ? FromRef6(context, type, value) : IsString4(type) ? FromString7(context, type, value) : IsTemplateLiteral(type) ? FromTemplateLiteral4(context, type, value) : IsTuple(type) ? FromTuple6(context, type, value) : IsUndefined3(type) ? FromUndefined2(context, type, value) : IsUnion(type) ? FromUnion10(context, type, value) : IsVoid(type) ? FromVoid(context, type, value) : value;
}

// node_modules/typebox/build/value/convert/convert.mjs
function Convert(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  return FromType21(context, type, value);
}

// node_modules/typebox/build/value/default/from_array.mjs
function FromArray9(context, type, value) {
  if (!guard_exports.IsArray(value))
    return value;
  for (let i = 0; i < value.length; i++) {
    value[i] = FromType22(context, type.items, value[i]);
  }
  return value;
}

// node_modules/typebox/build/value/default/from_cyclic.mjs
function FromCyclic8(context, type, value) {
  return FromType22({ ...context, ...type.$defs }, Ref2(type.$ref), value);
}

// node_modules/typebox/build/value/default/from_default.mjs
function FromDefault(type, value) {
  if (!guard_exports.IsUndefined(value))
    return value;
  return guard_exports.IsFunction(type.default) ? type.default() : Clone2(type.default);
}

// node_modules/typebox/build/value/default/from_intersect.mjs
function FromIntersect8(context, type, value) {
  const instantiated = Instantiate(context, type);
  const evaluated = Evaluate2(instantiated);
  return FromType22(context, evaluated, value);
}

// node_modules/typebox/build/value/default/from_object.mjs
function FromObject13(context, type, value) {
  if (!guard_exports.IsObject(value))
    return value;
  const knownPropertyKeys = guard_exports.Keys(type.properties);
  for (const key of knownPropertyKeys) {
    const propertyValue = FromType22(context, type.properties[key], value[key]);
    const isUnassignableUndefined = guard_exports.IsUndefined(propertyValue) && (IsOptional(type.properties[key]) || !guard_exports.HasPropertyKey(type.properties[key], "default"));
    if (isUnassignableUndefined)
      continue;
    value[key] = propertyValue;
  }
  if (!IsAdditionalProperties(type) || guard_exports.IsBoolean(type.additionalProperties))
    return value;
  for (const key of guard_exports.Keys(value)) {
    if (knownPropertyKeys.includes(key))
      continue;
    value[key] = FromType22(context, type.additionalProperties, value[key]);
  }
  return value;
}

// node_modules/typebox/build/value/default/from_record.mjs
function FromRecord5(context, type, value) {
  if (!guard_exports.IsObject(value))
    return value;
  const [recordKey, recordValue] = [new RegExp(RecordPattern(type)), RecordValue(type)];
  for (const key of guard_exports.Keys(value)) {
    if (!(recordKey.test(key) && IsDefault(recordValue)))
      continue;
    value[key] = FromType22(context, recordValue, value[key]);
  }
  if (!IsAdditionalProperties(type))
    return value;
  for (const key of guard_exports.Keys(value)) {
    if (recordKey.test(key))
      continue;
    value[key] = FromType22(context, type.additionalProperties, value[key]);
  }
  return value;
}

// node_modules/typebox/build/value/default/from_ref.mjs
function FromRef7(context, type, value) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType22(context, context[type.$ref], value) : value;
}

// node_modules/typebox/build/value/default/from_tuple.mjs
function FromTuple7(context, schema, value) {
  if (!guard_exports.IsArray(value))
    return value;
  const [items, max] = [schema.items, Math.max(schema.items.length, value.length)];
  for (let i = 0; i < max; i++) {
    if (i < items.length)
      value[i] = FromType22(context, items[i], value[i]);
  }
  return value;
}

// node_modules/typebox/build/value/default/from_union.mjs
function FromUnion11(context, schema, value) {
  for (const inner of schema.anyOf) {
    const result = FromType22(context, inner, Clone2(value));
    if (Check2(context, inner, result)) {
      return result;
    }
  }
  return value;
}

// node_modules/typebox/build/value/default/from_type.mjs
function FromType22(context, type, value) {
  const defaulted = IsDefault(type) ? FromDefault(type, value) : value;
  return IsArray3(type) ? FromArray9(context, type, defaulted) : IsCyclic(type) ? FromCyclic8(context, type, defaulted) : IsIntersect(type) ? FromIntersect8(context, type, defaulted) : IsObject3(type) ? FromObject13(context, type, defaulted) : IsRecord(type) ? FromRecord5(context, type, defaulted) : IsRef2(type) ? FromRef7(context, type, defaulted) : IsTuple(type) ? FromTuple7(context, type, defaulted) : IsUnion(type) ? FromUnion11(context, type, defaulted) : defaulted;
}

// node_modules/typebox/build/value/default/default.mjs
function Default(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  return FromType22(context, type, value);
}

// node_modules/typebox/build/value/pipeline/pipeline.mjs
function Pipeline(pipeline) {
  return (...args) => {
    const [context, type, value] = arguments_exports.Match(args, {
      3: (context2, type2, value2) => [context2, type2, value2],
      2: (type2, value2) => [{}, type2, value2]
    });
    return pipeline.reduce((result, func) => func(context, type, result), value);
  };
}

// node_modules/typebox/build/value/codec/callback.mjs
function Decode3(_context, type, value) {
  return type["~codec"].decode(value);
}
function Encode3(_context, type, value) {
  return type["~codec"].encode(value);
}
function Callback(direction, context, type, value) {
  if (!IsCodec(type))
    return value;
  return guard_exports.IsEqual(direction, "Decode") ? Decode3(context, type, value) : Encode3(context, type, value);
}

// node_modules/typebox/build/value/codec/from_array.mjs
function Decode4(direction, context, type, value) {
  if (!guard_exports.IsArray(value))
    return value;
  for (let i = 0; i < value.length; i++) {
    value[i] = FromType23(direction, context, type.items, value[i]);
  }
  return Callback(direction, context, type, value);
}
function Encode4(direction, context, type, value) {
  const exterior = Callback(direction, context, type, value);
  if (!guard_exports.IsArray(exterior))
    return exterior;
  for (let i = 0; i < exterior.length; i++) {
    exterior[i] = FromType23(direction, context, type.items, exterior[i]);
  }
  return exterior;
}
function FromArray10(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode4(direction, context, type, value) : Encode4(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_cyclic.mjs
function FromCyclic9(direction, context, type, value) {
  value = FromType23(direction, { ...context, ...type.$defs }, Ref2(type.$ref), value);
  return Callback(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_intersect.mjs
function MergeInteriors(interiors) {
  return interiors.reduce((results, interior) => ({ ...results, ...interior }), {});
}
function NonMatchingInterior(value, interiors) {
  for (const interior of interiors)
    if (!guard_exports.IsDeepEqual(value, interior))
      return interior;
  return value;
}
function Decode5(direction, context, type, value) {
  if (guard_exports.IsEqual(type.allOf.length, 0))
    return Callback(direction, context, type, value);
  const interiors = type.allOf.map((schema) => FromType23(direction, context, schema, Clean(schema, Clone2(value))));
  const structural = interiors.every((result) => guard_exports.IsObject(result));
  const exterior = structural ? MergeInteriors(interiors) : NonMatchingInterior(value, interiors);
  return Callback(direction, context, type, exterior);
}
function Encode5(direction, context, type, value) {
  if (guard_exports.IsEqual(type.allOf.length, 0))
    return Callback(direction, context, type, value);
  const exterior = Callback(direction, context, type, value);
  const interiors = type.allOf.map((schema) => FromType23(direction, context, schema, Clean(schema, Clone2(exterior))));
  const structural = interiors.every((result) => guard_exports.IsObject(result));
  if (structural)
    return MergeInteriors(interiors);
  return NonMatchingInterior(exterior, interiors);
}
function FromIntersect9(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode5(direction, context, type, value) : Encode5(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_object.mjs
function Decode6(direction, context, type, value) {
  if (!guard_exports.IsObjectNotArray(value))
    return value;
  for (const key of guard_exports.Keys(type.properties)) {
    if (!guard_exports.HasPropertyKey(value, key) || IsOptionalUndefined(type.properties[key], key, value))
      continue;
    value[key] = FromType23(direction, context, type.properties[key], value[key]);
  }
  return Callback(direction, context, type, value);
}
function Encode6(direction, context, type, value) {
  const exterior = Callback(direction, context, type, value);
  if (!guard_exports.IsObjectNotArray(exterior))
    return exterior;
  for (const key of guard_exports.Keys(type.properties)) {
    if (!guard_exports.HasPropertyKey(exterior, key) || IsOptionalUndefined(type.properties[key], key, exterior))
      continue;
    exterior[key] = FromType23(direction, context, type.properties[key], exterior[key]);
  }
  return exterior;
}
function FromObject14(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode6(direction, context, type, value) : Encode6(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_record.mjs
function Decode7(direction, context, type, value) {
  if (!guard_exports.IsObjectNotArray(value))
    return value;
  const regexp = new RegExp(RecordPattern(type));
  for (const key of guard_exports.Keys(value)) {
    if (!regexp.test(key))
      continue;
    value[key] = FromType23(direction, context, RecordValue(type), value[key]);
  }
  return Callback(direction, context, type, value);
}
function Encode7(direction, context, type, value) {
  const exterior = Callback(direction, context, type, value);
  if (!guard_exports.IsObjectNotArray(exterior))
    return exterior;
  const regexp = new RegExp(RecordPattern(type));
  for (const key of guard_exports.Keys(exterior)) {
    if (!regexp.test(key))
      continue;
    exterior[key] = FromType23(direction, context, RecordValue(type), exterior[key]);
  }
  return exterior;
}
function FromRecord6(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode7(direction, context, type, value) : Encode7(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_ref.mjs
function ResolveRef2(direction, context, type, value) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType23(direction, context, context[type.$ref], value) : value;
}
function FromRef8(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Callback(direction, context, type, ResolveRef2(direction, context, type, value)) : ResolveRef2(direction, context, type, Callback(direction, context, type, value));
}

// node_modules/typebox/build/value/codec/from_tuple.mjs
function Decode8(direction, context, type, value) {
  if (!guard_exports.IsArray(value))
    return value;
  for (let i = 0; i < Math.min(type.items.length, value.length); i++) {
    value[i] = FromType23(direction, context, type.items[i], value[i]);
  }
  return Callback(direction, context, type, value);
}
function Encode8(direction, context, type, value) {
  const exterior = Callback(direction, context, type, value);
  if (!guard_exports.IsArray(exterior))
    return value;
  for (let i = 0; i < Math.min(type.items.length, exterior.length); i++) {
    exterior[i] = FromType23(direction, context, type.items[i], exterior[i]);
  }
  return exterior;
}
function FromTuple8(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode8(direction, context, type, value) : Encode8(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_union.mjs
function Decode9(direction, context, type, value) {
  for (const schema of type.anyOf) {
    if (!Check2(context, schema, value))
      continue;
    const variant = FromType23(direction, context, schema, value);
    return Callback(direction, context, type, variant);
  }
  return value;
}
function Encode9(direction, context, type, value) {
  const exterior = Callback(direction, context, type, value);
  for (const schema of type.anyOf) {
    const variant = FromType23(direction, context, schema, Clone2(exterior));
    if (!Check2(context, schema, variant))
      continue;
    return variant;
  }
  return exterior;
}
function FromUnion12(direction, context, type, value) {
  return guard_exports.IsEqual(direction, "Decode") ? Decode9(direction, context, type, value) : Encode9(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/from_type.mjs
function FromType23(direction, context, type, value) {
  return IsArray3(type) ? FromArray10(direction, context, type, value) : IsCyclic(type) ? FromCyclic9(direction, context, type, value) : IsIntersect(type) ? FromIntersect9(direction, context, type, value) : IsObject3(type) ? FromObject14(direction, context, type, value) : IsRecord(type) ? FromRecord6(direction, context, type, value) : IsRef2(type) ? FromRef8(direction, context, type, value) : IsTuple(type) ? FromTuple8(direction, context, type, value) : IsUnion(type) ? FromUnion12(direction, context, type, value) : Callback(direction, context, type, value);
}

// node_modules/typebox/build/value/codec/decode.mjs
var DecodeError = class extends AssertError {
  constructor(value, errors) {
    super("Decode", value, errors);
  }
};
function Assert2(context, type, value) {
  if (!Check2(context, type, value))
    throw new DecodeError(value, Errors2(context, type, value));
  return value;
}
function DecodeUnsafe(context, type, value) {
  const sorted = settings_exports.Get().unionPrioritySort ? UnionPrioritySort(type) : type;
  return FromType23("Decode", context, sorted, value);
}
var Decoder = Pipeline([
  (_context, _type, value) => Clone2(value),
  (context, type, value) => Default(context, type, value),
  (context, type, value) => Convert(context, type, value),
  (context, type, value) => Clean(context, type, value),
  (context, type, value) => Assert2(context, type, value),
  (context, type, value) => DecodeUnsafe(context, type, value)
]);
function Decode10(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  return Decoder(context, type, value);
}

// node_modules/typebox/build/value/codec/encode.mjs
var EncodeError = class extends AssertError {
  constructor(value, errors) {
    super("Encode", value, errors);
  }
};
function Assert3(context, type, value) {
  if (!Check2(context, type, value))
    throw new EncodeError(value, Errors2(context, type, value));
  return value;
}
function EncodeUnsafe(context, type, value) {
  const sorted = settings_exports.Get().unionPrioritySort ? UnionPrioritySort(type) : type;
  return FromType23("Encode", context, sorted, value);
}
var Encoder = Pipeline([
  (_context, _type, value) => Clone2(value),
  (context, type, value) => EncodeUnsafe(context, type, value),
  (context, type, value) => Default(context, type, value),
  (context, type, value) => Convert(context, type, value),
  (context, type, value) => Clean(context, type, value),
  (context, type, value) => Assert3(context, type, value)
]);
function Encode10(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  return Encoder(context, type, value);
}

// node_modules/typebox/build/value/codec/has.mjs
function FromArray11(context, type) {
  return IsCodec(type) || FromType24(context, type.items);
}
function FromCyclic10(context, type) {
  return IsCodec(type) || FromRef9({ ...context, ...type.$defs }, Ref2(type.$ref));
}
function FromIntersect10(context, type) {
  return IsCodec(type) || type.allOf.some((type2) => FromType24(context, type2));
}
function FromObject15(context, type) {
  return IsCodec(type) || guard_exports.Keys(type.properties).some((key) => {
    return FromType24(context, type.properties[key]);
  });
}
function FromRecord7(context, type) {
  return IsCodec(type) || FromType24(context, RecordValue(type));
}
function FromRef9(context, type) {
  if (visited.has(type.$ref))
    return false;
  visited.add(type.$ref);
  return IsCodec(type) || guard_exports.HasPropertyKey(context, type.$ref) && FromType24(context, context[type.$ref]);
}
function FromTuple9(context, type) {
  return IsCodec(type) || type.items.some((type2) => FromType24(context, type2));
}
function FromUnion13(context, type) {
  return IsCodec(type) || type.anyOf.some((type2) => FromType24(context, type2));
}
function FromType24(context, type) {
  return IsArray3(type) ? FromArray11(context, type) : IsCyclic(type) ? FromCyclic10(context, type) : IsIntersect(type) ? FromIntersect10(context, type) : IsObject3(type) ? FromObject15(context, type) : IsRecord(type) ? FromRecord7(context, type) : IsRef2(type) ? FromRef9(context, type) : IsTuple(type) ? FromTuple9(context, type) : IsUnion(type) ? FromUnion13(context, type) : IsCodec(type);
}
var visited = /* @__PURE__ */ new Set();
function HasCodec(...args) {
  const [context, type] = arguments_exports.Match(args, {
    2: (context2, type2) => [context2, type2],
    1: (type2) => [{}, type2]
  });
  visited.clear();
  return FromType24(context, type);
}

// node_modules/typebox/build/value/create/error.mjs
var CreateError = class extends Error {
  constructor(type, message) {
    super(message);
    this.type = type;
  }
};

// node_modules/typebox/build/value/create/from_default.mjs
function FromDefault2(_context, schema) {
  return guard_exports.IsFunction(schema.default) ? schema.default(schema) : guard_exports.IsObject(schema.default) ? Clone2(schema.default) : schema.default;
}

// node_modules/typebox/build/value/create/from_array.mjs
function FromArray12(context, type) {
  if (IsUniqueItems(type) && !IsDefault(type))
    throw new CreateError(type, "Arrays with uniqueItems constraints must specify a default annotation");
  const length = IsMinItems(type) ? type.minItems : 0;
  return Array.from({ length }, () => FromType25(context, type.items));
}

// node_modules/typebox/build/value/create/from_bigint.mjs
function FromBigInt7(_context, type) {
  return IsExclusiveMinimum(type) ? BigInt(type.exclusiveMinimum) + BigInt(1) : IsMinimum(type) ? BigInt(type.minimum) : BigInt(0);
}

// node_modules/typebox/build/value/create/from_boolean.mjs
function FromBoolean7(_context, _type) {
  return false;
}

// node_modules/typebox/build/value/create/from_constructor.mjs
function FromConstructor2(context, type) {
  const instanceType = FromType25(context, type.instanceType);
  return class {
    constructor() {
      Object.assign(this, instanceType);
    }
  };
}

// node_modules/typebox/build/value/create/from_cyclic.mjs
function FromCyclic11(context, type) {
  return FromType25({ ...context, ...type.$defs }, Ref2(type.$ref));
}

// node_modules/typebox/build/value/create/from_enum.mjs
function FromEnum4(context, type) {
  return FromType25(context, Evaluate2(type));
}

// node_modules/typebox/build/value/create/from_function.mjs
function FromFunction2(context, type) {
  const returnType = FromType25(context, type.returnType);
  return () => returnType;
}

// node_modules/typebox/build/value/create/from_integer.mjs
function FromInteger2(_context, type) {
  return IsExclusiveMinimum(type) && guard_exports.IsNumber(type.exclusiveMinimum) ? type.exclusiveMinimum + 1 : IsMinimum(type) ? type.minimum : 0;
}

// node_modules/typebox/build/value/create/from_intersect.mjs
function FromIntersect11(context, type) {
  const instantiated = Instantiate(context, type);
  const evaluated = Evaluate2(instantiated);
  return FromType25(context, evaluated);
}

// node_modules/typebox/build/value/create/from_literal.mjs
function FromLiteral7(_context, type) {
  return type.const;
}

// node_modules/typebox/build/value/create/from_never.mjs
function FromNever(_context, type) {
  throw new CreateError(type, "Cannot create TNever types");
}

// node_modules/typebox/build/value/create/from_null.mjs
function FromNull3(_context, _type) {
  return null;
}

// node_modules/typebox/build/value/create/from_number.mjs
function FromNumber6(_context, type) {
  return IsExclusiveMinimum(type) && guard_exports.IsNumber(type.exclusiveMinimum) ? type.exclusiveMinimum + 1 : IsMinimum(type) ? type.minimum : 0;
}

// node_modules/typebox/build/value/create/from_object.mjs
function FromObject16(context, type) {
  const required = guard_exports.IsUndefined(type.required) ? [] : type.required;
  return required.reduce((result, key) => {
    return { ...result, [key]: FromType25(context, type.properties[key]) };
  }, {});
}

// node_modules/typebox/build/value/create/from_record.mjs
function FromRecord8(_context, type) {
  if (IsMinProperties(type) && !IsDefault(type))
    throw new CreateError(type, "Record with the minProperties constraint must have a default annotation");
  return {};
}

// node_modules/typebox/build/value/create/from_ref.mjs
function FromRef10(context, type) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType25(context, context[type.$ref]) : (() => {
    throw new CreateError(type, "Unable to deref Ref");
  })();
}

// node_modules/typebox/build/value/create/from_string.mjs
function FromString8(_context, type) {
  const needsDefault = (IsPattern(type) || IsFormat(type)) && !IsDefault(type);
  if (needsDefault)
    throw Error("Strings with format or pattern constraints must specify default");
  const minLength = IsMinLength4(type) ? type.minLength : 0;
  return "".padEnd(minLength);
}

// node_modules/typebox/build/value/create/from_symbol.mjs
function FromSymbol2(_context, _type) {
  return /* @__PURE__ */ Symbol();
}

// node_modules/typebox/build/value/create/from_template_literal.mjs
function FromTemplateLiteral5(context, type) {
  const decoded = TemplateLiteralDecode(type.pattern);
  if (IsString4(decoded))
    throw new CreateError(type, "Unable to create TemplateLiteral due to infinite type expansion");
  return FromType25(context, decoded);
}

// node_modules/typebox/build/value/create/from_tuple.mjs
function FromTuple10(context, type) {
  return Array.from({ length: type.minItems }, (_, i) => FromType25(context, type.items[i]));
}

// node_modules/typebox/build/value/create/from_undefined.mjs
function FromUndefined3(_context, _type) {
  return void 0;
}

// node_modules/typebox/build/value/create/from_union.mjs
function FromUnion14(context, type) {
  if (guard_exports.IsEqual(type.anyOf.length, 0)) {
    throw Error("Unable to create Union with no variants");
  }
  return FromType25(context, type.anyOf[0]);
}

// node_modules/typebox/build/value/create/from_void.mjs
function FromVoid2(_context, _type) {
  return void 0;
}

// node_modules/typebox/build/value/create/from_type.mjs
function FromType25(context, type) {
  return (
    // -----------------------------------------------------
    // Default
    // -----------------------------------------------------
    IsDefault(type) ? FromDefault2(context, type) : (
      // -----------------------------------------------------
      // Types
      // -----------------------------------------------------
      IsArray3(type) ? FromArray12(context, type) : IsBigInt3(type) ? FromBigInt7(context, type) : IsBoolean4(type) ? FromBoolean7(context, type) : IsConstructor3(type) ? FromConstructor2(context, type) : IsCyclic(type) ? FromCyclic11(context, type) : IsEnum2(type) ? FromEnum4(context, type) : IsFunction3(type) ? FromFunction2(context, type) : IsInteger3(type) ? FromInteger2(context, type) : IsIntersect(type) ? FromIntersect11(context, type) : IsLiteral(type) ? FromLiteral7(context, type) : IsNever(type) ? FromNever(context, type) : IsNull3(type) ? FromNull3(context, type) : IsNumber4(type) ? FromNumber6(context, type) : IsObject3(type) ? FromObject16(context, type) : IsRecord(type) ? FromRecord8(context, type) : IsRef2(type) ? FromRef10(context, type) : IsString4(type) ? FromString8(context, type) : IsSymbol3(type) ? FromSymbol2(context, type) : IsTemplateLiteral(type) ? FromTemplateLiteral5(context, type) : IsTuple(type) ? FromTuple10(context, type) : IsUndefined3(type) ? FromUndefined3(context, type) : IsUnion(type) ? FromUnion14(context, type) : IsVoid(type) ? FromVoid2(context, type) : void 0
    )
  );
}

// node_modules/typebox/build/value/create/create.mjs
function Create2(...args) {
  const [context, type] = arguments_exports.Match(args, {
    2: (context2, type2) => [context2, type2],
    1: (type2) => [{}, type2]
  });
  return FromType25(context, type);
}

// node_modules/typebox/build/value/equal/equal.mjs
function Equal(left, right) {
  return guard_exports.IsDeepEqual(left, right);
}

// node_modules/typebox/build/value/hash/hash.mjs
function Hash2(value) {
  return hash_exports.Hash(value);
}

// node_modules/typebox/build/value/parse/parse.mjs
var ParseError = class extends AssertError {
  constructor(value, errors) {
    super("Parse", value, errors);
  }
};
function Assert4(context, type, value) {
  if (!Check2(context, type, value))
    throw new ParseError(value, Errors2(context, type, value));
  return value;
}
var Parser = Pipeline([
  (_context, _type, value) => Clone2(value),
  (context, type, value) => Default(context, type, value),
  (context, type, value) => Convert(context, type, value),
  (context, type, value) => Clean(context, type, value),
  (context, type, value) => Assert4(context, type, value)
]);
function Parse(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  const checked = Check2(context, type, value);
  if (checked)
    return value;
  if (settings_exports.Get().correctiveParse)
    return Parser(context, type, value);
  throw new ParseError(value, Errors2(context, type, value));
}

// node_modules/typebox/build/value/delta/diff.mjs
function CreateUpdate(path, value) {
  return { type: "update", path, value };
}
function CreateInsert(path, value) {
  return { type: "insert", path, value };
}
function CreateDelete(path) {
  return { type: "delete", path };
}
function AssertCanDiffObject(value) {
  if (guard_exports.IsObject(value) && guard_exports.IsEqual(guard_exports.Symbols(value).length, 0))
    return;
  throw new Error("Cannot create diffs for objects with symbols keys");
}
function* FromObject17(path, left, right) {
  if (!guard_exports.IsObject(right) || guard_exports.IsArray(right))
    return yield CreateUpdate(path, right);
  AssertCanDiffObject(left);
  AssertCanDiffObject(right);
  const leftKeys = guard_exports.Keys(left);
  const rightKeys = guard_exports.Keys(right);
  for (const key of rightKeys) {
    if (guard_exports.HasPropertyKey(left, key))
      continue;
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    yield CreateInsert(`${path}/${key}`, right[key]);
  }
  for (const key of leftKeys) {
    if (!guard_exports.HasPropertyKey(right, key))
      continue;
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    if (Equal(left, right))
      continue;
    yield* FromValue4(`${path}/${key}`, left[key], right[key]);
  }
  for (const key of leftKeys) {
    if (guard_exports.HasPropertyKey(right, key))
      continue;
    if (guard_exports.IsUnsafePropertyKey(key))
      continue;
    yield CreateDelete(`${path}/${key}`);
  }
}
function* FromArray13(path, left, right) {
  if (!guard_exports.IsArray(right))
    return yield CreateUpdate(path, right);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    yield* FromValue4(`${path}/${i}`, left[i], right[i]);
  }
  for (let i = 0; i < right.length; i++) {
    if (i < left.length)
      continue;
    yield CreateInsert(`${path}/${i}`, right[i]);
  }
  for (let i = left.length - 1; i >= 0; i--) {
    if (i < right.length)
      continue;
    yield CreateDelete(`${path}/${i}`);
  }
}
function* FromTypedArray2(path, left, right) {
  const typeLeft = globalThis.Object.getPrototypeOf(left).constructor.name;
  const typeRight = globalThis.Object.getPrototypeOf(right).constructor.name;
  const predicate = globals_exports.IsTypeArray(right) && guard_exports.IsEqual(left.length, right.length) && guard_exports.IsEqual(typeLeft, typeRight);
  if (predicate) {
    for (let index3 = 0; index3 < Math.min(left.length, right.length); index3++) {
      yield* FromValue4(`${path}/${index3}`, left[index3], right[index3]);
    }
  } else {
    return yield CreateUpdate(path, right);
  }
}
function* FromUnknown(path, left, right) {
  if (left === right)
    return;
  yield CreateUpdate(path, right);
}
function* FromValue4(path, left, right) {
  return globals_exports.IsTypeArray(left) ? yield* FromTypedArray2(path, left, right) : guard_exports.IsArray(left) ? yield* FromArray13(path, left, right) : guard_exports.IsObject(left) ? yield* FromObject17(path, left, right) : yield* FromUnknown(path, left, right);
}
function Diff(current, next) {
  return [...FromValue4("", current, next)];
}

// node_modules/typebox/build/value/delta/edit.mjs
var Insert2 = _Object_({
  type: Literal("insert"),
  path: String2(),
  value: Unknown()
});
var Update2 = Object({
  type: Literal("update"),
  path: String2(),
  value: Unknown()
});
var Delete2 = _Object_({
  type: Literal("delete"),
  path: String2()
});
var Edit = Union([Insert2, Update2, Delete2]);

// node_modules/typebox/build/value/delta/patch.mjs
function IsRoot(edits) {
  return edits.length > 0 && edits[0].path === "" && edits[0].type === "update";
}
function IsEmpty(edits) {
  return edits.length === 0;
}
function Patch(current, edits) {
  if (IsRoot(edits))
    return Clone2(edits[0].value);
  if (IsEmpty(edits))
    return Clone2(current);
  const clone = Clone2(current);
  for (const edit of edits) {
    switch (edit.type) {
      case "insert": {
        pointer_exports.Set(clone, edit.path, edit.value);
        break;
      }
      case "update": {
        pointer_exports.Set(clone, edit.path, edit.value);
        break;
      }
      case "delete": {
        pointer_exports.Delete(clone, edit.path);
        break;
      }
    }
  }
  return clone;
}

// node_modules/typebox/build/value/repair/error.mjs
var RepairError = class extends Error {
  constructor(context, type, value, message) {
    super(message);
    this.context = context;
    this.type = type;
    this.value = value;
  }
};

// node_modules/typebox/build/value/repair/from_array.mjs
function MakeUnique(values) {
  const [hashes, result] = [/* @__PURE__ */ new Set(), []];
  for (const value of values) {
    const hash = Hash2(value);
    if (hashes.has(hash))
      continue;
    hashes.add(hash);
    result.push(value);
  }
  return result;
}
function FromArray14(context, type, value) {
  if (Check2(context, type, value))
    return value;
  const created = guard_exports.IsArray(value) ? value : Create2(context, type);
  const minimum = IsMinItems(type) && created.length < type.minItems ? [...created, ...Array.from({ length: type.minItems - created.length }, () => Create2(context, type))] : created;
  const maximum = IsMaxItems(type) && minimum.length > type.maxItems ? minimum.slice(0, type.maxItems) : minimum;
  const repaired = maximum.map((value2) => FromType26(context, type.items, value2));
  if (!IsUniqueItems(type) || IsUniqueItems(type) && !guard_exports.IsEqual(type.uniqueItems, true))
    return repaired;
  const unique = MakeUnique(repaired);
  if (!Check2(context, type, unique))
    throw new RepairError(context, type, value, "Failed to repair Array due to uniqueItems constraint");
  return unique;
}

// node_modules/typebox/build/value/repair/from_enum.mjs
function FromEnum5(context, type, value) {
  return FromType26(context, Evaluate2(type), value);
}

// node_modules/typebox/build/value/repair/from_intersect.mjs
function FromIntersect12(context, type, value) {
  const instantiated = Instantiate(context, type);
  const evaluated = Evaluate2(instantiated);
  return FromType26(context, evaluated, value);
}

// node_modules/typebox/build/value/repair/from_object.mjs
function FromObject18(context, type, value) {
  if (Check2(context, type, value))
    return value;
  if (!guard_exports.IsObjectNotArray(value))
    return Create2(context, type);
  const required = new Set(guard_exports.IsUndefined(type.required) ? [] : type.required);
  const result = {};
  for (const [key, schema] of guard_exports.Entries(type.properties)) {
    if (!required.has(key) && guard_exports.IsUndefined(value[key]))
      continue;
    result[key] = key in value ? FromType26(context, schema, value[key]) : Create2(context, schema);
  }
  const evaluatedKeys = guard_exports.Keys(type.properties);
  if (IsAdditionalProperties(type) && guard_exports.IsObject(type.additionalProperties)) {
    for (const key of guard_exports.Keys(value)) {
      if (evaluatedKeys.includes(key))
        continue;
      result[key] = FromType26(context, type.additionalProperties, value[key]);
    }
  }
  return result;
}

// node_modules/typebox/build/value/repair/from_record.mjs
function FromRecord9(context, type, value) {
  if (Check2(context, type, value))
    return value;
  if (guard_exports.IsNull(value) || !guard_exports.IsObject(value) || guard_exports.IsArray(value))
    return Create2(context, type);
  const recordKey = new RegExp(RecordPattern(type));
  const recordValue = RecordValue(type);
  const evaluatedKeys = /* @__PURE__ */ new Set();
  const result = {};
  for (const [key, value_] of guard_exports.Entries(value)) {
    if (!recordKey.test(key))
      continue;
    result[key] = FromType26(context, recordValue, value_);
    evaluatedKeys.add(key);
  }
  if (IsAdditionalProperties(type)) {
    for (const key of guard_exports.Keys(value)) {
      if (evaluatedKeys.has(key))
        continue;
      result[key] = FromType26(context, type.additionalProperties, value[key]);
    }
  }
  return result;
}

// node_modules/typebox/build/value/repair/from_ref.mjs
function FromRef11(context, type, value) {
  return guard_exports.HasPropertyKey(context, type.$ref) ? FromType26(context, context[type.$ref], value) : (() => {
    throw new RepairError(context, type, value, "Unable to de-reference target type");
  })();
}

// node_modules/typebox/build/value/repair/from_template_literal.mjs
function FromTemplateLiteral6(context, type, value) {
  const decoded = TemplateLiteralDecode(type.pattern);
  return FromType26(context, decoded, value);
}

// node_modules/typebox/build/value/repair/from_tuple.mjs
function FromTuple11(context, schema, value) {
  if (Check2(context, schema, value))
    return value;
  if (!guard_exports.IsArray(value))
    return Create2(context, schema);
  return schema.items.map((schema2, index3) => FromType26(context, schema2, value[index3]));
}

// node_modules/typebox/build/value/shared/union_score_select.mjs
function Deref(context, type, value) {
  return IsRef2(type) ? guard_exports.HasPropertyKey(context, type.$ref) ? Deref(context, context[type.$ref], value) : (() => {
    throw new Error("Unable to Deref target");
  })() : type;
}
function ScoreVariant(context, type, value) {
  if (!(IsObject3(type) && guard_exports.IsObject(value)))
    return 0;
  const keys = guard_exports.Keys(value);
  const entries = guard_exports.Entries(type.properties);
  return entries.reduce((result, [key, schema]) => {
    const literal = IsLiteral(schema) && guard_exports.IsEqual(schema.const, value[key]) ? 100 : 0;
    const checks = Check2(context, schema, value[key]) ? 10 : 0;
    const exists = keys.includes(key) ? 1 : 0;
    return result + (literal + checks + exists);
  }, 0);
}
function UnionScoreSelect(context, type, value) {
  const schemas = type.anyOf.map((schema) => Deref(context, schema, value));
  let [select, best] = [schemas[0], 0];
  for (const schema of schemas) {
    const score = ScoreVariant(context, schema, value);
    if (score > best) {
      select = schema;
      best = score;
    }
  }
  return select;
}

// node_modules/typebox/build/value/repair/from_union.mjs
function RepairUnion(context, type, value) {
  const union = Union(Flatten(type.anyOf));
  const schema = UnionScoreSelect(context, union, value);
  return FromType26(context, schema, value);
}
function FromUnion15(context, type, value) {
  if (Check2(context, type, value))
    return Clone2(value);
  if (IsDefault(type))
    return Create2(context, type);
  return RepairUnion(context, type, value);
}

// node_modules/typebox/build/value/repair/from_unknown.mjs
function FromUnknown2(context, type, value) {
  if (Check2(context, type, value))
    return value;
  const converted = Convert(context, type, value);
  if (Check2(context, type, converted))
    return converted;
  return Create2(context, type);
}

// node_modules/typebox/build/value/repair/from_type.mjs
function AssertRepairableValue(context, type, value) {
  const unsupported = globals_exports.IsDate(value) || globals_exports.IsMap(value) || globals_exports.IsSet(value) || globals_exports.IsTypeArray(value) || guard_exports.IsConstructor(value) || guard_exports.IsFunction(value);
  if (unsupported) {
    throw new RepairError(context, type, value, "Value is not repairable");
  }
}
function AssertRepairableType(context, type, value) {
  const unsupported = IsConstructor3(type) || IsFunction3(type) || IsNever(type);
  if (unsupported) {
    throw new RepairError(context, type, value, "Type is not repairable");
  }
}
function CreateWhenUndefined(context, type, value) {
  return guard_exports.IsUndefined(value) && !IsUndefined3(type) ? Create2(context, type) : value;
}
function FinalizeRepair(context, type, repaired) {
  return IsRefine2(type) ? Check2(context, type, repaired) ? repaired : Create2(context, type) : repaired;
}
function FromType26(context, type, value) {
  AssertRepairableValue(context, type, value);
  AssertRepairableType(context, type, value);
  const candidate = CreateWhenUndefined(context, type, value);
  const repaired = IsArray3(type) ? FromArray14(context, type, candidate) : IsEnum2(type) ? FromEnum5(context, type, candidate) : IsIntersect(type) ? FromIntersect12(context, type, candidate) : IsObject3(type) ? FromObject18(context, type, candidate) : IsRecord(type) ? FromRecord9(context, type, candidate) : IsRef2(type) ? FromRef11(context, type, candidate) : IsTemplateLiteral(type) ? FromTemplateLiteral6(context, type, candidate) : IsTuple(type) ? FromTuple11(context, type, candidate) : IsUnion(type) ? FromUnion15(context, type, candidate) : FromUnknown2(context, type, candidate);
  return FinalizeRepair(context, type, repaired);
}

// node_modules/typebox/build/value/repair/repair.mjs
function Repair(...args) {
  const [context, type, value] = arguments_exports.Match(args, {
    3: (context2, type2, value2) => [context2, type2, value2],
    2: (type2, value2) => [{}, type2, value2]
  });
  const repaired = FromType26(context, type, value);
  Assert(context, type, repaired);
  return repaired;
}

// node_modules/typebox/build/value/value.mjs
var value_exports = {};
__export(value_exports, {
  Assert: () => Assert,
  Check: () => Check2,
  Clean: () => Clean,
  Clone: () => Clone2,
  Convert: () => Convert,
  Create: () => Create2,
  Decode: () => Decode10,
  Default: () => Default,
  Diff: () => Diff,
  Encode: () => Encode10,
  Equal: () => Equal,
  Errors: () => Errors2,
  HasCodec: () => HasCodec,
  Hash: () => Hash2,
  Parse: () => Parse,
  Patch: () => Patch,
  Pointer: () => pointer_exports,
  Repair: () => Repair
});

// node_modules/typebox/build/compile/validator.mjs
var Validator = class {
  /** Constructs a Validator. */
  constructor(context, type) {
    this.hasCodec = HasCodec(context, type);
    this.buildResult = Build(context, type);
    this.evaluateResult = this.buildResult.Evaluate();
  }
  // ----------------------------------------------------------------
  // IsAccelerated
  // ----------------------------------------------------------------
  /** Returns true if this Validator is using JIT acceleration. */
  IsAccelerated() {
    return this.evaluateResult.IsAccelerated();
  }
  // ----------------------------------------------------------------
  // Context & Type
  // ----------------------------------------------------------------
  /** Returns the Context for this validator. */
  Context() {
    return this.buildResult.Context();
  }
  /** Returns the underlying Type used to construct this Validator. */
  Type() {
    return this.buildResult.Schema();
  }
  // ----------------------------------------------------------------
  // Code
  // ----------------------------------------------------------------
  /** Returns the generated code for this validator. */
  Code() {
    return this.evaluateResult.Code();
  }
  // ----------------------------------------------------------------
  // Standard Validator
  // ----------------------------------------------------------------
  /** Performs a type-guard check on the provided value. */
  Check(value) {
    return this.evaluateResult.Check(value);
  }
  /** Validates a value and returns it. Will throw if invalid. */
  Parse(value) {
    const checked = this.Check(value);
    if (checked)
      return value;
    if (settings_exports.Get().correctiveParse)
      return Parser(this.Context(), this.Type(), value);
    throw new ParseError(value, this.Errors(value));
  }
  /** Returns an array of validation errors for the given value. */
  Errors(value) {
    if (this.IsAccelerated() && this.Check(value))
      return [];
    return Errors2(this.Context(), this.Type(), value);
  }
  // ----------------------------------------------------------------
  // Value.* Operations
  // ----------------------------------------------------------------
  /** Cleans a value using the Validator type. */
  Clean(value) {
    return Clean(this.Context(), this.Type(), value);
  }
  /** Converts a value using the Validator type. */
  Convert(value) {
    return Convert(this.Context(), this.Type(), value);
  }
  /** Creates a value using the Validator type. */
  Create() {
    return Create2(this.Context(), this.Type());
  }
  /** Creates defaults using the Validator type. */
  Default(value) {
    return Default(this.Context(), this.Type(), value);
  }
  /** Decodes a value */
  Decode(value) {
    const result = this.hasCodec ? Decode10(this.Context(), this.Type(), value) : this.Parse(value);
    return result;
  }
  /** Encodes a value */
  Encode(value) {
    const result = this.hasCodec ? Encode10(this.Context(), this.Type(), value) : this.Parse(value);
    return result;
  }
};

// node_modules/typebox/build/compile/compile.mjs
function Compile(...args) {
  const [context, type] = arguments_exports.Match(args, {
    2: (context2, type2) => [context2, type2],
    1: (type2) => [{}, type2]
  });
  return new Validator(context, type);
}

// node_modules/@earendil-works/pi-ai/dist/utils/validation.js
var validatorCache = /* @__PURE__ */ new WeakMap();
var TYPEBOX_KIND = /* @__PURE__ */ Symbol.for("TypeBox.Kind");
function getSchemaTypes(schema) {
  if (typeof schema.type === "string") {
    return [schema.type];
  }
  if (Array.isArray(schema.type)) {
    return schema.type.filter((type) => typeof type === "string");
  }
  return [];
}
function matchesJsonType(value, type) {
  switch (type) {
    case "number":
      return typeof value === "number";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "null":
      return value === null;
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
    default:
      return false;
  }
}
function getSubSchemaValidator(schema) {
  try {
    return getValidator(schema);
  } catch {
    return void 0;
  }
}
function coercePrimitiveByType(value, type) {
  switch (type) {
    case "number": {
      if (value === null) {
        return 0;
      }
      if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isFinite(parsed)) {
          return parsed;
        }
      }
      if (typeof value === "boolean") {
        return value ? 1 : 0;
      }
      return value;
    }
    case "integer": {
      if (value === null) {
        return 0;
      }
      if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        if (Number.isInteger(parsed)) {
          return parsed;
        }
      }
      if (typeof value === "boolean") {
        return value ? 1 : 0;
      }
      return value;
    }
    case "boolean": {
      if (value === null) {
        return false;
      }
      if (typeof value === "string") {
        if (value === "true") {
          return true;
        }
        if (value === "false") {
          return false;
        }
      }
      if (typeof value === "number") {
        if (value === 1) {
          return true;
        }
        if (value === 0) {
          return false;
        }
      }
      return value;
    }
    case "string": {
      if (value === null) {
        return "";
      }
      if (typeof value === "number" || typeof value === "boolean") {
        return String(value);
      }
      return value;
    }
    case "null": {
      if (value === "" || value === 0 || value === false) {
        return null;
      }
      return value;
    }
    default:
      return value;
  }
}
function applySchemaObjectCoercion(value, schema) {
  const properties = schema.properties;
  const definedKeys = new Set(properties ? Object.keys(properties) : []);
  if (properties) {
    for (const [key, propertySchema] of Object.entries(properties)) {
      if (!(key in value)) {
        continue;
      }
      value[key] = coerceWithJsonSchema(value[key], propertySchema);
    }
  }
  if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
    for (const [key, propertyValue] of Object.entries(value)) {
      if (definedKeys.has(key)) {
        continue;
      }
      value[key] = coerceWithJsonSchema(propertyValue, schema.additionalProperties);
    }
  }
}
function applySchemaArrayCoercion(value, schema) {
  if (Array.isArray(schema.items)) {
    for (let index3 = 0; index3 < value.length; index3++) {
      const itemSchema = schema.items[index3];
      if (!itemSchema) {
        continue;
      }
      value[index3] = coerceWithJsonSchema(value[index3], itemSchema);
    }
    return;
  }
  if (schema.items && typeof schema.items === "object") {
    for (let index3 = 0; index3 < value.length; index3++) {
      value[index3] = coerceWithJsonSchema(value[index3], schema.items);
    }
  }
}
function coerceWithUnionSchema(value, schemas) {
  for (const schema of schemas) {
    const validator = getSubSchemaValidator(schema);
    if (validator?.Check(value)) {
      return value;
    }
  }
  for (const schema of schemas) {
    const candidate = structuredClone(value);
    const coerced = coerceWithJsonSchema(candidate, schema);
    const validator = getSubSchemaValidator(schema);
    if (validator?.Check(coerced)) {
      return coerced;
    }
  }
  return value;
}
function coerceWithJsonSchema(value, schema) {
  let nextValue = value;
  if (Array.isArray(schema.allOf)) {
    for (const nested of schema.allOf) {
      nextValue = coerceWithJsonSchema(nextValue, nested);
    }
  }
  if (Array.isArray(schema.anyOf)) {
    nextValue = coerceWithUnionSchema(nextValue, schema.anyOf);
  }
  if (Array.isArray(schema.oneOf)) {
    nextValue = coerceWithUnionSchema(nextValue, schema.oneOf);
  }
  const schemaTypes = getSchemaTypes(schema);
  const matchesUnionMember = schemaTypes.length > 1 && schemaTypes.some((schemaType) => matchesJsonType(nextValue, schemaType));
  if (schemaTypes.length > 0 && !matchesUnionMember) {
    for (const schemaType of schemaTypes) {
      const candidate = coercePrimitiveByType(nextValue, schemaType);
      if (candidate !== nextValue) {
        nextValue = candidate;
        break;
      }
    }
  }
  if (schemaTypes.includes("object") && typeof nextValue === "object" && nextValue !== null && !Array.isArray(nextValue)) {
    applySchemaObjectCoercion(nextValue, schema);
  }
  if (schemaTypes.includes("array") && Array.isArray(nextValue)) {
    applySchemaArrayCoercion(nextValue, schema);
  }
  return nextValue;
}
function normalizeOptionalNulls(value, schema) {
  if (Array.isArray(value)) {
    if (Array.isArray(schema.items)) {
      for (let index3 = 0; index3 < value.length; index3++) {
        const itemSchema = schema.items[index3];
        if (itemSchema)
          normalizeOptionalNulls(value[index3], itemSchema);
      }
    } else if (schema.items) {
      for (const item of value)
        normalizeOptionalNulls(item, schema.items);
    }
    return;
  }
  if (typeof value !== "object" || value === null || !schema.properties)
    return;
  const object2 = value;
  const required = new Set(schema.required ?? []);
  for (const [key, propertySchema] of Object.entries(schema.properties)) {
    if (!(key in object2))
      continue;
    if (object2[key] === null && !required.has(key) && typeof propertySchema.$ref !== "string" && getSubSchemaValidator(propertySchema)?.Check(null) === false) {
      delete object2[key];
    } else {
      normalizeOptionalNulls(object2[key], propertySchema);
    }
  }
}
function getValidator(schema) {
  const key = schema;
  const cached = validatorCache.get(key);
  if (cached) {
    return cached;
  }
  const validator = Compile(schema);
  validatorCache.set(key, validator);
  return validator;
}
function formatValidationPath(error) {
  if (error.keyword === "required") {
    const requiredProperties = error.params.requiredProperties;
    const requiredProperty = requiredProperties?.[0];
    if (requiredProperty) {
      const basePath = error.instancePath.replace(/^\//, "").replace(/\//g, ".");
      return basePath ? `${basePath}.${requiredProperty}` : requiredProperty;
    }
  }
  const path = error.instancePath.replace(/^\//, "").replace(/\//g, ".");
  return path || "root";
}
function validateToolArguments(tool, toolCall) {
  const args = structuredClone(toolCall.arguments);
  normalizeOptionalNulls(args, tool.parameters);
  value_exports.Convert(tool.parameters, args);
  const validator = getValidator(tool.parameters);
  if (!Object.getOwnPropertySymbols(tool.parameters).includes(TYPEBOX_KIND)) {
    const coerced = coerceWithJsonSchema(args, tool.parameters);
    if (coerced !== args) {
      if (typeof args === "object" && args !== null && typeof coerced === "object" && coerced !== null) {
        for (const key of Object.keys(args)) {
          delete args[key];
        }
        Object.assign(args, coerced);
      } else {
        return validator.Check(coerced) ? coerced : args;
      }
    }
  }
  if (validator.Check(args)) {
    return args;
  }
  const errors = validator.Errors(args).map((error) => `  - ${formatValidationPath(error)}: ${error.message}`).join("\n") || "Unknown validation error";
  const errorMessage = `Validation failed for tool "${toolCall.name}":
${errors}

Received arguments:
${JSON.stringify(toolCall.arguments, null, 2)}`;
  throw new Error(errorMessage);
}

// node_modules/@earendil-works/pi-durable/dist/truncate.js
var DEFAULT_MAX_LINES = 2e3;
var DEFAULT_MAX_BYTES = 50 * 1024;
var runtimeBuffer = globalThis.Buffer;
var nonAsciiPattern = /[^\x00-\x7f]/;
function utf8ByteLength(content) {
  if (runtimeBuffer)
    return runtimeBuffer.byteLength(content, "utf8");
  const firstNonAscii = content.search(nonAsciiPattern);
  if (firstNonAscii === -1)
    return content.length;
  let bytes = firstNonAscii;
  for (let i = firstNonAscii; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code <= 127) {
      bytes += 1;
    } else if (code <= 2047) {
      bytes += 2;
    } else if (code >= 55296 && code <= 56319 && i + 1 < content.length) {
      const next = content.charCodeAt(i + 1);
      if (next >= 56320 && next <= 57343) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
function splitLinesForCounting(content) {
  if (content.length === 0)
    return [];
  const lines2 = content.split("\n");
  if (content.endsWith("\n"))
    lines2.pop();
  return lines2;
}
function formatSize(bytes) {
  if (bytes < 1024) {
    return `${bytes}B`;
  } else if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)}KB`;
  } else {
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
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

// node_modules/@earendil-works/pi-durable/dist/harness/output.js
var NEWLINE = 10;
var INVALID_OUTPUT = /[\x00-\x08\x0b-\x1f\ufff9-\ufffb]/g;
var encoder2 = new TextEncoder();
var decoder = new TextDecoder();
function sanitizeOutput(text) {
  return text.replace(INVALID_OUTPUT, "");
}
function boundOutput(text, limits) {
  const bytes = encoder2.encode(text);
  const [from, to] = limits.retain === "head" ? headRange(bytes, limits) : tailRange(bytes, limits);
  const kept = bytes.subarray(from, to);
  return {
    text: kept.length === bytes.length ? text : decoder.decode(kept),
    bytes: kept.length,
    droppedBytes: bytes.length - kept.length,
    droppedLines: lineCount(bytes) - lineCount(kept)
  };
}
function headRange(bytes, limits) {
  if (limits.maxLines === 0 || limits.maxBytes === 0)
    return [0, 0];
  let end = bytes.length;
  let lines2 = 0;
  for (let index3 = bytes.indexOf(NEWLINE); index3 !== -1; index3 = bytes.indexOf(NEWLINE, index3 + 1)) {
    if (++lines2 === limits.maxLines) {
      end = index3 + 1;
      break;
    }
  }
  if (end > limits.maxBytes) {
    const newline = bytes.lastIndexOf(NEWLINE, limits.maxBytes - 1);
    end = newline === -1 ? characterEnd(bytes, limits.maxBytes) : newline + 1;
  }
  return [0, end];
}
function tailRange(bytes, limits) {
  if (limits.maxLines === 0 || limits.maxBytes === 0)
    return [bytes.length, bytes.length];
  const last = bytes[bytes.length - 1] === NEWLINE ? bytes.length - 2 : bytes.length - 1;
  let start = 0;
  let lines2 = 1;
  for (let index3 = last < 0 ? -1 : bytes.lastIndexOf(NEWLINE, last); index3 !== -1; ) {
    if (lines2 === limits.maxLines) {
      start = index3 + 1;
      break;
    }
    lines2++;
    index3 = index3 === 0 ? -1 : bytes.lastIndexOf(NEWLINE, index3 - 1);
  }
  if (bytes.length - start > limits.maxBytes) {
    const from = bytes.length - limits.maxBytes;
    const newline = bytes.indexOf(NEWLINE, from - 1);
    start = newline !== -1 && newline + 1 < bytes.length ? newline + 1 : characterStart(bytes, from);
  }
  return [start, bytes.length];
}
function characterEnd(bytes, index3) {
  let end = index3;
  while (end > 0 && ((bytes[end] ?? 0) & 192) === 128)
    end--;
  return end;
}
function characterStart(bytes, index3) {
  let start = index3;
  while (start < bytes.length && ((bytes[start] ?? 0) & 192) === 128)
    start++;
  return start;
}
function lineCount(bytes) {
  if (bytes.length === 0)
    return 0;
  let newlines = 0;
  for (let index3 = bytes.indexOf(NEWLINE); index3 !== -1; index3 = bytes.indexOf(NEWLINE, index3 + 1))
    newlines++;
  return newlines + (bytes[bytes.length - 1] === NEWLINE ? 0 : 1);
}
var OutputBuffer = class {
  #limits;
  #decoder = new TextDecoder();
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
   * must be more than the tail window by at least one byte or line (`ShellOutputInfo.skipped`); only tail retention
   * accepts it.
   */
  push(chunk, skipped) {
    const pending = typeof chunk === "string" || skipped !== void 0 ? this.#decoder.decode() : "";
    const text = typeof chunk === "string" ? chunk : this.#decoder.decode(chunk, { stream: true });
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
    const bytes = utf8ByteLength(text);
    const newlines = countNewlines(text);
    this.#totalBytes += bytes;
    this.#totalNewlines += newlines;
    this.#endsWithNewline = text.endsWith("\n");
    if (this.#full)
      return true;
    this.#chunks.push({ text, bytes, newlines });
    this.#storedBytes += bytes;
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
      const bytes = this.#limits.retain === "tail" ? utf8ByteLength(text) : this.#storedBytes;
      this.#chunks = text === "" ? [] : [{ text, bytes, newlines: countNewlines(text) }];
      this.#storedBytes = bytes;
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
  const bytes = encoder2.encode(text);
  const byteStart = bytes.length > limits.maxBytes ? characterEnd(bytes, bytes.length - limits.maxBytes - 1) : 0;
  let lineStart = 0;
  let newlines = 0;
  for (let index3 = bytes.lastIndexOf(NEWLINE); index3 !== -1; index3 = bytes.lastIndexOf(NEWLINE, index3 - 1)) {
    if (++newlines > limits.maxLines) {
      lineStart = index3;
      break;
    }
    if (index3 === 0)
      break;
  }
  const start = Math.max(byteStart, lineStart);
  return start === 0 ? text : decoder.decode(bytes.subarray(start));
}
function lines(newlines, terminated) {
  return newlines + (terminated ? 0 : 1);
}
function countNewlines(text) {
  let count = 0;
  for (let index3 = text.indexOf("\n"); index3 !== -1; index3 = text.indexOf("\n", index3 + 1))
    count++;
  return count;
}
var PROGRESS_BYTES_PER_SECOND = 100 * 1024;
var Progress = class {
  #write;
  #onError;
  #minIntervalMs;
  #waiters = [];
  #timer;
  #inFlight;
  #nextAt = 0;
  #dirty = false;
  #stopped = false;
  constructor(write, onError, minIntervalMs) {
    this.#write = write;
    this.#onError = onError;
    this.#minIntervalMs = minIntervalMs;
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
    clearTimeout(this.#timer);
    this.#timer = void 0;
    await this.#inFlight;
    return this.#waiters.splice(0);
  }
  #schedule() {
    if (this.#stopped || this.#timer !== void 0 || this.#inFlight !== void 0)
      return;
    const wait = this.#nextAt - Date.now();
    if (wait <= 0)
      this.#flush();
    else
      this.#timer = setTimeout(() => {
        this.#timer = void 0;
        this.#flush();
      }, wait);
  }
  #flush() {
    if (this.#stopped || !this.#dirty)
      return;
    this.#dirty = false;
    const waiters = this.#waiters.splice(0);
    const started = Date.now();
    this.#inFlight = this.#write().then((bytes) => {
      this.#nextAt = started + Math.max(this.#minIntervalMs, bytes * 1e3 / PROGRESS_BYTES_PER_SECOND);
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

// node_modules/@earendil-works/pi-durable/dist/harness/usage.js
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
  total.cost.input += usage.cost.input;
  total.cost.output += usage.cost.output;
  total.cost.cacheRead += usage.cost.cacheRead;
  total.cost.cacheWrite += usage.cost.cacheWrite;
  total.cost.total += usage.cost.total;
}
function addUsageState(sum, state2) {
  for (const bucket of ["models", "tools"]) {
    for (const [key, usage] of Object.entries(state2[bucket])) {
      const total = Object.hasOwn(sum[bucket], key) ? sum[bucket][key] : void 0;
      if (total !== void 0)
        addUsage(total, usage);
      else
        Object.defineProperty(sum[bucket], key, {
          value: structuredClone(usage),
          enumerable: true,
          writable: true
        });
    }
  }
}

// node_modules/@earendil-works/pi-durable/dist/harness/tool.js
var ToolTask = defineTask({
  name: "pi.tool",
  version: 1,
  initial: () => ({ phase: "call" }),
  phases: {
    call: async (task, runtime, context) => {
      const call = await readCall(runtime, task.input, context);
      const tool = (await runtime.agent(context)).tools.find((each) => each.name === call.name);
      if (tool === void 0) {
        const error = harnessError("tool_unavailable", `Tool ${call.name} is not available`);
        return settle(runtime, call, COMPLETED, () => error, context);
      }
      const prepared = prepare(tool, call.arguments);
      const checked = "error" in prepared ? prepared : validate(tool, call, prepared.args);
      if ("error" in checked)
        return settle(runtime, call, COMPLETED, () => invalid(checked.error), context);
      let args = checked.args;
      let block;
      await runtime.hooks.each("beforeTool", async (hook2) => {
        if (block !== void 0)
          return;
        try {
          const decision = await hook2({ ...call, arguments: args }, runtime, context);
          if (decision?.block !== void 0)
            block = decision.block;
          else if (decision?.arguments !== void 0)
            args = decision.arguments;
        } catch (error) {
          if (runtime.signal.aborted)
            throw error;
          block = errorText(error);
        }
      });
      if (block !== void 0) {
        const blocked = harnessError("blocked", `Tool call blocked: ${block}`);
        return settle(runtime, call, COMPLETED, () => blocked, context);
      }
      const validated = validate(tool, call, args);
      if ("error" in validated)
        return settle(runtime, call, COMPLETED, () => invalid(validated.error), context);
      const final = validated.args;
      await runtime.commit(async (tx) => {
        const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
        if (slot !== void 0)
          slot.status = "running";
        const intent = { phase: "execute", arguments: final, replay: tool.replay ?? "unsafe" };
        return { status: "running", checkpoint: intent };
      }, context);
      await run(runtime, call, tool, final, context);
    },
    /** Recovery after intent: rerun only when the stored and the current policy both say `safe`. */
    execute: async (task, runtime, context) => {
      const { arguments: args, replay } = task.state.checkpoint;
      const call = await readCall(runtime, task.input, context);
      const tool = (await runtime.agent(context)).tools.find((each) => each.name === call.name);
      if (replay === "safe" && tool?.replay === "safe") {
        await runtime.commit(async (tx) => {
          const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
          if (slot !== void 0)
            clearProgress(slot);
          return void 0;
        }, context);
        return run(runtime, call, tool, args, context);
      }
      const message = `Tool ${call.name} was interrupted and may have partially run`;
      const ending = { status: "failed", message };
      await settle(runtime, call, ending, (slot) => fromSlot(slot, "interrupted", message), context);
    }
  },
  abort: async (task, runtime, context) => {
    const call = await readCall(runtime, task.input, context);
    const message = `Tool ${call.name} was aborted`;
    await settle(runtime, call, { status: "aborted" }, (slot) => fromSlot(slot, "aborted", message), context);
  }
});
async function readCall(runtime, input, context) {
  const entry = await runtime.entry(AssistantEntry, input.assistant, context);
  const message = entry?.model?.[0];
  const call = message?.role === "assistant" ? message.content.find((content) => content.type === "toolCall" && content.id === input.callId) : void 0;
  if (call === void 0)
    throw new Error(`Entry ${input.assistant} has no tool call ${input.callId}`);
  return call;
}
function prepare(tool, args) {
  if (tool.prepareArguments === void 0)
    return { args };
  try {
    return { args: tool.prepareArguments(args) };
  } catch (error) {
    return { error: errorText(error) };
  }
}
function validate(tool, call, args) {
  try {
    return { args: validateToolArguments(tool, { ...call, arguments: args }) };
  } catch (error) {
    return { error: errorText(error) };
  }
}
function invalid(message) {
  return harnessError("invalid_arguments", message);
}
async function run(runtime, call, tool, args, context) {
  const limits = {
    maxBytes: tool.outputLimits?.maxBytes ?? DEFAULT_MAX_BYTES,
    maxLines: tool.outputLimits?.maxLines ?? DEFAULT_MAX_LINES,
    retain: tool.outputLimits?.retain ?? "head"
  };
  const reported = { output: new OutputBuffer(limits), limits, diagnostics: [], details: void 0 };
  const progress = publishProgress(runtime, reported, context);
  let ended = false;
  const assertLive = () => {
    if (ended)
      throw new Error(`Tool call ${call.id} has settled`);
  };
  const api = {
    taskId: runtime.taskId,
    conversationId: runtime.conversationId,
    callId: call.id,
    registry: runtime.registry,
    agent: runtime.agent,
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
    commit: async (change, commitContext) => {
      let result2;
      await runtime.commit(async (tx) => {
        result2 = await change(tx);
        return void 0;
      }, commitContext);
      return result2;
    },
    memo: runtime.memo,
    createTask: async (task, input, options, taskContext) => {
      let id;
      await runtime.commit(async (tx) => {
        id = await tx.createTask(task, input, options);
        return void 0;
      }, taskContext);
      return id;
    },
    getTask: runtime.getTask,
    waitForTask: runtime.waitForTask,
    conversation: runtime.conversation,
    snapshot: runtime.snapshot,
    snapshotAsOf: runtime.snapshotAsOf,
    watchDoc: runtime.watchDoc
  };
  let result;
  let ending = COMPLETED;
  try {
    const env = await runtime.env(context);
    result = await tool.execute(args, { ...api, env }, context);
  } catch (error) {
    if (runtime.signal.aborted) {
      ended = true;
      for (const waiter of await progress.stop())
        waiter.reject(error);
      throw error;
    }
    result = { isError: true, diagnostics: [toolDiagnostic("tool_error", errorText(error))] };
    ending = { status: "failed", message: `Tool ${call.name} threw` };
  }
  ended = true;
  reported.output.end();
  const pending = await progress.stop();
  try {
    const settled = await finalResult(runtime, call, result, reported, context);
    await settle(runtime, call, ending, () => settled, context);
  } catch (error) {
    for (const waiter of pending)
      waiter.reject(error);
    throw error;
  }
  for (const waiter of pending)
    waiter.resolve();
}
function publishProgress(runtime, reported, context) {
  let written = { text: "", details: void 0, diagnostics: 0 };
  return new Progress(async () => {
    const snapshot = reported.output.snapshot();
    const current = { text: snapshot.text, details: reported.details, diagnostics: reported.diagnostics.length };
    const added = reported.diagnostics.slice(written.diagnostics, current.diagnostics);
    const detailsChanged = current.details !== written.details;
    let bytes = 0;
    if (snapshot.text !== written.text) {
      const shared = snapshot.text.startsWith(written.text) ? written.text.length : overlap(written.text, snapshot.text, 65536);
      bytes += utf8ByteLength(snapshot.text.slice(shared));
    }
    if (detailsChanged)
      bytes += utf8ByteLength(JSON.stringify(current.details ?? null));
    if (added.length > 0)
      bytes += utf8ByteLength(JSON.stringify(added));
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
    }, context);
    written = current;
    return bytes;
  }, (error) => {
    if (!runtime.signal.aborted)
      runtime.report(error);
  }, runtime.settings.progress.outputIntervalMs);
}
async function finalResult(runtime, call, result, reported, context) {
  const harness = [];
  const retained = result.content === void 0 ? reported.output.snapshot() : void 0;
  const content = retained === void 0 ? result.content : retained.text === "" ? [] : [{ type: "text", text: retained.text }];
  let final = {
    ...result,
    content,
    details: result.details === void 0 ? reported.details : result.details,
    diagnostics: [...reported.diagnostics, ...result.diagnostics ?? []]
  };
  await runtime.hooks.each("afterTool", async (hook2) => {
    final = await hook2(call, final, runtime, context) ?? final;
  });
  if (retained !== void 0 && retained.droppedBytes > 0 && final.content === content) {
    harness.push(truncated(retained, reported.limits.retain));
  }
  const bounded = boundContent(final.content ?? [], reported.limits);
  if (bounded.droppedBytes > 0)
    harness.push(truncated(bounded, reported.limits.retain));
  return { ...final, content: bounded.content, diagnostics: [...final.diagnostics ?? [], ...harness] };
}
async function settle(runtime, call, ending, build, context) {
  await runtime.commit(async (tx) => {
    const slot = toolSlot(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
    const result = build(slot);
    const entry = await appendToolResult(tx, runtime.conversationId, call, result, runtime.now());
    if (slot !== void 0)
      finishSlot(slot, entry.id);
    const entryId = entry.id;
    if (ending.status === "aborted")
      return { status: "terminal", outcome: { status: "aborted", result: { entryId } } };
    if (ending.status === "failed") {
      const error = { message: ending.message };
      return { status: "terminal", outcome: { status: "failed", error, result: { entryId } } };
    }
    const control = result.control === void 0 ? {} : { control: copyJson(result.control, { omitUndefinedProperties: true }) };
    return { status: "terminal", outcome: { status: "completed", result: { entryId, ...control } } };
  }, context);
}
var COMPLETED = { status: "completed" };
function fromSlot(slot, code, message) {
  const diagnostics = [...slot?.diagnostics ?? []];
  const droppedBytes = slot?.droppedBytes ?? 0;
  if (droppedBytes > 0)
    diagnostics.push(truncated({ droppedBytes, droppedLines: slot?.droppedLines ?? 0 }));
  diagnostics.push(toolDiagnostic(code, message));
  return {
    content: slot?.output === void 0 || slot.output === "" ? [] : [{ type: "text", text: slot.output }],
    isError: true,
    ...slot?.details === void 0 ? {} : { details: slot.details },
    diagnostics
  };
}
function harnessError(code, message) {
  return { content: [], isError: true, diagnostics: [toolDiagnostic(code, message)] };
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
async function appendToolResult(tx, conversationId, call, result, timestamp) {
  const diagnostics = [...result.diagnostics ?? []];
  const content = [...result.content ?? []];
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
function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

// node_modules/@earendil-works/pi-durable/dist/harness/generation.js
var DEFAULT_POLL_AFTER_MS = 5e3;
var GenerationTask = defineTask({
  name: "pi.generation",
  version: 1,
  initial: () => ({ phase: "prepare", attempt: 1 }),
  phases: {
    /**
     * Render the system prompt and tool loadout and append the positional `pi.system` entries they need, then move to
     * `request`. The agent and settings resolved here are fixed for this request. Only the Harness writes to a busy
     * conversation, so the transcript read here is still the tail at the commit.
     */
    prepare: async (task, runtime, context) => {
      const { conversationId } = runtime;
      const agent = await runtime.agent(context);
      const settings2 = runtime.settings;
      const { model, thinkingLevel } = agent;
      const resolved = model === void 0 ? void 0 : runtime.models.getModel(model.provider, model.modelId);
      if (model === void 0 || resolved === void 0)
        return failNoModel(runtime, model, context);
      const { attempt, compacted, overflow } = task.state.checkpoint;
      if (compacted !== void 0 && overflow !== void 0) {
        const [outcome] = await runtime.outcomes([compacted], context);
        if (outcome?.status !== "completed" || outcome.result.entryId === void 0) {
          return failModelError(runtime, overflow, context);
        }
      }
      const view = await runtime.context(conversationId, context);
      const shown = replaySections(view.messages);
      const report = (error) => runtime.report(error);
      let env;
      try {
        env = await runtime.env(context);
      } catch (error) {
        if (context.abortSignal?.aborted)
          throw error;
        report(error);
      }
      const input = { conversationId, agent, env, shown: Object.fromEntries(shown), read: runtime };
      const desired = await renderSections(agent.sections, input, shown, report, context);
      const entries = planSystemEntries(view, desired, agent.tools, runtime.now());
      const threshold = compacted === void 0 ? thresholdCompaction(view, entries, resolved.contextWindow, settings2.compaction) : void 0;
      if (threshold === "blocking") {
        await runtime.commit(async (tx) => {
          const child = await createCompaction(tx, conversationId, { reason: "threshold" }, runtime.taskId);
          const checkpoint = { phase: "prepare", attempt, compacted: child };
          return { status: "waiting", checkpoint, on: [child], policy: "allSettled" };
        }, context);
        return;
      }
      await runtime.commit(async (tx) => {
        let cutoff = (await tx.scanEntries({ conversationId }, 1)).items[0]?.id;
        for (const entry of entries)
          cutoff = (await tx.appendEntry(SystemEntry, conversationId, entry)).id;
        if (cutoff === void 0)
          throw new Error(`Conversation ${conversationId} has no entries to send`);
        if (threshold === "background" && (await tx.doc(LiveDoc, conversationId)).compactions === void 0) {
          await createCompaction(tx, conversationId, { reason: "threshold" });
        }
        const request = {
          attempt,
          ...compacted === void 0 ? {} : { compacted },
          model,
          thinkingLevel,
          streamOptions: settings2.stream,
          cutoff
        };
        return { status: "running", checkpoint: { phase: "request", ...request } };
      }, context);
    },
    request: async (task, runtime, context) => {
      const { attempt, compacted, model: ref, thinkingLevel, streamOptions, cutoff } = task.state.checkpoint;
      const conversationId = runtime.conversationId;
      await runtime.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversationId);
        await convertPartial(tx, live, conversationId);
        live.generation = { attempt };
        return void 0;
      }, context);
      const model = runtime.models.getModel(ref.provider, ref.modelId);
      if (model === void 0)
        return failNoModel(runtime, ref, context);
      const view = await runtime.context(conversationId, context, cutoff);
      let messages = view.messages;
      await runtime.hooks.each("beforeRequest", async (hook2) => {
        const replaced = await hook2({ messages }, runtime, context);
        if (replaced !== void 0)
          messages = replaced.messages;
      });
      const options = {
        ...streamOptions,
        signal: runtime.signal,
        sessionId: await ensureProviderSessionId(runtime, context),
        ...thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }
      };
      const message = await streamResponse(runtime, model, messages, options, attempt, context);
      const request = { attempt, compacted, model: ref, cutoff, messages: view.messages };
      await classify(runtime, request, message, context);
    },
    retry: async (task, runtime, context) => {
      const { attempt, compacted, until } = task.state.checkpoint;
      await runtime.sleep(until, context);
      await runtime.commit(async (tx) => {
        (await tx.doc(LiveDoc, runtime.conversationId)).generation = { attempt: attempt + 1 };
        const checkpoint = {
          phase: "prepare",
          attempt: attempt + 1,
          ...compacted === void 0 ? {} : { compacted }
        };
        return { status: "running", checkpoint };
      }, context);
    },
    poll: async (task, runtime, context) => {
      const { attempt, compacted, model: ref, cutoff, handle, pollAt } = task.state.checkpoint;
      const model = runtime.models.getModel(ref.provider, ref.modelId);
      if (model === void 0)
        return failNoModel(runtime, ref, context);
      await runtime.sleep(pollAt, context);
      const message = await runtime.models.fetchDeferred(model, handle, { signal: runtime.signal });
      const request = { attempt, compacted, model: ref, cutoff, pollAt };
      await classify(runtime, request, message, context);
    },
    tools: async (task, runtime, context) => {
      const { assistant, tools, pending } = task.state.checkpoint;
      const [next, ...rest] = pending;
      if (next === void 0)
        return finishToolRound(runtime, assistant, tools, context);
      await runtime.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, runtime.conversationId);
        const taskId = await createToolTask(tx, runtime, assistant, next);
        const slot = live.tools?.find((slot2) => slot2.callId === next && slot2.taskId === void 0);
        if (slot !== void 0)
          slot.taskId = taskId;
        const checkpoint = {
          phase: "tools",
          assistant,
          tools: [...tools, taskId],
          pending: rest
        };
        return { status: "waiting", checkpoint, on: [taskId], policy: "allSettled" };
      }, context);
    }
  },
  abort: async (task, runtime, context) => {
    const checkpoint = task.state.checkpoint;
    if (checkpoint.phase === "poll") {
      const model = runtime.models.getModel(checkpoint.model.provider, checkpoint.model.modelId);
      if (model !== void 0) {
        try {
          await runtime.models.cancelDeferred(model, checkpoint.handle, { signal: runtime.signal });
        } catch (error) {
          runtime.report(error);
        }
      }
    }
    const conversationId = runtime.conversationId;
    const unstarted = checkpoint.phase === "tools" ? await readCalls(runtime, checkpoint.assistant, checkpoint.pending, context) : [];
    await runtime.commit(async (tx) => {
      const live = await tx.doc(LiveDoc, conversationId);
      await convertPartial(tx, live, conversationId);
      for (const call of unstarted) {
        const result = harnessError("aborted", `Tool ${call.name} was aborted`);
        await appendToolResult(tx, conversationId, call, result, runtime.now());
      }
      endRun(tx, live, runtime.taskId, { status: "unanswered", reason: "aborted" });
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context);
  }
});
async function readCalls(runtime, assistant, callIds, context) {
  const message = (await runtime.entry(AssistantEntry, assistant, context))?.model?.[0];
  const calls = message?.role === "assistant" ? message.content.filter((content) => content.type === "toolCall") : [];
  return callIds.flatMap((id) => calls.filter((call) => call.id === id).slice(0, 1));
}
function createToolTask(tx, runtime, assistant, callId) {
  return tx.createTask(ToolTask, { assistant, callId }, { ownership: { kind: "task", taskId: runtime.taskId } });
}
function thresholdCompaction(view, planned, contextWindow, policy) {
  if (!policy.enabled || contextWindow <= 0)
    return void 0;
  const tokens = estimateContext(view, planned.flatMap((entry) => entry.model ?? []));
  const blocking = contextWindow - policy.reserveTokens;
  const background = blocking - policy.backgroundTokens;
  const over = tokens > blocking ? "blocking" : policy.backgroundTokens > 0 && tokens > background ? "background" : void 0;
  if (over === void 0 || selectCut(view, policy.keepRecentTokens) === void 0)
    return void 0;
  return over;
}
async function failModelError(runtime, text, context) {
  await runtime.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, runtime.conversationId);
    endRun(tx, live, runtime.taskId, { status: "unanswered", reason: "model_error", detail: text });
    return {
      status: "terminal",
      outcome: { status: "failed", error: { message: text, detail: { reason: "model_error" } } }
    };
  }, context);
}
async function failNoModel(runtime, ref, context) {
  const message = ref === void 0 ? "No model is configured" : `Model ${ref.provider}/${ref.modelId} is not available`;
  await runtime.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, runtime.conversationId);
    endRun(tx, live, runtime.taskId, { status: "unanswered", reason: "no_model" });
    return { status: "terminal", outcome: { status: "failed", error: { message, detail: { reason: "no_model" } } } };
  }, context);
}
async function convertPartial(tx, live, conversationId) {
  const partial = live.generation?.message;
  if (partial === void 0)
    return;
  const message = copyJson(partial);
  await appendAssistant(tx, conversationId, { ...message, stopReason: "aborted" });
}
async function streamResponse(runtime, model, messages, options, attempt, context) {
  const interval = runtime.settings.progress.partialIntervalMs;
  let pending;
  let timer;
  let inFlight;
  let stopped = false;
  const flush = () => {
    timer = void 0;
    const partial = pending;
    pending = void 0;
    if (partial === void 0 || stopped)
      return;
    inFlight = (async () => {
      const message = copyJson(partial, { omitUndefinedProperties: true });
      await runtime.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, runtime.conversationId);
        live.generation ??= { attempt };
        assignJson(live.generation, "message", message);
        return void 0;
      }, context);
    })().catch((error) => {
      if (!runtime.signal.aborted)
        runtime.report(error);
    }).finally(() => {
      inFlight = void 0;
      if (pending !== void 0 && !stopped)
        timer = setTimeout(flush, interval);
    });
  };
  try {
    const events = runtime.models.streamSimple(model, { messages: [...messages] }, options);
    for await (const event of events) {
      if (event.type === "done" || event.type === "error" || event.partial.content.length === 0)
        continue;
      pending = event.partial;
      if (timer === void 0 && inFlight === void 0)
        timer = setTimeout(flush, interval);
    }
    return await events.result();
  } finally {
    stopped = true;
    clearTimeout(timer);
    await inFlight;
  }
}
async function classify(runtime, request, message, context) {
  runtime.signal.throwIfAborted();
  const conversationId = runtime.conversationId;
  const { attempt, compacted, model: ref, cutoff } = request;
  if (message.stopReason === "deferred" && message.deferred !== void 0) {
    const handle = message.deferred;
    const pollAt = Math.max(runtime.now() + (handle.pollAfterMs ?? DEFAULT_POLL_AFTER_MS), request.pollAt === void 0 ? Number.NEGATIVE_INFINITY : request.pollAt + 1);
    await runtime.commit(async (tx) => {
      (await tx.doc(LiveDoc, conversationId)).generation = { attempt, deferred: { pollAt } };
      const checkpoint = {
        phase: "poll",
        attempt,
        ...compacted === void 0 ? {} : { compacted },
        model: ref,
        cutoff,
        handle,
        pollAt
      };
      return { status: "running", checkpoint };
    }, context);
    return;
  }
  await runtime.hooks.each("afterResponse", (hook2) => hook2(message, runtime, context));
  const calls = message.content.filter((content) => content.type === "toolCall");
  if (message.stopReason === "toolUse" && calls.length > 0) {
    return startToolRound(runtime, request, message, calls, context);
  }
  if (message.stopReason === "stop" || message.stopReason === "length" || message.stopReason === "toolUse") {
    return answer(runtime, message, context);
  }
  const settings2 = runtime.settings;
  const overflow = message.stopReason === "error" && isContextOverflow(message);
  if (overflow && compacted === void 0 && settings2.compaction.enabled) {
    const policy2 = settings2.compaction;
    const view = await runtime.context(conversationId, context, cutoff);
    if (selectCut(view, policy2.keepRecentTokens) !== void 0) {
      const text = message.errorMessage ?? "Context overflow";
      await runtime.commit(async (tx) => {
        const live = await tx.doc(LiveDoc, conversationId);
        await appendAssistant(tx, conversationId, message);
        delete live.generation;
        const child = await createCompaction(tx, conversationId, { reason: "overflow" }, runtime.taskId);
        const checkpoint = { phase: "prepare", attempt, compacted: child, overflow: text };
        return { status: "waiting", checkpoint, on: [child], policy: "allSettled" };
      }, context);
      return;
    }
  }
  const policy = settings2.retry;
  const retry = message.stopReason === "error" && !overflow && isRetryableAssistantError(message) && policy.enabled && attempt <= policy.maxRetries;
  const until = retry ? runtime.now() + retryDelayMs(policy, attempt) : 0;
  await runtime.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, conversationId);
    await appendAssistant(tx, conversationId, message);
    if (retry) {
      live.generation = { attempt, retry: { at: until, error: message.errorMessage ?? "" } };
      const checkpoint = {
        phase: "retry",
        attempt,
        ...compacted === void 0 ? {} : { compacted },
        until
      };
      return { status: "running", checkpoint };
    }
    const text = message.errorMessage ?? `Model response ended with stop reason ${message.stopReason}`;
    endRun(tx, live, runtime.taskId, { status: "unanswered", reason: "model_error", detail: text });
    return {
      status: "terminal",
      outcome: { status: "failed", error: { message: text, detail: { reason: "model_error" } } }
    };
  }, context);
}
async function answer(runtime, message, context) {
  let continuation;
  await runtime.hooks.each("onYield", async (hook2) => {
    if (continuation !== void 0)
      return;
    continuation = (await hook2(message, runtime, context))?.continue;
  });
  const conversationId = runtime.conversationId;
  await runtime.commit(async (tx) => {
    const boundary = await prepareBoundary(tx, conversationId, runtime.settings);
    const live = await tx.doc(LiveDoc, conversationId);
    const entry = await appendAssistant(tx, conversationId, message);
    const result = { status: "terminal", outcome: { status: "completed", result: { entryId: entry.id } } };
    const { users, reset } = await applyBoundary(tx, boundary, "final", runtime.now());
    if (continuation !== void 0 && users.length === 0 && !reset) {
      const user = { role: "user", content: continuation, timestamp: runtime.now() };
      await tx.appendEntry(UserEntry, conversationId, { model: [user] });
      handOver(live, runtime.taskId, await createGeneration(tx, conversationId));
      delete live.generation;
      return result;
    }
    endRun(tx, live, runtime.taskId, { status: "done", answer: entry.id });
    if (users.length > 0)
      await startRun(tx, conversationId, live, users);
    return result;
  }, context);
}
async function startToolRound(runtime, request, message, calls, context) {
  const conversationId = runtime.conversationId;
  const messages = request.messages ?? (await runtime.context(conversationId, context, request.cutoff)).messages;
  const offered = new Set(getCurrentTools(messages).map((tool) => tool.name));
  const tools = (await runtime.agent(context)).tools;
  const sequential = runtime.settings.toolExecution === "sequential" || calls.some((call) => offered.has(call.name) && tools.find((tool) => tool.name === call.name)?.executionMode === "sequential");
  await runtime.commit(async (tx) => {
    const live = await tx.doc(LiveDoc, conversationId);
    const entry = await appendAssistant(tx, conversationId, message);
    const slots = [];
    const tools2 = [];
    const pending = [];
    for (const call of calls) {
      if (!offered.has(call.name)) {
        const unavailable = harnessError("tool_unavailable", `Tool ${call.name} is not available`);
        const result = await appendToolResult(tx, conversationId, call, unavailable, runtime.now());
        slots.push({ callId: call.id, name: call.name, status: "done", entry: result.id });
        continue;
      }
      if (sequential && tools2.length > 0) {
        pending.push(call.id);
        slots.push({ callId: call.id, name: call.name, status: "pending" });
        continue;
      }
      const taskId = await createToolTask(tx, runtime, entry.id, call.id);
      tools2.push(taskId);
      slots.push({ callId: call.id, name: call.name, taskId, status: "pending" });
    }
    delete live.generation;
    live.tools = slots;
    const checkpoint = { phase: "tools", assistant: entry.id, tools: tools2, pending };
    return { status: "waiting", checkpoint, on: tools2, policy: "allSettled" };
  }, context);
}
async function finishToolRound(runtime, assistant, tools, context) {
  const conversationId = runtime.conversationId;
  const controls = /* @__PURE__ */ new Map();
  const outcomes = await runtime.outcomes(tools, context);
  tools.forEach((id, index3) => {
    const outcome = outcomes[index3];
    controls.set(id, outcome.status === "completed" ? outcome.result.control : void 0);
  });
  const slots = (await runtime.snapshot(LiveDoc, conversationId, context))?.tools ?? [];
  const results = slots.flatMap((slot) => slot.entry === void 0 ? [] : [slot.entry]);
  await runtime.hooks.each("afterTools", (hook2) => hook2(assistant, results, runtime, context));
  const terminate = slots.length > 0 && slots.every((slot) => slot.taskId !== void 0 && controls.get(slot.taskId)?.terminate === true);
  const added = [...controls.values()].flatMap((control) => control?.addTools ?? []);
  const handoff = [...controls.values()].findLast((control) => control?.handoff !== void 0)?.handoff;
  await runtime.commit(async (tx) => {
    const boundary = await prepareBoundary(tx, conversationId, runtime.settings);
    if (added.length > 0)
      await addTools(tx, conversationId, added);
    const live = await tx.doc(LiveDoc, conversationId);
    const now = runtime.now();
    if (terminate || handoff !== void 0) {
      if (handoff !== void 0) {
        const message = { role: "user", content: handoff, timestamp: now };
        const entry = await tx.appendEntry(ResetEntry, conversationId, { head: "self", model: [message] });
        boundary.head = entry.id;
      }
      const { users } = await applyBoundary(tx, boundary, "final", now);
      endRun(tx, live, runtime.taskId, { status: "done", answer: assistant });
      if (users.length > 0)
        await startRun(tx, conversationId, live, users);
    } else {
      const { users, reset } = await applyBoundary(tx, boundary, "postTools", now);
      if (reset) {
        endRun(tx, live, runtime.taskId, { status: "unanswered", reason: "reset" });
        if (users.length > 0)
          await startRun(tx, conversationId, live, users);
      } else {
        delete live.tools;
        if (live.run?.taskId === runtime.taskId)
          live.run.inputs.push(...users);
        handOver(live, runtime.taskId, await createGeneration(tx, conversationId));
      }
    }
    return { status: "terminal", outcome: { status: "completed", result: { entryId: assistant } } };
  }, context);
}
async function appendAssistant(tx, conversationId, message) {
  await recordUsage(tx, conversationId, "models", `${message.provider}/${message.model}`, message.usage);
  return tx.appendEntry(AssistantEntry, conversationId, { model: [message] });
}
async function startRun(tx, conversationId, live, inputs) {
  live.run = { taskId: await createGeneration(tx, conversationId), inputs };
}
function createGeneration(tx, conversationId) {
  return tx.createTask(GenerationTask, {}, { ownership: { kind: "conversation" }, conversationId });
}
function handOver(live, from, to) {
  if (live.run?.taskId === from)
    live.run.taskId = to;
}

// node_modules/@earendil-works/pi-durable/dist/harness/live.js
var LiveDoc = defineDoc({
  kind: "pi.live",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "initial",
  initial: () => ({}),
  // REMINDER: a complete base whenever nothing runs (spec §8.2): no generation and no running tool slot. That holds
  // while idle, in the commit handing a generation over to its tool round, and between tools, so the delta chain
  // spans at most one generation or the overlapping execution of one round's tools. A slot holds output only while
  // running, so every base is small. Do not add a delta-count bound; the tool output benchmark checks this rule.
  checkpointWhen: (value) => value.generation === void 0 && !(value.tools ?? []).some((slot) => slot.status === "running")
});
var RUN_TASK_KINDS = /* @__PURE__ */ new Set(["pi.generation"]);
var TOOL_TASK_KIND = "pi.tool";
var COMPACTION_TASK_KIND = "pi.compaction";
function endRun(tx, live, taskId, settlement) {
  if (live.run?.taskId === taskId) {
    for (const id of live.run.inputs)
      tx.settleSubmission(id, settlement);
    delete live.run;
  }
  delete live.generation;
  delete live.tools;
}
function addCompactionStatus(live, status) {
  live.compactions ??= [];
  live.compactions.push(status);
}
function compactionStatus(live, taskId) {
  return live.compactions?.find((status) => status.taskId === taskId);
}
function removeCompactionStatus(live, taskId) {
  const statuses = live.compactions;
  if (statuses === void 0)
    return;
  const index3 = statuses.findIndex((status) => status.taskId === taskId);
  if (index3 >= 0)
    statuses.splice(index3, 1);
  if (statuses.length === 0)
    delete live.compactions;
}
function toolSlot(live, taskId) {
  return live.tools?.find((slot) => slot.taskId === taskId);
}
function finishSlot(slot, entry) {
  slot.status = "done";
  if (entry !== void 0)
    slot.entry = entry;
  clearProgress(slot);
}
function clearProgress(slot) {
  delete slot.output;
  delete slot.droppedBytes;
  delete slot.droppedLines;
  delete slot.details;
  delete slot.diagnostics;
}
async function settleSchedulerOutcome(tx, record, outcome) {
  if (record.kind === TOOL_TASK_KIND) {
    const slot = toolSlot(await tx.doc(LiveDoc, record.conversationId), record.id);
    if (slot !== void 0)
      finishSlot(slot, void 0);
    return;
  }
  if (record.kind === COMPACTION_TASK_KIND) {
    removeCompactionStatus(await tx.doc(LiveDoc, record.conversationId), record.id);
    return;
  }
  if (!RUN_TASK_KINDS.has(record.kind))
    return;
  const live = await tx.doc(LiveDoc, record.conversationId);
  if (live.run?.taskId !== record.id)
    return;
  await convertPartial(tx, live, record.conversationId);
  endRun(tx, live, record.id, outcome.status === "faulted" ? { status: "unanswered", reason: "faulted", detail: outcome.error.message } : { status: "unanswered", reason: outcome.reason });
}

// node_modules/@earendil-works/pi-durable/dist/harness/util.js
var Waiters = class {
  #sets = /* @__PURE__ */ new Map();
  add(key, context) {
    const signal = context.abortSignal;
    if (signal?.aborted)
      return Promise.reject(signal.reason);
    const waiter = Promise.withResolvers();
    const set = this.#sets.get(key) ?? /* @__PURE__ */ new Set();
    this.#sets.set(key, set.add(waiter));
    if (signal !== void 0) {
      const onAbort = () => {
        set.delete(waiter);
        if (set.size === 0 && this.#sets.get(key) === set)
          this.#sets.delete(key);
        waiter.reject(signal.reason);
      };
      signal.addEventListener("abort", onAbort, { once: true });
      const detach = () => signal.removeEventListener("abort", onAbort);
      waiter.promise.then(detach, detach);
    }
    return waiter.promise;
  }
  keys() {
    return [...this.#sets.keys()];
  }
  resolve(key, value) {
    const set = this.#sets.get(key);
    this.#sets.delete(key);
    for (const waiter of set ?? [])
      waiter.resolve(value);
  }
  rejectAll(error) {
    const sets = [...this.#sets.values()];
    this.#sets.clear();
    for (const set of sets)
      for (const waiter of set)
        waiter.reject(error);
  }
};
async function scanAll(scan) {
  const items = [];
  let cursor;
  do {
    const page2 = await scan(cursor);
    items.push(...page2.items);
    cursor = page2.next;
  } while (cursor !== void 0);
  return items;
}
function closedError() {
  return new Error("Harness is closed");
}

// node_modules/@earendil-works/pi-durable/dist/harness/submissions.js
var Submissions = class {
  #session;
  #storage;
  #now;
  /** Read at each admission, on the Session line. */
  #queueModes;
  /** Enable task scheduling; submitting or waiting asks for progress. */
  #resume;
  #waiters = new Waiters();
  #closed = false;
  constructor(session, storage, now, queueModes, resume) {
    this.#session = session;
    this.#storage = storage;
    this.#now = now;
    this.#queueModes = queueModes;
    this.#resume = resume;
    session.subscribeCommits((publication) => this.#observe(publication));
    session.subscribeClose(() => {
      this.#closed = true;
      this.#waiters.rejectAll(closedError());
    });
  }
  /** Admit a submission in one commit; see `admitSubmission()`. */
  async submit(conversationId, draft, context) {
    this.#resume();
    const id = await this.#session.commitWith((tx) => admitSubmission(tx, conversationId, draft, this.#now(), this.#queueModes()), context);
    return new SubmissionHandle(id, this);
  }
  /** Handle for an existing submission, or `undefined`. */
  async get(id, context) {
    const record = await this.#session.readOnLine(() => this.#storage.submission(id, context));
    return record === void 0 ? void 0 : new SubmissionHandle(record.id, this);
  }
  async status(id, context) {
    const record = await this.#session.readOnLine(() => this.#storage.submission(id, context));
    if (record === void 0)
      throw new Error(`Submission ${id} does not exist`);
    return record;
  }
  async wait(id, context) {
    this.#resume();
    const found = await this.#session.readOnLine(async () => {
      const record = await this.#storage.submission(id, context);
      if (record === void 0)
        throw new Error(`Submission ${id} does not exist`);
      if (isSettled(record))
        return { promise: Promise.resolve(record) };
      if (this.#closed)
        throw closedError();
      return { promise: this.#waiters.add(id, context) };
    });
    return found.promise;
  }
  /** Withdraw a queued submission and remove its inbox item; placed inputs and settled submissions are reported. */
  abort(id, context, conversationId) {
    return this.#session.commitWith(async (tx) => {
      const record = await tx.submission(id);
      if (record === void 0 || conversationId !== void 0 && record.conversationId !== conversationId) {
        return "not_found";
      }
      if (record.status === "queued") {
        tx.settleSubmission(id, { status: "unanswered", reason: "aborted" });
        await removeInboxItem(tx, record.conversationId, id);
        return "aborted";
      }
      return record.status === "placed" ? "already_placed" : "settled";
    }, context);
  }
  #observe(publication) {
    for (const change of publication.changes) {
      if (change.type !== "submission" || !isSettled(change.value))
        continue;
      this.#waiters.resolve(change.value.id, change.value);
    }
  }
};
var SubmissionHandle = class {
  id;
  #submissions;
  constructor(id, submissions) {
    this.id = id;
    this.#submissions = submissions;
  }
  status(context) {
    return this.#submissions.status(this.id, context);
  }
  wait(context) {
    return this.#submissions.wait(this.id, context);
  }
  async abort(context) {
    const result = await this.#submissions.abort(this.id, context);
    if (result === "not_found")
      throw new Error(`Submission ${this.id} does not exist`);
    return result;
  }
};
function isSettled(record) {
  return record.status === "done" || record.status === "unanswered";
}
async function admitSubmission(tx, conversationId, draft, now, queueModes) {
  if (draft.requestId !== void 0) {
    const existing = await tx.submissionByRequest(conversationId, draft.requestId);
    if (existing !== void 0) {
      if (existing.type !== draft.type) {
        throw new Error(`Request ${draft.requestId} already identifies a submission of type ${existing.type}`);
      }
      return existing.id;
    }
  }
  const live = await tx.doc(LiveDoc, conversationId);
  const busy = live.run !== void 0;
  if (busy && draft.type === "input" && draft.whenBusy === "reject")
    throw new ConversationBusy(conversationId);
  const requestId = draft.requestId === void 0 ? {} : { requestId: draft.requestId };
  const boundary = busy ? void 0 : await prepareBoundary(tx, conversationId, queueModes);
  if (boundary === void 0 || boundary.inbox.items.length > 0) {
    const { id: id2 } = await tx.createSubmission({
      conversationId,
      ...requestId,
      type: draft.type,
      status: "queued"
    });
    const value = copyJson(draft.type === "write" ? draft.entry : draft.content, {
      omitUndefinedProperties: true
    });
    const items = (boundary?.inbox ?? await tx.doc(InboxDoc, conversationId)).items;
    if (draft.type === "write")
      items.push({ id: id2, mode: "write", entry: value });
    else {
      const mode = draft.whenBusy === "steer" ? "steer" : "followUp";
      items.push({ id: id2, mode, content: value });
    }
    if (boundary === void 0)
      return id2;
    const { users } = await applyBoundary(tx, boundary, "final", now);
    if (users.length > 0)
      await startRun(tx, conversationId, live, users);
    return id2;
  }
  if (draft.type === "write") {
    if (isStale(boundary, draft.entry)) {
      const stale = { status: "unanswered", reason: "stale" };
      return (await tx.createSubmission({ conversationId, ...requestId, type: "write", ...stale })).id;
    }
    const entry2 = await tx.appendEntry(conversationId, draft.entry);
    const write = { conversationId, ...requestId, type: "write", status: "done", entry: entry2.id };
    return (await tx.createSubmission(write)).id;
  }
  const message = { role: "user", content: draft.content, timestamp: now };
  const entry = await tx.appendEntry(UserEntry, conversationId, { model: [message] });
  const input = { conversationId, ...requestId, type: "input", status: "placed", entry: entry.id };
  const { id } = await tx.createSubmission(input);
  await startRun(tx, conversationId, live, [id]);
  return id;
}

// node_modules/@earendil-works/pi-durable/dist/harness/compaction.js
var TOOL_RESULT_MAX_CHARS = 2e3;
var SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
var SUMMARY_SUFFIX = "\n</summary>";
var SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant. Your task is to read a conversation between a user and an AI assistant, then produce a structured summary following the exact format specified.

Do NOT continue the conversation. Do NOT respond to any questions in the conversation. ONLY output the structured summary.`;
var SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work. If the conversation starts with an earlier summary, preserve its information and fold the newer messages into it.

Use this EXACT format:

## Goal
[What is the user trying to accomplish? Can be multiple items if the session covers different tasks.]

## Constraints & Preferences
- [Any constraints, preferences, or requirements mentioned by user]
- [Or "(none)" if none were mentioned]

## Progress
### Done
- [x] [Completed tasks/changes]

### In Progress
- [ ] [Current work]

### Blocked
- [Issues preventing progress, if any]

## Key Decisions
- **[Decision]**: [Brief rationale]

## Next Steps
1. [Ordered list of what should happen next]

## Critical Context
- [Any data, examples, or references needed to continue]
- [Or "(none)" if not applicable]

Keep each section concise. Preserve exact file paths, function names, and error messages.`;
var CompactionTask = defineTask({
  name: "pi.compaction",
  version: 1,
  initial: () => ({ phase: "select" }),
  phases: {
    select: async (task, runtime, context) => {
      const { conversationId } = runtime;
      const agent = await runtime.agent(context);
      const settings2 = runtime.settings;
      const ref = agent.model;
      const model = ref === void 0 ? void 0 : runtime.models.getModel(ref.provider, ref.modelId);
      if (ref === void 0 || model === void 0)
        return failNoModel2(runtime, ref, context);
      const policy = settings2.compaction;
      const view = await runtime.context(conversationId, context);
      const cut = selectCut(view, policy.keepRecentTokens);
      if (cut === void 0)
        return complete(runtime, context);
      const firstKept = view.entries[cut].id;
      const { reason, instructions } = task.input;
      const compaction = {
        reason,
        entries: view.entries.slice(0, cut),
        messages: summarizedMessages(view, cut),
        firstKept,
        ...instructions === void 0 ? {} : { instructions }
      };
      let decision;
      await runtime.hooks.each("beforeCompact", async (hook2) => {
        if (decision === void 0)
          decision = await hook2(compaction, runtime, context);
      });
      if (decision !== void 0 && "decline" in decision)
        return complete(runtime, context);
      if (decision !== void 0)
        return place(runtime, firstKept, decision.summary, context);
      const request = {
        attempt: 1,
        model: ref,
        thinkingLevel: agent.thinkingLevel,
        streamOptions: settings2.stream,
        maxTokens: Math.min(Math.floor(0.8 * policy.reserveTokens), model.maxTokens > 0 ? model.maxTokens : Number.POSITIVE_INFINITY),
        tail: view.entries.reduce((tail, entry) => entry.id > tail ? entry.id : tail, firstKept),
        firstKept
      };
      await runtime.commit(() => ({ status: "running", checkpoint: { phase: "summarize", ...request } }), context);
    },
    summarize: async (task, runtime, context) => {
      const { phase: _, ...request } = task.state.checkpoint;
      const { model: ref, thinkingLevel, streamOptions, maxTokens, tail, firstKept, attempt } = request;
      const model = runtime.models.getModel(ref.provider, ref.modelId);
      if (model === void 0)
        return failNoModel2(runtime, ref, context);
      const view = await runtime.context(runtime.conversationId, context, tail);
      const cut = view.entries.findIndex((entry) => entry.id === firstKept);
      const now = runtime.now();
      const messages = [
        { role: "system", content: SUMMARIZATION_SYSTEM_PROMPT, timestamp: now },
        {
          role: "user",
          content: [{ type: "text", text: summaryPrompt(summarizedMessages(view, cut), task.input.instructions) }],
          timestamp: now
        }
      ];
      const { deferred: _deferred, ...forwarded } = streamOptions;
      const options = {
        ...forwarded,
        cacheRetention: "none",
        maxTokens,
        signal: runtime.signal,
        sessionId: await ensureProviderSessionId(runtime, context),
        ...thinkingLevel === "off" ? {} : { reasoning: thinkingLevel }
      };
      const message = await runtime.models.completeSimple(model, { messages }, options);
      runtime.signal.throwIfAborted();
      const summary = summaryText(message);
      const policy = runtime.settings.retry;
      const retry = message.stopReason === "error" && isRetryableAssistantError(message) && policy.enabled && attempt <= policy.maxRetries;
      const until = retry ? runtime.now() + retryDelayMs(policy, attempt) : 0;
      await runtime.commit(async (tx, current) => {
        await recordUsage(tx, runtime.conversationId, "models", `${message.provider}/${message.model}`, message.usage);
        const live = await tx.doc(LiveDoc, runtime.conversationId);
        if (summary !== void 0)
          return placeSummary(tx, runtime, current, live, firstKept, summary);
        if (retry) {
          const status = compactionStatus(live, runtime.taskId);
          if (status !== void 0)
            status.retry = { at: until, error: message.errorMessage ?? "" };
          return { status: "running", checkpoint: { phase: "retry", ...request, until } };
        }
        removeCompactionStatus(live, runtime.taskId);
        const text = summaryFailure(message);
        return {
          status: "terminal",
          outcome: { status: "failed", error: { message: text, detail: { reason: "model_error" } } }
        };
      }, context);
    },
    retry: async (task, runtime, context) => {
      const { phase: _, until, ...request } = task.state.checkpoint;
      await runtime.sleep(until, context);
      const attempt = request.attempt + 1;
      await runtime.commit(async (tx) => {
        const status = compactionStatus(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
        if (status !== void 0) {
          status.attempt = attempt;
          delete status.retry;
        }
        return { status: "running", checkpoint: { phase: "summarize", ...request, attempt } };
      }, context);
    }
  },
  abort: async (_task, runtime, context) => {
    await runtime.commit(async (tx) => {
      removeCompactionStatus(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context);
  }
});
async function createCompaction(tx, conversationId, input, owner) {
  const ownership = owner === void 0 ? { kind: "conversation" } : { kind: "task", taskId: owner };
  const background = owner === void 0 && input.reason !== "manual";
  const taskId = await tx.createTask(CompactionTask, input, { ownership, conversationId, background });
  const status = { taskId, reason: input.reason, blocking: owner !== void 0, attempt: 1 };
  addCompactionStatus(await tx.doc(LiveDoc, conversationId), status);
  return taskId;
}
function selectCut(view, keepRecentTokens) {
  const { contributions } = view;
  const start = view.head === void 0 ? 0 : 1;
  const candidates = [];
  for (let index3 = start; index3 < contributions.length; index3++) {
    if (isCandidate(contributions, index3))
      candidates.push(index3);
  }
  let kept = 0;
  let cut;
  for (let index3 = contributions.length - 1; index3 >= start; index3--) {
    for (const message of contributions[index3])
      kept += estimateMessageTokens(message);
    if (kept < keepRecentTokens)
      continue;
    cut = candidates.find((candidate) => candidate >= index3) ?? candidates.at(-1);
    break;
  }
  if (cut === void 0)
    return void 0;
  for (let index3 = start; index3 < cut; index3++)
    if (contributions[index3].length > 0)
      return cut;
  return void 0;
}
function isCandidate(contributions, index3) {
  const first = contributions[index3][0];
  if (first?.role === "assistant")
    return true;
  if (first?.role !== "user")
    return false;
  let calls = /* @__PURE__ */ new Set();
  for (let before = index3 - 1; before >= 0; before--) {
    const assistant = contributions[before].findLast((message) => message.role === "assistant");
    if (assistant === void 0)
      continue;
    calls = new Set(assistant.content.flatMap((content) => content.type === "toolCall" ? [content.id] : []));
    break;
  }
  if (calls.size === 0)
    return true;
  for (let after = index3; after < contributions.length; after++) {
    for (const [position, message] of contributions[after].entries()) {
      if (message.role === "assistant" && (after > index3 || position > 0))
        return true;
      if (message.role === "toolResult" && calls.has(message.toolCallId))
        return false;
    }
  }
  return true;
}
function summarizedMessages(view, cut) {
  return orderToolResults(view.contributions.slice(0, cut).flat());
}
function estimateContext(view, extra) {
  let measured;
  const after = view.head?.id ?? Number.NEGATIVE_INFINITY;
  for (let index3 = view.entries.length - 1; index3 >= 0 && measured === void 0; index3--) {
    if (view.entries[index3].id <= after)
      continue;
    measured = view.contributions[index3].findLast((message) => message.role === "assistant" && calculateContextTokens(message.usage) > 0);
  }
  const from = measured === void 0 ? 0 : view.messages.lastIndexOf(measured) + 1;
  let tokens = measured === void 0 ? 0 : calculateContextTokens(measured.usage);
  for (const message of view.messages.slice(from))
    tokens += estimateMessageTokens(message);
  for (const message of extra)
    tokens += estimateMessageTokens(message);
  return tokens;
}
function summaryText(message) {
  if (message.stopReason !== "stop" || message.content.some((content) => content.type === "toolCall"))
    return void 0;
  const text = message.content.flatMap((content) => content.type === "text" ? [content.text] : []).join("\n").trim();
  return text.length === 0 ? void 0 : text;
}
function summaryFailure(message) {
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    return `Summarization failed: ${message.errorMessage ?? message.stopReason}`;
  }
  if (message.stopReason === "length")
    return "Summarization hit the token limit; the summary is incomplete";
  if (message.content.some((content) => content.type === "toolCall"))
    return "Summarization attempted to call a tool";
  return "Summarization produced no text";
}
function summaryPrompt(messages, instructions) {
  const focus = instructions === void 0 ? "" : `

Additional focus: ${instructions}`;
  return `<conversation>
${serializeConversation(messages)}
</conversation>

${SUMMARIZATION_PROMPT}${focus}`;
}
function serializeConversation(messages) {
  const parts = [];
  for (const message of messages) {
    if (message.role === "user") {
      const text = contentText2(message.content);
      if (text.length > 0)
        parts.push(`[User]: ${text}`);
    } else if (message.role === "assistant") {
      const thinking = message.content.flatMap((content) => content.type === "thinking" ? [content.thinking] : []);
      const text = message.content.flatMap((content) => content.type === "text" ? [content.text] : []);
      const calls = message.content.flatMap((content) => content.type === "toolCall" ? [
        `${content.name}(${Object.entries(content.arguments).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(", ")})`
      ] : []);
      if (thinking.length > 0)
        parts.push(`[Assistant thinking]: ${thinking.join("\n")}`);
      if (text.length > 0)
        parts.push(`[Assistant]: ${text.join("\n")}`);
      if (calls.length > 0)
        parts.push(`[Assistant tool calls]: ${calls.join("; ")}`);
    } else if (message.role === "toolResult") {
      const text = contentText2(message.content);
      if (text.length > 0)
        parts.push(`[Tool result]: ${truncate(text, TOOL_RESULT_MAX_CHARS)}`);
    }
  }
  return parts.join("\n\n");
}
function contentText2(content) {
  if (typeof content === "string")
    return content;
  return content.flatMap((block) => block.type === "text" && block.text !== void 0 ? [block.text] : []).join("\n");
}
function truncate(text, maxChars) {
  if (text.length <= maxChars)
    return text;
  return `${text.slice(0, maxChars)}

[... ${text.length - maxChars} more characters truncated]`;
}
async function place(runtime, firstKept, summary, context) {
  await runtime.commit(async (tx, current) => placeSummary(tx, runtime, current, await tx.doc(LiveDoc, runtime.conversationId), firstKept, summary), context);
}
async function placeSummary(tx, runtime, current, live, firstKept, summary) {
  removeCompactionStatus(live, runtime.taskId);
  const text = `${SUMMARY_PREFIX}${summary}${SUMMARY_SUFFIX}`;
  const entry = {
    kind: CompactionEntry.kind,
    head: firstKept,
    model: [{ role: "user", content: [{ type: "text", text }], timestamp: runtime.now() }],
    data: { reason: current.input.reason }
  };
  const result = current.owner === void 0 ? {
    submissionId: await admitSubmission(tx, runtime.conversationId, { type: "write", requestId: `compaction:${runtime.taskId}`, entry }, runtime.now(), runtime.settings)
  } : { entryId: (await tx.appendEntry(runtime.conversationId, entry)).id };
  return { status: "terminal", outcome: { status: "completed", result } };
}
async function complete(runtime, context) {
  await runtime.commit(async (tx) => {
    removeCompactionStatus(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
    return { status: "terminal", outcome: { status: "completed", result: {} } };
  }, context);
}
async function failNoModel2(runtime, ref, context) {
  const message = ref === void 0 ? "No model is configured" : `Model ${ref.provider}/${ref.modelId} is not available`;
  await runtime.commit(async (tx) => {
    removeCompactionStatus(await tx.doc(LiveDoc, runtime.conversationId), runtime.taskId);
    return { status: "terminal", outcome: { status: "failed", error: { message, detail: { reason: "no_model" } } } };
  }, context);
}

// node_modules/@earendil-works/pi-durable/dist/harness/define.js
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

// node_modules/@earendil-works/pi-durable/dist/session/observation.js
var MAX_PENDING_WATCH_FRAMES = 100;
var RETIREMENT_OPERATIONS = [["r", null]];
var CommittedStateSource = class {
  #attachments = /* @__PURE__ */ new Set();
  #release;
  /** Released on disposal. */
  #value;
  #cursor = 0;
  #retired = false;
  #closed = false;
  constructor(value, release) {
    this.#value = value;
    this.#release = release;
  }
  attach() {
    if (this.#closed)
      throw new Error("State source is closed");
    const attachment = new SessionSourceAttachment({ value: this.#value, cursor: this.#cursor }, () => {
      this.#attachments.delete(attachment);
      if (this.#attachments.size === 0)
        this.#finishDisposal();
    });
    this.#attachments.add(attachment);
    return attachment;
  }
  advance(value, ops, context) {
    if (this.#closed || this.#retired)
      return;
    this.#value = value;
    this.#cursor += 1;
    if (value === null)
      this.#retired = true;
    const frame = {
      cursor: this.#cursor,
      value,
      ops,
      context
    };
    for (const attachment of [...this.#attachments])
      attachment.publish(frame);
  }
  closeSession() {
    if (this.#closed)
      return;
    for (const attachment of [...this.#attachments])
      attachment.dispose();
    this.#finishDisposal();
  }
  #finishDisposal() {
    if (this.#closed)
      return;
    this.#closed = true;
    this.#value = void 0;
    const release = this.#release;
    this.#release = void 0;
    release?.();
  }
};
var SessionSourceAttachment = class {
  snapshot;
  #release;
  #frames = [];
  #listener;
  #activated = false;
  #disposed = false;
  #scheduled = false;
  #delivering = false;
  constructor(snapshot, release) {
    this.snapshot = snapshot;
    this.#release = release;
  }
  activate(listener) {
    if (this.#activated)
      throw new Error("State attachment is already active");
    if (this.#disposed)
      throw new Error("State attachment is disposed");
    this.#activated = true;
    this.#listener = listener;
    this.#drain();
  }
  publish(frame) {
    if (this.#disposed)
      return;
    this.#frames.push(frame);
    if (!this.#activated || this.#delivering || this.#scheduled)
      return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      if (this.#disposed)
        return;
      try {
        this.#drain();
      } catch {
        this.dispose();
      }
    });
  }
  dispose() {
    if (this.#disposed)
      return;
    this.#disposed = true;
    this.#frames.length = 0;
    this.#listener = void 0;
    const release = this.#release;
    this.#release = void 0;
    release?.();
  }
  #drain() {
    const listener = this.#listener;
    if (listener === void 0 || this.#delivering || this.#disposed)
      return;
    this.#delivering = true;
    try {
      while (!this.#disposed) {
        const frame = this.#frames.shift();
        if (frame === void 0)
          break;
        listener(frame);
      }
    } finally {
      this.#delivering = false;
    }
  }
};
var CommittedWatch = class {
  #detach;
  #replace;
  #closedPromise;
  #pending = [];
  #resolveClosed;
  #value;
  #listener;
  #started = false;
  #scheduled = false;
  #running = false;
  #detached = false;
  #retired = false;
  #end;
  #resolved = false;
  #cancellationSignal;
  #cancellationListener;
  /** `replace` gives the value an overflow delivers; by default the newest value. */
  constructor(value, detach, replace) {
    this.#value = value;
    this.#detach = detach;
    this.#replace = replace;
    this.#closedPromise = new Promise((resolve5) => {
      this.#resolveClosed = resolve5;
    });
  }
  get value() {
    return this.#value;
  }
  get closed() {
    return this.#closedPromise;
  }
  start(listener) {
    if (this.#started)
      throw new Error("Watch is already started");
    if (this.#end !== void 0)
      throw new Error("Watch is stopped");
    this.#started = true;
    this.#listener = listener;
    if (this.#pending.length > 0)
      this.#schedule();
  }
  stop() {
    this.#terminate({ reason: "stopped" });
    return this.#closedPromise;
  }
  observeCancellation(signal) {
    if (this.#cancellationSignal !== void 0)
      throw new Error("Watch cancellation is already installed");
    if (this.#end !== void 0)
      return;
    this.#cancellationSignal = signal;
    this.#cancellationListener = () => this.cancel();
    signal.addEventListener("abort", this.#cancellationListener, { once: true });
    if (signal.aborted)
      this.cancel();
  }
  cancel() {
    this.#terminate({ reason: "cancelled" });
  }
  closeSession() {
    this.#terminate({ reason: "session_closed" });
  }
  advance(value, ops, context) {
    if (this.#end !== void 0 || this.#retired)
      return;
    if (value === null)
      this.#retired = true;
    if (this.#pending.length >= MAX_PENDING_WATCH_FRAMES) {
      this.#pending.length = 0;
      const replacement = this.#replace?.() ?? value;
      this.#pending.push({ value: replacement, ops: [["r", replacement]], context });
    } else {
      this.#pending.push({ value, ops, context });
    }
    if (this.#started)
      this.#schedule();
  }
  #schedule() {
    if (this.#scheduled || this.#running || this.#end !== void 0)
      return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      void this.#drain();
    });
  }
  async #drain() {
    if (this.#running || this.#end !== void 0 || !this.#started) {
      this.#finishIfReady();
      return;
    }
    this.#running = true;
    try {
      while (this.#end === void 0) {
        const frame = this.#pending.shift();
        if (frame === void 0)
          break;
        this.#value = frame.value;
        const deliveryContext = withoutAbortSignal(frame.context);
        try {
          await this.#listener(frame.value, frame.ops, deliveryContext);
        } catch (error) {
          if (this.#end === void 0) {
            this.#terminate({ reason: "listener_error", error: toError2(error) });
          }
          break;
        }
        if (frame.value === null) {
          this.#terminate({ reason: "retired" });
          break;
        }
      }
    } finally {
      this.#running = false;
      if (this.#end === void 0 && this.#pending.length > 0)
        this.#schedule();
      this.#finishIfReady();
    }
  }
  #terminate(end) {
    if (this.#end !== void 0)
      return;
    this.#end = end;
    this.#detachNow();
    this.#pending.length = 0;
    this.#finishIfReady();
  }
  #detachNow() {
    if (this.#detached)
      return;
    this.#detached = true;
    this.#detach();
  }
  #finishIfReady() {
    if (this.#resolved || this.#end === void 0)
      return;
    this.#resolved = true;
    if (this.#cancellationSignal !== void 0 && this.#cancellationListener !== void 0) {
      this.#cancellationSignal.removeEventListener("abort", this.#cancellationListener);
    }
    this.#resolveClosed(this.#end);
  }
};
function toError2(error) {
  return error instanceof Error ? error : new Error(String(error));
}

// node_modules/@earendil-works/pi-durable/dist/harness/view.js
var MOUNTED = [
  AgentDoc,
  LiveDoc,
  InboxDoc,
  ProviderDoc,
  UsageDoc
];
var MOUNTED_KINDS = new Set(MOUNTED.map((token) => token.definition.kind));
var VIEWS = /* @__PURE__ */ new WeakMap();
var ConversationViews = class {
  #session;
  #storage;
  #mounts = /* @__PURE__ */ new Map();
  #closed = false;
  constructor(session, storage) {
    this.#session = session;
    this.#storage = storage;
    VIEWS.set(session, this);
    session.subscribeCommits((publication, context) => {
      for (const [id, mount] of this.#mounts)
        advance(id, mount, publication, context);
    });
    session.subscribeClose(() => {
      this.#closed = true;
      for (const mount of this.#mounts.values())
        for (const observer of [...mount.observers])
          observer.closeSession();
      this.#mounts.clear();
    });
  }
  /** A disposable read-only Chord state of the view. */
  async state(id, context) {
    const { observer, detach } = await this.attach(id, (value, release) => new CommittedStateSource(value, release), context);
    try {
      return replicatedState(observer);
    } catch (error) {
      detach();
      throw error;
    }
  }
  /** A serialized exact-frame watch of the view; cancelling `context` stops it. */
  async watch(id, context) {
    const { observer } = await this.attach(id, (value, release) => new CommittedWatch(value, release), context);
    const signal = context.abortSignal;
    if (signal?.aborted) {
      observer.cancel();
      throw signal.reason;
    }
    if (signal !== void 0)
      observer.observeCancellation(signal);
    return observer;
  }
  /**
   * Register an observer created from the current revision, atomically on the Session line: it sees every later
   * publication and nothing earlier. `create` may read committed Storage, still on the line. `release` drops it, and
   * the mount with its last observer.
   */
  attach(id, create, context) {
    return this.#session.readOnLine(async () => {
      const mount = this.#mounts.get(id) ?? await this.#build(id, context);
      const detach = () => {
        mount.observers.delete(observer);
        if (mount.observers.size === 0 && this.#mounts.get(id) === mount)
          this.#mounts.delete(id);
      };
      const observer = await create(mount.value, detach, this.#storage);
      if (this.#closed)
        throw closedError();
      context.abortSignal?.throwIfAborted();
      this.#mounts.set(id, mount);
      mount.observers.add(observer);
      return { observer, detach };
    });
  }
  async #build(id, context) {
    const conversation = await this.#storage.conversation(id, context);
    if (conversation === void 0)
      throw new Error(`Conversation ${id} does not exist`);
    const bounds = await captureContextBounds(this.#storage, id, context);
    const entries = await activeEntries(this.#storage, id, bounds, context);
    const docs = {};
    const incarnations = /* @__PURE__ */ new Map();
    for (const token of MOUNTED) {
      const loaded = await this.#session.conversationDocumentOnLine(token, id, context);
      if (loaded === void 0)
        continue;
      docs[token.definition.kind] = loaded.value;
      incarnations.set(token.definition.kind, { id: loaded.record.id, version: loaded.version });
    }
    return { value: { conversation, entries, docs }, docs: incarnations, observers: /* @__PURE__ */ new Set() };
  }
};
function advance(id, mount, publication, context) {
  const docOps = [];
  const entryOps = [];
  let entries = mount.value.entries;
  for (const change of publication.changes) {
    if (change.type === "entry" && change.value.conversationId === id) {
      const entry = change.value;
      const value = entry;
      if (entry.head === void 0) {
        entryOps.push(["p", ["entries"], entries.length, 0, [value]]);
        entries = [...entries, entry];
        continue;
      }
      const target = entry.head;
      let kept = entries.findIndex((candidate) => candidate.head === void 0 && candidate.id >= target);
      if (kept < 0)
        kept = entries.length;
      entryOps.push(["p", ["entries"], 0, kept, [value]]);
      entries = [entry, ...entries.slice(kept)];
      continue;
    }
    if (change.type !== "document" || change.conversationId !== id)
      continue;
    const kind = change.record.kind;
    if (!MOUNTED_KINDS.has(kind) || change.record.key !== void 0)
      continue;
    const path = ["docs", kind];
    const mounted = mount.docs.get(kind);
    if (change.value === null) {
      if (mounted?.id !== change.record.id)
        continue;
      mount.docs.delete(kind);
      docOps.push(["d", path]);
    } else if (mounted?.id === change.record.id && mounted.version === change.version) {
      for (const op of change.ops)
        docOps.push(prefixed(op, path));
    } else {
      mount.docs.set(kind, { id: change.record.id, version: change.version });
      docOps.push(["s", path, change.value]);
    }
  }
  const before = mount.value;
  const ops = [...docOps, ...entryOps];
  const frameContext = withoutAbortSignal(context);
  if (ops.length > 0) {
    const value = docOps.length === 0 ? mount.value : applyImmutable(mount.value, docOps);
    mount.value = entries === value.entries ? value : { ...value, entries };
    for (const observer of [...mount.observers])
      observer.advance?.(mount.value, ops, frameContext);
  }
  for (const observer of [...mount.observers]) {
    observer.publication?.(before, mount.value, ops, publication, frameContext);
  }
}
function prefixed(op, prefix) {
  const at = (path) => [...prefix, ...path];
  switch (op[0]) {
    case "r":
      return ["s", prefix, op[1]];
    case "p":
      return ["p", at(op[1]), op[2], op[3], op[4]];
    case "m":
      return ["m", at(op[1]), op[2]];
    case "s":
      return ["s", at(op[1]), op[2]];
    case "d":
      return ["d", at(op[1])];
    case "a":
      return ["a", at(op[1]), op[2]];
    case "t":
      return ["t", at(op[1]), op[2]];
  }
}

// node_modules/@earendil-works/pi-durable/dist/types.js
var ROOT_CONVERSATION_ID = 1;

// node_modules/@earendil-works/pi-durable/dist/session/forks.js
var SCAN_PAGE_SIZE2 = 256;
async function prepareForkDocumentCopies(storage, parentConversationId, at, childConversationId, context) {
  const entry = await storage.entry(parentConversationId, at, context);
  if (entry === void 0)
    throw new Error(`Entry ${at} is not visible from conversation ${parentConversationId}`);
  const copies = [];
  const copiedAddresses = /* @__PURE__ */ new Set();
  await collectCopies(storage, { kind: "conversation", conversationId: entry.entry.conversationId }, entry.commitSeq, "asOf", childConversationId, copies, copiedAddresses, context);
  await collectCopies(storage, { kind: "conversation", conversationId: parentConversationId }, "current", "current", childConversationId, copies, copiedAddresses, context);
  return copies;
}
async function collectCopies(storage, scope, at, policy, childConversationId, copies, copiedAddresses, context) {
  let cursor;
  do {
    const page2 = await storage.scanDocuments({ scope, at }, SCAN_PAGE_SIZE2, cursor, context);
    for (const source of page2.items) {
      if (source.scope.kind !== "conversation" || source.fork !== policy)
        continue;
      const id = await storage.mintId();
      const identity = {
        id,
        kind: source.kind,
        ...source.key === void 0 ? {} : { key: source.key },
        scope: { kind: "conversation", conversationId: childConversationId }
      };
      const record = source.history === "latest" ? { ...identity, history: "latest", fork: source.fork } : { ...identity, history: "rewindable", fork: source.fork };
      const copyAddress = addressId(record);
      if (copiedAddresses.has(copyAddress)) {
        const member = record.key === void 0 ? record.kind : `${record.kind}/${record.key}`;
        throw new Error(`Fork selects multiple source documents for ${member}`);
      }
      copiedAddresses.add(copyAddress);
      copies.push({ record, source: { id: source.id, at } });
    }
    cursor = page2.next;
  } while (cursor !== void 0);
}

// node_modules/@earendil-works/pi-durable/dist/session/transaction.js
function applySubmissionChange(current, change) {
  if (current.status === "done" || current.status === "unanswered")
    return current;
  if (change.status === "placed") {
    if (current.status !== "queued")
      throw new Error(`Submission ${current.id} is not queued`);
    const status = current.type === "input" ? "placed" : "done";
    return { ...current, status, entry: change.entry };
  }
  if (change.status === "done" && current.status !== "placed") {
    throw new Error(`Submission ${current.id} is not a placed input`);
  }
  return { ...current, ...change };
}
var INTERNAL_SCAN_PAGE_SIZE = 256;
var EMPTY_OPERATIONS = [];
var TABLE_JSON_COPY_OPTIONS = { omitUndefinedProperties: true };
var Transaction = class {
  #host;
  #context;
  #scope;
  #pendingOperations = /* @__PURE__ */ new Set();
  #sealed = false;
  #hasTableWrite = false;
  /** Atomic batch; conversation and entry writes stage eagerly, while task and document writes assemble later. */
  #writes = [];
  #createdConversationIds = /* @__PURE__ */ new Set();
  #forkSourceConversationIds = /* @__PURE__ */ new Set();
  #forkSourceDocumentIds = /* @__PURE__ */ new Set();
  /** One entry per task touched by a public read, candidate write, or document-owner lookup. */
  #tasksById = /* @__PURE__ */ new Map();
  /** Submissions created by this transaction, by ID. */
  #submissions = /* @__PURE__ */ new Map();
  /** Submission settlements and placements in staging order; resolved against the latest candidate record during assembly. */
  #submissionChanges = [];
  /** Write and publication plans of every staged incarnation, built during assembly. */
  #plans = [];
  /** Every document acquisition or retirement marker in staging order. */
  #documents = [];
  /** Latest transaction-local incarnation or retirement marker at each logical address. */
  #latestDocumentByAddress = /* @__PURE__ */ new Map();
  constructor(host, context, scope = {}) {
    this.#host = host;
    this.#context = context;
    this.#scope = scope;
  }
  // ─── Table reads ────────────────────────────────────────────────────────
  conversation(id) {
    return this.#read("conversation", () => this.#host.storage.conversation(id, this.#context));
  }
  entry(first, second) {
    const kind = typeof first === "number" ? void 0 : first.kind;
    const id = typeof first === "number" ? first : second;
    return this.#read("entry", async () => {
      const entry = (await this.#host.storage.entry(id, this.#context))?.entry;
      return kind === void 0 || entry?.kind === kind ? entry : void 0;
    });
  }
  task(id) {
    return this.#read("task", () => this.#committedTask(id));
  }
  scanConversations(query, limit, cursor) {
    return this.#read("scanConversations", () => this.#host.storage.scanConversations(query, limit, cursor, this.#context));
  }
  scanEntries(query, limit, cursor) {
    return this.#read("scanEntries", () => this.#host.storage.scanEntries(query, limit, cursor, this.#context));
  }
  latestHeadMarker(conversationId) {
    return this.#read("latestHeadMarker", () => this.#host.storage.findLatestHeadMarker(conversationId, void 0, this.#context));
  }
  scanTasks(query, limit, cursor) {
    return this.#read("scanTasks", () => this.#host.storage.scanTasks(query, limit, cursor, this.#context));
  }
  /** Internal: committed submission record. */
  submission(id) {
    return this.#read("submission", () => this.#host.storage.submission(id, this.#context));
  }
  /** Committed submission with a conversation-scoped request ID. */
  submissionByRequest(conversationId, requestId) {
    return this.#read("submissionByRequest", () => this.#host.storage.submissionByRequest(conversationId, requestId, this.#context));
  }
  // ─── Table writes ───────────────────────────────────────────────────────
  createConversation(options) {
    return this.#write(() => this.#stageConversation(void 0, options.ownership));
  }
  /** Internal final-form bootstrap path for the reserved root identity. */
  createRootConversation() {
    return this.#write(() => this.#stageConversation(void 0, { kind: "ownerless" }, ROOT_CONVERSATION_ID));
  }
  forkConversation(parentConversationId, at, options) {
    return this.#write(() => this.#stageConversation({ conversationId: parentConversationId, at }, options.ownership));
  }
  async #stageConversation(parent, ownership, reservedId) {
    const ownerTaskId = ownership.kind === "task" ? ownership.taskId : void 0;
    const id = reservedId ?? await this.#host.storage.mintId();
    this.#assertOpen();
    let owner;
    if (ownerTaskId !== void 0) {
      const task = await this.#currentTask(ownerTaskId);
      this.#assertOpen();
      if (task === void 0)
        throw new Error(`Conversation owner task ${ownerTaskId} does not exist`);
      owner = { conversationId: task.conversationId, taskId: ownerTaskId };
    }
    const record = {
      id,
      ...parent === void 0 ? {} : { parent },
      ...owner === void 0 ? {} : { owner }
    };
    const copies = parent === void 0 ? [] : await prepareForkDocumentCopies(this.#host.storage, parent.conversationId, parent.at, id, this.#context);
    this.#assertOpen();
    for (const copy2 of copies) {
      this.#forkSourceDocumentIds.add(copy2.source.id);
      const entry = {
        addressId: addressId(copy2.record),
        address: copy2.record,
        target: { kind: "fork-copy", ...copy2 },
        retireOnCommit: false
      };
      this.#documents.push(entry);
      this.#latestDocumentByAddress.set(entry.addressId, entry);
    }
    if (parent !== void 0)
      this.#forkSourceConversationIds.add(parent.conversationId);
    this.#createdConversationIds.add(id);
    this.#writes.push({ type: "conversation", value: record });
    await this.#host.conversationCreated(this, record);
    this.#assertOpen();
    return record;
  }
  appendEntry(first, second, third) {
    if (typeof first === "number")
      return this.#appendEntry(first, second);
    return this.#appendEntry(second, { ...third, kind: first.kind });
  }
  #appendEntry(conversationId, value) {
    return this.#write(async () => {
      await this.#requireConversation(conversationId);
      this.#assertOpen();
      const id = await this.#host.storage.mintId();
      this.#assertOpen();
      const { head, ...rest } = value;
      const record = copyJson({
        ...rest,
        id,
        conversationId,
        head: head === "self" ? id : head,
        byTaskId: this.#scope.taskId
      }, TABLE_JSON_COPY_OPTIONS);
      this.#writes.push({ type: "entry", value: record });
      return record;
    });
  }
  createTask(task, input, options) {
    return this.#write(async () => {
      const ownership = options.ownership;
      let owner;
      if (ownership.kind === "task") {
        owner = await this.#currentTask(ownership.taskId);
        this.#assertOpen();
        if (owner === void 0)
          throw new Error(`Task owner ${ownership.taskId} does not exist`);
        if (options.background === true)
          throw new TypeError("A child task cannot be background");
        if (options.conversationId !== void 0 && options.conversationId !== owner.conversationId) {
          throw new Error(`A child task lives in its owner's conversation ${owner.conversationId}`);
        }
      }
      const conversationId = owner?.conversationId ?? options.conversationId ?? this.#scope.conversationId;
      if (conversationId === void 0)
        throw new TypeError("Tx.createTask() requires options.conversationId");
      await this.#requireConversation(conversationId);
      this.#assertOpen();
      const definition = task.definition;
      const checkpoint = definition.initial(input);
      const id = await this.#host.storage.mintId();
      this.#assertOpen();
      const record = copyJson({
        id,
        conversationId,
        kind: definition.name,
        version: definition.version,
        input,
        ...owner === void 0 ? {} : { owner: owner.id },
        background: options.background ?? false,
        abortRequested: false,
        state: { status: "pending", checkpoint }
      }, TABLE_JSON_COPY_OPTIONS);
      this.#tasksById.set(id, { write: { kind: "create", record } });
      return id;
    });
  }
  /** Create a raw submission record with a fresh ID; no admission rules apply. */
  createSubmission(create) {
    return this.#write(async () => {
      await this.#requireConversation(create.conversationId);
      this.#assertOpen();
      const id = await this.#host.storage.mintId();
      this.#assertOpen();
      const record = copyJson({ ...create, id }, TABLE_JSON_COPY_OPTIONS);
      this.#submissions.set(id, record);
      return record;
    });
  }
  /**
   * Settle a submission. Resolved during assembly against the transaction's latest candidate record, falling back to
   * committed state, so it is not a caller table read and works after the first table write.
   */
  settleSubmission(id, settlement) {
    this.#assertOpen();
    this.#hasTableWrite = true;
    this.#submissionChanges.push({ id, change: copyJson(settlement) });
  }
  /** Place a queued submission at `entry`; resolved during assembly like `settleSubmission()`. */
  placeSubmission(id, entry) {
    this.#assertOpen();
    this.#hasTableWrite = true;
    this.#submissionChanges.push({ id, change: { status: "placed", entry } });
  }
  /** Internal: replace one task record completely. Tasks change their own state through their runtime. */
  setTask(value) {
    this.#assertOpen();
    this.#hasTableWrite = true;
    const task = this.#taskEntry(value.id);
    const candidate = task.write?.record;
    if (candidate?.state.status === "terminal") {
      throw new Error(`Task ${value.id} already has a terminal candidate`);
    }
    if (candidate !== void 0 && candidate.conversationId !== value.conversationId) {
      throw new Error(`Task ${value.id} cannot change conversations`);
    }
    task.write = {
      kind: task.write?.kind === "create" ? "create" : "replace",
      record: copyJson(value, TABLE_JSON_COPY_OPTIONS)
    };
  }
  /** Internal: candidate records of the tasks this transaction created or replaced so far. */
  stagedTasks() {
    const records = [];
    for (const task of this.#tasksById.values())
      if (task.write !== void 0)
        records.push(task.write.record);
    return records;
  }
  /** Internal: conversations this transaction created or forked so far. */
  stagedConversations() {
    const records = [];
    for (const write of this.#writes)
      if (write.type === "conversation")
        records.push(write.value);
    return records;
  }
  doc(token, ...args) {
    try {
      this.#assertOpen();
      const definition = token.definition;
      const resolved = resolveAddress(definition, args);
      this.#assertTaskDocumentsOpen(resolved);
      const latest = this.#latestDocumentByAddress.get(resolved.id);
      if (latest !== void 0 && !latest.retireOnCommit) {
        if (latest.draftPromise !== void 0)
          return latest.draftPromise;
        if (latest.target?.kind === "fork-copy") {
          latest.draftPromise = this.#track(this.#acquireForkCopy(latest, definition, latest.target));
          return latest.draftPromise;
        }
      }
      const seed = definition.family === true ? copyJson(args[resolved.nextArgument]) : void 0;
      const docEntry = {
        addressId: resolved.id,
        address: resolved.address,
        definition,
        retireOnCommit: false
      };
      this.#documents.push(docEntry);
      this.#latestDocumentByAddress.set(docEntry.addressId, docEntry);
      docEntry.draftPromise = this.#track(this.#acquire(docEntry, seed, latest?.retireOnCommit === true));
      return docEntry.draftPromise;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  retireDoc(token, ...args) {
    try {
      this.#assertOpen();
      const definition = token.definition;
      const resolved = resolveAddress(definition, args);
      const latest = this.#latestDocumentByAddress.get(resolved.id);
      if (latest?.retireOnCommit)
        return Promise.resolve();
      if (latest?.target?.kind === "fork-copy") {
        checkRecordScope(definition, latest.target.record);
        latest.retireOnCommit = true;
        return Promise.resolve();
      }
      if (latest?.draftPromise !== void 0) {
        latest.retireOnCommit = true;
        return this.#track(latest.draftPromise.then(() => void 0));
      }
      const entry = {
        addressId: resolved.id,
        address: resolved.address,
        definition,
        retireOnCommit: true
      };
      this.#documents.push(entry);
      this.#latestDocumentByAddress.set(entry.addressId, entry);
      return this.#track(this.#findRetirement(entry));
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async #acquire(entry, seed, skipLoad) {
    const definition = entry.definition;
    const loaded = skipLoad ? void 0 : await this.#host.load(definition, entry.addressId, entry.address, this.#context);
    this.#assertOpen();
    if (loaded !== void 0) {
      checkRecordScope(definition, loaded.record);
      checkRecordVersion(definition, loaded.record, loaded.storedVersion);
      entry.target = { kind: "loaded", document: loaded };
      entry.change = loaded.tracker.beginChange();
      return entry.change.state;
    }
    const scope = entry.address.scope;
    if (scope.kind === "conversation")
      await this.#requireConversation(scope.conversationId);
    if (scope.kind === "task") {
      const task = await this.#currentTask(scope.taskId);
      if (task === void 0)
        throw new Error(`Task ${scope.taskId} does not exist`);
      if (task.state.status === "terminal")
        throw new Error(`Task ${scope.taskId} is terminal`);
    }
    this.#assertOpen();
    const value = copyJson(definition.family === true ? definition.initial(seed) : definition.initial());
    const id = await this.#host.storage.mintId();
    this.#assertOpen();
    const tracker = track(value);
    entry.target = {
      kind: "created",
      record: documentCreate(definition, entry.address, id),
      version: definition.version,
      tracker
    };
    entry.change = tracker.beginChange();
    return entry.change.state;
  }
  async #acquireForkCopy(entry, definition, target) {
    const stored = await this.#host.storage.document(target.source.id, target.source.at, this.#context);
    this.#assertOpen();
    if (stored === void 0) {
      throw new Error(`Fork source document ${target.source.id} cannot be read`);
    }
    if (stored.record.scope.kind !== "conversation" || stored.record.kind !== target.record.kind || stored.record.key !== target.record.key || stored.record.history !== target.record.history || stored.record.fork !== target.record.fork) {
      throw new Error(`Fork source document ${target.source.id} does not match the copied record`);
    }
    const value = materializeDocumentValue(definition, target.record, stored.version, stored.value);
    const tracker = track(value);
    entry.definition = definition;
    entry.target = { kind: "created", record: target.record, version: definition.version, tracker };
    entry.change = tracker.beginChange();
    return entry.change.state;
  }
  async #findRetirement(entry) {
    const record = this.#host.cached(entry.addressId)?.record ?? await this.#host.storage.findDocument(entry.address, "current", this.#context);
    this.#assertOpen();
    if (record === void 0)
      return;
    checkRecordScope(entry.definition, record);
    entry.target = { kind: "retire-only", record };
  }
  // ─── Settlement ─────────────────────────────────────────────────────────
  /** Seal after callback failure: abort every change and observe every pending operation. */
  async settleFailure() {
    this.#sealed = true;
    this.#abortChanges();
    await Promise.allSettled(this.#pendingOperations);
  }
  /**
   * Seal after callback success, prepare every open change, and assemble the atomic batch.
   * Any failure aborts every change before Storage admission.
   */
  async settleSuccess() {
    this.#sealed = true;
    if (this.#pendingOperations.size > 0) {
      this.#abortChanges();
      await Promise.allSettled(this.#pendingOperations);
      throw new Error("Session commit callback settled before its pending Tx operations");
    }
    try {
      for (const document of this.#documents) {
        if (document.change !== void 0)
          document.prepared = document.change.prepare();
      }
      return await this.#assemble();
    } catch (error) {
      this.#abortChanges();
      throw error;
    }
  }
  /** Abort every prepared change after Storage failure or when no write is required. */
  discard() {
    this.#abortChanges();
  }
  /** Adopt every prepared change by pointer swap after Storage success and describe the publication. */
  adopt(seq) {
    const publications = [];
    for (const plan of this.#plans) {
      const committed = "createdAt" in plan.record;
      let record = committed ? plan.record : { ...plan.record, createdAt: seq };
      if (plan.retire)
        record = { ...record, retiredAt: seq };
      const change = plan.change;
      if (change !== void 0) {
        const { tracker, prepared, loaded, version } = change;
        if (loaded === void 0 ? !plan.retire : prepared.ops.length > 0)
          tracker.adopt(prepared);
        else
          prepared.abort();
        if (loaded !== void 0) {
          if (loaded.storedVersion < version)
            loaded.storedVersion = version;
          if (plan.content?.type === "document.change") {
            if (plan.content.content.kind === "base")
              loaded.deltasSinceBase = 0;
            else
              loaded.deltasSinceBase++;
          }
        } else if (!plan.retire) {
          this.#host.install({
            addressId: plan.addressId,
            record,
            storedVersion: version,
            valueVersion: version,
            deltasSinceBase: 0,
            tracker
          });
        }
      }
      const conversationId = plan.conversationId;
      if (plan.retire) {
        if (committed)
          this.#host.evict(plan.addressId, record.id);
        const retired = { version: void 0, value: null, ops: EMPTY_OPERATIONS };
        publications.push({ type: "document", record, conversationId, ...retired });
      } else if (plan.content?.type === "document.copy") {
        publications.push({
          type: "document.copy",
          record,
          conversationId,
          source: plan.content.source
        });
      } else if (change !== void 0 && publishes(plan)) {
        const ops = change.loaded === void 0 ? EMPTY_OPERATIONS : change.prepared.ops;
        publications.push({
          type: "document",
          record,
          conversationId,
          version: change.version,
          value: change.prepared.value,
          ops
        });
      }
    }
    return publications;
  }
  async #assemble() {
    const storage = this.#host.storage;
    const plans = this.#plans;
    for (const document of this.#documents) {
      const plan = planDocument(document);
      if (plan !== void 0)
        plans.push(plan);
    }
    this.#rejectForkSourceWrites(plans);
    await this.#validateOwners();
    for (const [id, task] of this.#tasksById) {
      if (task.write?.kind !== "replace")
        continue;
      const committed = await this.#committedTask(id);
      if (committed === void 0)
        throw new Error(`Task ${id} does not exist`);
      if (committed.state.status === "terminal")
        throw new Error(`Task ${id} is already terminal`);
      if (committed.conversationId !== task.write.record.conversationId) {
        throw new Error(`Task ${id} cannot change conversations`);
      }
    }
    const terminalTaskIds = /* @__PURE__ */ new Set();
    for (const task of this.#tasksById.values()) {
      if (task.write?.record.state.status === "terminal")
        terminalTaskIds.add(task.write.record.id);
    }
    if (terminalTaskIds.size > 0) {
      const retiring = /* @__PURE__ */ new Set();
      for (const plan of plans) {
        const scope = plan.record.scope;
        if (scope.kind !== "task" || !terminalTaskIds.has(scope.taskId))
          continue;
        plan.retire = true;
        retiring.add(plan.record.id);
      }
      for (const taskId of terminalTaskIds) {
        if (this.#tasksById.get(taskId)?.write?.kind === "create")
          continue;
        let cursor;
        do {
          const page2 = await storage.scanDocuments({ scope: { kind: "task", taskId }, at: "current" }, INTERNAL_SCAN_PAGE_SIZE, cursor, this.#context);
          for (const record of page2.items) {
            if (retiring.has(record.id))
              continue;
            plans.push({ addressId: addressId(record), record, retire: true });
            retiring.add(record.id);
          }
          cursor = page2.next;
        } while (cursor !== void 0);
      }
    }
    for (const plan of plans) {
      if (!publishes(plan))
        continue;
      const scope = plan.record.scope;
      if (scope.kind === "conversation")
        plan.conversationId = scope.conversationId;
      if (scope.kind !== "task")
        continue;
      const task = this.#taskEntry(scope.taskId);
      if (task.publicationConversationId === void 0) {
        const current = await this.#currentTask(scope.taskId);
        if (current !== void 0)
          task.publicationConversationId = current.conversationId;
      }
      plan.conversationId = task.publicationConversationId;
    }
    for (const { id, change } of this.#submissionChanges) {
      const current = this.#submissions.get(id) ?? await storage.submission(id, this.#context);
      if (current === void 0)
        throw new Error(`Submission ${id} does not exist`);
      const next = applySubmissionChange(current, change);
      if (next !== current)
        this.#submissions.set(id, next);
    }
    const writes = this.#writes;
    for (const value of this.#submissions.values())
      writes.push({ type: "submission", value });
    for (const task of this.#tasksById.values()) {
      if (task.write !== void 0)
        writes.push({ type: "task", value: task.write.record });
    }
    for (const plan of plans) {
      const change = plan.change;
      if (plan.content?.type === "document.change" && plan.content.content.kind === "delta" && change?.loaded) {
        const { prepared, version } = change;
        const info = { deltasSinceBase: change.loaded.deltasSinceBase };
        if (change.definition?.checkpointWhen?.(prepared.value, prepared.ops, info)) {
          plan.content = { ...plan.content, content: { version, kind: "base", value: prepared.value } };
        }
      }
      if (plan.content !== void 0)
        writes.push(plan.content);
      if (plan.retire)
        writes.push({ type: "document.retire", id: plan.record.id });
    }
    return writes;
  }
  // ─── Helpers ────────────────────────────────────────────────────────────
  /**
   * New owned work needs a live owner, judged on the owner's final candidate: not `completing`, terminal, or
   * abort-marked. A task therefore cannot create owned work in the commit that finishes it (spec §5.5).
   */
  async #validateOwners() {
    const owners = [];
    for (const write of this.#writes) {
      if (write.type !== "conversation" || write.value.owner === void 0)
        continue;
      owners.push({ what: "Conversation owner task", taskId: write.value.owner.taskId });
    }
    for (const task of this.#tasksById.values()) {
      const record = task.write?.kind === "create" ? task.write.record : void 0;
      if (record?.owner !== void 0)
        owners.push({ what: "Task owner", taskId: record.owner });
    }
    for (const { what, taskId } of owners) {
      const task = await this.#currentTask(taskId);
      if (task === void 0)
        throw new Error(`${what} ${taskId} does not exist`);
      if (task.state.status === "terminal" || task.state.status === "completing") {
        throw new Error(`${what} ${taskId} is ${task.state.status}`);
      }
      if (task.abortRequested)
        throw new Error(`${what} ${taskId} is abort-marked`);
    }
  }
  #rejectForkSourceWrites(plans) {
    for (const plan of plans) {
      if (plan.content === void 0 && !plan.retire)
        continue;
      const record = plan.record;
      if (this.#forkSourceDocumentIds.has(record.id)) {
        throw new Error(`Cannot change fork source document ${record.id} in the fork transaction`);
      }
      const scope = plan.record.scope;
      if (scope.kind === "conversation" && this.#forkSourceConversationIds.has(scope.conversationId) && record.scope.kind === "conversation" && record.fork === "current") {
        throw new Error(`Cannot fork conversation ${scope.conversationId} while changing its current-policy documents`);
      }
    }
  }
  #abortChanges() {
    for (const document of this.#documents)
      document.change?.abort();
  }
  #assertOpen() {
    if (this.#sealed)
      throw new Error("Transaction has settled");
  }
  #assertTaskDocumentsOpen(resolved) {
    const scope = resolved.address.scope;
    if (scope.kind === "task" && this.#tasksById.get(scope.taskId)?.write?.record.state.status === "terminal") {
      throw new Error(`Task ${scope.taskId} is terminal`);
    }
  }
  /** Register an operation so callback settlement can reject and drain it. */
  #track(operation) {
    this.#pendingOperations.add(operation);
    const settle2 = () => {
      this.#pendingOperations.delete(operation);
    };
    operation.then(settle2, settle2);
    return operation;
  }
  #read(method, read2) {
    try {
      this.#assertOpen();
      if (this.#hasTableWrite)
        throw new ReadAfterWrite(method);
      return this.#track(read2());
    } catch (error) {
      return Promise.reject(error);
    }
  }
  #write(write) {
    try {
      this.#assertOpen();
      this.#hasTableWrite = true;
      return this.#track(write());
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async #requireConversation(id) {
    if (this.#createdConversationIds.has(id))
      return;
    if (await this.#host.storage.conversation(id, this.#context) === void 0) {
      throw new Error(`Conversation ${id} does not exist`);
    }
  }
  #taskEntry(id) {
    let task = this.#tasksById.get(id);
    if (task === void 0) {
      task = {};
      this.#tasksById.set(id, task);
    }
    return task;
  }
  /** Latest candidate task record, falling back to committed state; not a caller table read. */
  async #currentTask(id) {
    return this.#tasksById.get(id)?.write?.record ?? await this.#committedTask(id);
  }
  #committedTask(id) {
    const task = this.#taskEntry(id);
    task.committedRead ??= this.#host.storage.task(id, this.#context);
    return task.committedRead;
  }
};
function planDocument(document) {
  const target = document.target;
  if (target === void 0)
    return void 0;
  const plan = { addressId: document.addressId, retire: document.retireOnCommit };
  switch (target.kind) {
    case "created": {
      const prepared = document.prepared;
      const { record, version, tracker } = target;
      const content = { version, kind: "base", value: prepared.value };
      return {
        ...plan,
        record,
        content: { type: "document.create", record, content },
        change: { tracker, prepared, version }
      };
    }
    case "fork-copy":
      return {
        ...plan,
        record: target.record,
        content: { type: "document.copy", record: target.record, source: target.source }
      };
    case "retire-only":
      return { ...plan, record: target.record };
    case "loaded": {
      const loaded = target.document;
      const definition = document.definition;
      const prepared = document.prepared;
      const version = definition.version;
      const id = loaded.record.id;
      const content = loaded.storedVersion < version ? { type: "document.change", id, content: { version, kind: "base", value: prepared.value } } : prepared.ops.length > 0 ? { type: "document.change", id, content: { version, kind: "delta", ops: prepared.ops } } : void 0;
      const change = {
        tracker: loaded.tracker,
        prepared,
        version,
        loaded,
        definition
      };
      return { ...plan, record: loaded.record, change, ...content === void 0 ? {} : { content } };
    }
  }
}
function publishes(plan) {
  return plan.retire || plan.change?.loaded === void 0 || plan.content !== void 0;
}

// node_modules/@earendil-works/pi-durable/dist/session/session.js
var SessionImpl = class {
  #storage;
  #documents = /* @__PURE__ */ new Map();
  #commitListeners = /* @__PURE__ */ new Set();
  #closeListeners = /* @__PURE__ */ new Set();
  #host;
  #tail = Promise.resolve();
  #closing;
  #poison;
  constructor(storage) {
    this.#storage = storage;
    this.#host = {
      storage,
      cached: (id) => this.#documents.get(id),
      load: (definition, addressId2, address, context) => this.#loadDocument(definition, addressId2, address, context),
      install: (document) => {
        this.#documents.set(document.addressId, document);
      },
      evict: (id, recordId) => {
        if (this.#documents.get(id)?.record.id === recordId)
          this.#documents.delete(id);
      },
      conversationCreated: (tx, record) => this.conversationCreated(tx, record)
    };
  }
  commit(change, context) {
    return this.commitWith(change, context);
  }
  /**
   * Internal commit exposing the concrete transaction and its internal operations, such as the reserved-ID root
   * bootstrap and task replacement. `scope` sets the default `tx.createTask()` conversation and the task attributed to
   * appended entries.
   */
  commitWith(change, context, scope) {
    try {
      this.#assertUsable();
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#enqueue(() => this.#runCommit(change, context, scope));
  }
  /** Internal: run a read-only job on the mutation line so multi-read derivations observe one committed state. */
  readOnLine(job) {
    try {
      this.#assertUsable();
    } catch (error) {
      return Promise.reject(error);
    }
    return this.#enqueue(async () => {
      this.#assertHealthy();
      return job();
    });
  }
  /**
   * Internal: a conversation document's current incarnation and value, for a job already running on the line (see
   * `readOnLine()`). Absent documents are `undefined`.
   */
  async conversationDocumentOnLine(token, conversationId, context) {
    const definition = token.definition;
    const resolved = resolveAddress(definition, [conversationId, context]);
    const loaded = await this.#loadDocument(definition, resolved.id, resolved.address, context);
    if (loaded === void 0)
      return void 0;
    checkRecordScope(definition, loaded.record);
    checkRecordVersion(definition, loaded.record, loaded.storedVersion);
    return { record: loaded.record, version: loaded.valueVersion, value: loaded.tracker.value };
  }
  async snapshot(token, ...args) {
    this.#assertUsable();
    const definition = token.definition;
    const resolved = resolveAddress(definition, args);
    const context = args[resolved.nextArgument];
    const cached = this.#documents.get(resolved.id);
    const loaded = cached?.valueVersion === definition.version ? cached : await this.#enqueue(async () => {
      this.#assertHealthy();
      return this.#loadDocument(definition, resolved.id, resolved.address, context);
    });
    if (loaded === void 0)
      return void 0;
    checkRecordScope(definition, loaded.record);
    checkRecordVersion(definition, loaded.record, loaded.storedVersion);
    return loaded.tracker.value;
  }
  documentState(token, ...args) {
    try {
      this.#assertUsable();
      const definition = token.definition;
      const resolved = resolveAddress(definition, args);
      const context = args[resolved.nextArgument];
      return this.#enqueue(async () => {
        this.#assertHealthy();
        const loaded = await this.#loadDocument(definition, resolved.id, resolved.address, context);
        if (loaded === void 0)
          return void 0;
        const { observer: source, detach } = this.#attachDocument(definition, loaded, (value, release) => new CommittedStateSource(value, release));
        try {
          return replicatedState(source);
        } catch (error) {
          detach();
          throw error;
        }
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }
  async watchDoc(token, ...args) {
    this.#assertUsable();
    const definition = token.definition;
    const resolved = resolveAddress(definition, args);
    const context = args[resolved.nextArgument];
    const signal = context.abortSignal;
    let cancelled = signal?.aborted ?? false;
    const markCancelled = () => {
      cancelled = true;
    };
    signal?.addEventListener("abort", markCancelled, { once: true });
    try {
      const watch = await this.#enqueue(async () => {
        this.#assertHealthy();
        if (cancelled)
          throw cancellationError(signal);
        const loaded = await this.#loadDocument(definition, resolved.id, resolved.address, context);
        if (cancelled)
          throw cancellationError(signal);
        if (loaded === void 0)
          return void 0;
        return this.#attachDocument(definition, loaded, (value, release) => new CommittedWatch(value, release)).observer;
      });
      if (watch === void 0)
        return void 0;
      if (cancelled) {
        watch.cancel();
        throw cancellationError(signal);
      }
      if (signal !== void 0)
        watch.observeCancellation(signal);
      return watch;
    } finally {
      signal?.removeEventListener("abort", markCancelled);
    }
  }
  async snapshotAsOf(token, ...args) {
    this.#assertUsable();
    const definition = token.definition;
    const resolved = resolveAddress(definition, args);
    if (resolved.address.scope.kind !== "conversation") {
      throw new TypeError("Session.snapshotAsOf() requires a conversation document");
    }
    const conversationId = resolved.address.scope.conversationId;
    const atValue = args[resolved.nextArgument];
    if (typeof atValue !== "number" || !Number.isSafeInteger(atValue)) {
      throw new TypeError("Session.snapshotAsOf() requires an entry ID");
    }
    const at = idFromNumber(atValue);
    const context = args[resolved.nextArgument + 1];
    return this.#enqueue(async () => {
      this.#assertHealthy();
      const storedEntry = await this.#storage.entry(conversationId, at, context);
      if (storedEntry === void 0) {
        throw new Error(`Entry ${at} is not visible from conversation ${conversationId}`);
      }
      const address = {
        ...resolved.address,
        scope: { kind: "conversation", conversationId: storedEntry.entry.conversationId }
      };
      const record = await this.#storage.findDocument(address, storedEntry.commitSeq, context);
      if (record === void 0)
        return void 0;
      const stored = await this.#storage.document(record.id, storedEntry.commitSeq, context);
      if (stored === void 0) {
        throw new Error(`Historical document ${record.id} (${record.kind}) cannot be read`);
      }
      return materializeDocument(definition, stored);
    });
  }
  close(context) {
    if (this.#closing === void 0) {
      const cleanup = withoutAbortSignal(context);
      this.#closing = Promise.resolve().then(() => this.beforeClose()).then(() => this.#enqueue(async () => {
        this.#commitListeners.clear();
        this.#documents.clear();
        await this.#storage.close(cleanup);
      }));
      const listeners = [...this.#closeListeners];
      this.#closeListeners.clear();
      for (const listener of listeners)
        listener();
    }
    return awaitWithContext(this.#closing, context);
  }
  /**
   * Runs inside every transaction that creates or forks a conversation, after the conversation record is staged. A
   * plain Session stages nothing; a Harness stages its built-in documents.
   */
  conversationCreated(_tx, _record) {
    return Promise.resolve();
  }
  /** Runs after close seals admission and before the line closes Storage; must not reject. */
  beforeClose() {
    return Promise.resolve();
  }
  /** Register a synchronous post-adoption listener. It must not throw, block, or call Session operations. */
  subscribeCommits(listener) {
    this.#assertUsable();
    this.#commitListeners.add(listener);
    return () => this.#commitListeners.delete(listener);
  }
  /** Register a listener called synchronously when close begins. It must not throw, block, or call Session operations. */
  subscribeClose(listener) {
    this.#assertUsable();
    this.#closeListeners.add(listener);
    return () => this.#closeListeners.delete(listener);
  }
  /** Drop every loaded tracker on the mutation line; later access cold-loads from Storage. */
  unloadDocuments() {
    return this.#enqueue(async () => {
      this.#documents.clear();
    });
  }
  async #runCommit(change, context, scope) {
    this.#assertHealthy();
    context.abortSignal?.throwIfAborted();
    const tx = new Transaction(this.#host, context, scope);
    let result;
    try {
      result = await change(tx);
    } catch (error) {
      await tx.settleFailure();
      throw error;
    }
    const writes = await tx.settleSuccess();
    if (writes.length === 0) {
      tx.discard();
      return result;
    }
    let seq;
    try {
      seq = await this.#storage.commit(writes, withoutAbortSignal(context));
    } catch (error) {
      tx.discard();
      if (!(error instanceof StorageRejected))
        this.#poison = { error };
      throw error;
    }
    let documents;
    try {
      documents = tx.adopt(seq);
    } catch (error) {
      this.#poison = { error };
      throw error;
    }
    this.#publish(seq, writes, documents, context);
    return result;
  }
  #publish(seq, writes, documents, context) {
    if (this.#commitListeners.size === 0)
      return;
    const changes = [];
    for (const write of writes) {
      switch (write.type) {
        case "conversation":
        case "entry":
        case "task":
        case "submission":
          changes.push(write);
      }
    }
    for (const document of documents)
      changes.push(document);
    const publication = { seq, changes };
    for (const listener of [...this.#commitListeners])
      listener(publication, context);
  }
  /**
   * Attach an observer to one committed incarnation: check the definition, then forward this incarnation's committed
   * changes and close. `detach` removes both subscriptions.
   */
  #attachDocument(definition, loaded, create) {
    checkRecordScope(definition, loaded.record);
    checkRecordVersion(definition, loaded.record, loaded.storedVersion);
    let unsubscribeCommit = () => {
    };
    let unsubscribeClose = () => {
    };
    const detach = () => {
      unsubscribeCommit();
      unsubscribeClose();
    };
    const observer = create(loaded.tracker.value, detach);
    const observed = { version: loaded.valueVersion };
    unsubscribeCommit = this.subscribeCommits((publication, context) => {
      for (const change of publication.changes) {
        if (change.type !== "document" || change.record.id !== loaded.record.id)
          continue;
        const frameContext = observer instanceof CommittedStateSource ? withoutAbortSignal(context) : context;
        const ops = observedOperations(observed, change);
        if (ops.length === 0)
          continue;
        observer.advance(change.value, ops, frameContext);
      }
    });
    unsubscribeClose = this.subscribeClose(() => observer.closeSession());
    return { observer, detach };
  }
  async #loadDocument(definition, addressId2, address, context) {
    const cached = this.#documents.get(addressId2);
    if (cached?.valueVersion === definition.version)
      return cached;
    if (cached !== void 0)
      this.#documents.delete(addressId2);
    const record = await this.#storage.findDocument(address, "current", context);
    if (record === void 0)
      return void 0;
    const stored = await this.#storage.document(record.id, "current", context);
    if (stored === void 0)
      throw new Error(`Current document ${record.id} (${record.kind}) cannot be read`);
    const value = materializeDocument(definition, stored);
    const loaded = {
      addressId: addressId2,
      record: stored.record,
      storedVersion: stored.version,
      valueVersion: definition.version,
      deltasSinceBase: stored.deltasSinceBase,
      tracker: track(value)
    };
    this.#documents.set(addressId2, loaded);
    return loaded;
  }
  #enqueue(job) {
    const run2 = this.#tail.then(job);
    this.#tail = run2.then(() => void 0, () => void 0);
    return run2;
  }
  #assertUsable() {
    if (this.#closing !== void 0)
      throw new Error("Session is closed");
    this.#assertHealthy();
  }
  #assertHealthy() {
    if (this.#poison !== void 0) {
      throw new Error("Session is poisoned by a failed commit after storage admission; reopen it", {
        cause: this.#poison.error
      });
    }
  }
};
function observedOperations(observed, change) {
  if (change.value === null)
    return RETIREMENT_OPERATIONS;
  if (change.version === observed.version)
    return change.ops;
  observed.version = change.version;
  return [["r", change.value]];
}
function cancellationError(signal) {
  return signal.reason instanceof Error ? signal.reason : new DOMException("The operation was aborted", "AbortError");
}

// node_modules/@earendil-works/pi-durable/dist/harness/registry.js
var SECTION_KEY = /^[a-z][a-z0-9_-]*$/;
var BUILTIN_TASKS = [GenerationTask, ToolTask, CompactionTask];
var RegistryState = class {
  #extensions;
  #byName;
  #tasks;
  constructor(extensions) {
    this.#extensions = extensions;
    this.#byName = new Map(extensions.map((extension) => [extension.name, extension]));
    const tasks = /* @__PURE__ */ new Map();
    for (const task of BUILTIN_TASKS)
      tasks.set(task.definition.name, task);
    for (const extension of extensions) {
      for (const task of extension.tasks ?? []) {
        const name = task.definition.name;
        if (tasks.has(name))
          throw new Error(`Task ${name} of extension ${extension.name} is already installed`);
        tasks.set(name, task);
      }
    }
    this.#tasks = tasks;
  }
  installed() {
    return this.#extensions;
  }
  extension(name) {
    return this.#byName.get(name);
  }
  tools() {
    return this.#extensions.flatMap((extension) => (extension.tools ?? []).map((tool) => ({ extension, tool })));
  }
  sections() {
    return this.#extensions.flatMap((extension) => (extension.sections ?? []).map((section2) => ({ extension, section: section2 })));
  }
  tasks() {
    return [...this.#tasks.values()];
  }
  task(name) {
    return this.#tasks.get(name);
  }
};
var RegistryImpl = class {
  #current = new RegistryState([]);
  #listeners = /* @__PURE__ */ new Set();
  snapshot() {
    return this.#current;
  }
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  install(extension) {
    validateExtension(extension);
    const current = this.#current.installed();
    const index3 = current.findIndex((installed) => installed.name === extension.name);
    const next = index3 < 0 ? [...current, extension] : current.map((installed, at) => at === index3 ? extension : installed);
    this.#publish(next);
  }
  uninstall(extension) {
    const current = this.#current.installed();
    if (!current.some((installed) => installed.name === extension.name))
      return;
    this.#publish(current.filter((installed) => installed.name !== extension.name));
  }
  /** Build and validate the next state, which throws on a task name collision, then publish it synchronously. */
  #publish(extensions) {
    this.#current = new RegistryState(extensions);
    for (const listener of [...this.#listeners])
      listener();
  }
};
function validateExtension(extension) {
  const tools = /* @__PURE__ */ new Set();
  for (const tool of extension.tools ?? []) {
    if (tools.has(tool.name))
      throw new Error(`Extension ${extension.name} has two tools named ${tool.name}`);
    tools.add(tool.name);
  }
  const sections = /* @__PURE__ */ new Set();
  for (const { key } of extension.sections ?? []) {
    if (!SECTION_KEY.test(key))
      throw new TypeError(`Section key ${JSON.stringify(key)} must match ${SECTION_KEY}`);
    if (key === INSTRUCTIONS_KEY)
      throw new Error(`Section key ${key} is reserved for the agent's instructions`);
    if (sections.has(key))
      throw new Error(`Extension ${extension.name} has two sections with key ${key}`);
    sections.add(key);
  }
}
function createRegistry() {
  return new RegistryImpl();
}

// node_modules/@earendil-works/pi-durable/dist/harness/scheduler.js
var SCAN_PAGE_SIZE3 = 256;
var MAX_TIMER_DELAY = 2147483647;
var LIVE_STATUSES = ["pending", "running", "waiting", "completing"];
var TaskScheduler = class {
  #session;
  #storage;
  #registry;
  #models;
  #agent;
  #settings;
  #env;
  #now;
  #report;
  #settleOutcome;
  #withdrawInputs;
  #conversation;
  #context;
  #live = /* @__PURE__ */ new Map();
  #invocations = /* @__PURE__ */ new Map();
  #taskWaiters = new Waiters();
  /** Idle waiters by conversation; `undefined` waits for the whole Harness. */
  #idleWaiters = new Waiters();
  /** Definition whose migration failed per task; retried only once the registry resolves another definition. */
  #failedMigrations = /* @__PURE__ */ new Map();
  /** Owner task of each loaded conversation, `null` when ownerless. */
  #edges = /* @__PURE__ */ new Map();
  /** Tasks that own a loaded conversation; their nodes stay in `#settled` once terminal. */
  #conversationOwners = /* @__PURE__ */ new Set();
  /** Ownership fields of terminal tasks that walks pass through. */
  #settled = /* @__PURE__ */ new Map();
  /**
   * `failFast` waiters the next reconcile checks for a failed task in `on`: at open, when they start waiting, and when
   * one of their tasks fails.
   */
  #failFastChecks = /* @__PURE__ */ new Set();
  #reconcileScheduled = false;
  #cascadePending = false;
  #unsubscribeRegistry = () => {
  };
  #enabled = false;
  #closing = false;
  #dirty = false;
  #draining = false;
  constructor(options) {
    this.#session = options.session;
    this.#storage = options.storage;
    this.#registry = options.registry;
    this.#models = options.models;
    this.#agent = options.agent;
    this.#settings = options.settings;
    this.#env = options.env;
    this.#now = options.now;
    this.#report = options.report;
    this.#settleOutcome = options.settleOutcome;
    this.#withdrawInputs = options.withdrawInputs;
    this.#conversation = options.conversation;
    this.#context = options.context;
  }
  /** Load live tasks and change surviving `running` tasks back to `pending`. Dispatches nothing. */
  async open(context) {
    this.#session.subscribeCommits((publication) => this.#observe(publication));
    this.#session.subscribeClose(() => this.#seal());
    this.#unsubscribeRegistry = this.#registry.subscribe(() => this.#kick());
    await this.#session.commitWith(async (tx) => {
      const scans = [];
      for (const status of LIVE_STATUSES) {
        scans.push(await scanAll((cursor) => tx.scanTasks({ status }, SCAN_PAGE_SIZE3, cursor)));
      }
      for (const records of scans) {
        for (const record of records) {
          this.#live.set(record.id, record);
          if (record.state.status === "running") {
            tx.setTask(withState(record, { status: "pending", checkpoint: record.state.checkpoint }));
          }
          if (record.state.status === "waiting" && record.state.policy === "failFast") {
            this.#failFastChecks.add(record.id);
          }
        }
      }
    }, context);
    this.#cascadePending = true;
    this.#scheduleReconcile();
  }
  /** Enable scheduling. Idempotent; the kick does nothing once closing. */
  resume() {
    this.#enabled = true;
    this.#kick();
  }
  /** Wait for every invocation signalled by `#seal()`. Writes nothing. */
  async join() {
    await Promise.allSettled([...this.#invocations.values()].map((invocation) => invocation.done));
  }
  /**
   * Commit the abort mark, or settle a task that no registered definition can take as `orphaned` when nothing it owns
   * is live, then join the run invocation seen on the line; the commit listener signalled it. The abort invocation
   * starts once the task's ordinary owned work is gone. A `completing` task is only marked.
   */
  async abort(id, context) {
    const marked = await this.#session.commitWith(async (tx) => {
      const current = await tx.task(id);
      if (current === void 0)
        throw new Error(`Task ${id} does not exist`);
      if (current.state.status === "terminal")
        return { result: "terminal" };
      const invocation = this.#invocations.get(id);
      if (invocation === void 0 && current.state.status !== "completing") {
        await this.#loadScopes(false);
        if (!this.#ownedLive().has(id)) {
          const resolution = this.#resolve(current, this.#registry.snapshot());
          if (resolution.kind === "blocked") {
            await this.#terminate(tx, current, { status: "orphaned", reason: resolution.reason });
            return { result: "marked" };
          }
        }
      }
      if (!current.abortRequested)
        tx.setTask({ ...current, abortRequested: true });
      return { result: "marked", run: invocation?.mode === "run" ? invocation : void 0 };
    }, context);
    if (marked.run !== void 0)
      await awaitWithContext(marked.run.done, context);
    return marked.result;
  }
  async waitForTask(id, context) {
    const found = await this.#session.readOnLine(async () => {
      if (this.#closing)
        throw closedError();
      if (this.#live.has(id))
        return { promise: this.#taskWaiters.add(id, context) };
      const record = await this.#storage.task(id, context);
      if (record === void 0)
        throw new Error(`Task ${id} does not exist`);
      return { promise: Promise.resolve(record) };
    });
    return found.promise;
  }
  /**
   * Resolve when ordinary traversal from the conversation, or from every ownerless conversation, reaches no live
   * non-background task.
   */
  waitForIdle(conversationId, context) {
    if (this.#closing)
      return Promise.reject(closedError());
    if (this.#idle(conversationId))
      return Promise.resolve();
    this.#scheduleReconcile();
    return this.#idleWaiters.add(conversationId, context);
  }
  /**
   * `Conversation.abort()`: in one commit, withdraw the queued inputs and mark every live non-background task that
   * ordinary traversal from the conversation reaches; resolves once the scope is idle. With `background`, traversal
   * crosses background boundaries, and the wait also covers every task it reached.
   */
  async abortConversation(conversationId, background, context) {
    const reached = await this.#session.commitWith(async (tx) => {
      const queued = await this.#loadScopes(true);
      const scope = { conversation: conversationId };
      const reached2 = [];
      for (const record of this.#live.values()) {
        if (record.background && !background)
          continue;
        if (this.#inScope(parentOf(record), scope, background) !== true)
          continue;
        reached2.push(record.id);
        if (!record.abortRequested)
          tx.setTask({ ...record, abortRequested: true });
      }
      for (const id of queued) {
        if (this.#inScope({ conversation: id }, scope, background) === true)
          await this.#withdrawInputs(tx, id);
      }
      return reached2;
    }, context);
    if (background)
      for (const id of reached)
        await this.waitForTask(id, context);
    await this.waitForIdle(conversationId, context);
  }
  // ─── Scheduling ────────────────────────────────────────────────────────
  #observe(publication) {
    const updated = [];
    const failed = [];
    let changed = false;
    for (const change of publication.changes) {
      if (change.type !== "task")
        continue;
      changed = true;
      const record = change.value;
      const previous = this.#live.get(record.id);
      if (failedOutcome(record) && (previous === void 0 || !failedOutcome(previous)))
        failed.push(record.id);
      if (record.state.status === "terminal") {
        this.#live.delete(record.id);
        this.#failedMigrations.delete(record.id);
        this.#failFastChecks.delete(record.id);
        if (this.#conversationOwners.has(record.id))
          this.#settled.set(record.id, nodeOf(record));
        this.#taskWaiters.resolve(record.id, record);
        this.#scheduleReconcile();
        continue;
      }
      if (record.abortRequested && previous?.abortRequested !== true) {
        this.#cascadePending = true;
        const invocation = this.#invocations.get(record.id);
        if (invocation?.mode === "run")
          invocation.controller.abort();
      }
      const status = record.state.status;
      if (status === "completing" && previous?.state.status !== "completing") {
        if (cancellationIntent(record))
          this.#cascadePending = true;
        this.#scheduleReconcile();
      }
      if (status === "waiting" && record.state.policy === "failFast" && previous?.state.status !== "waiting") {
        this.#failFastChecks.add(record.id);
        this.#scheduleReconcile();
      }
      this.#live.set(record.id, record);
      updated.push(record);
    }
    for (const id of failed) {
      for (const record of this.#live.values()) {
        const state2 = record.state;
        if (state2.status === "waiting" && state2.policy === "failFast" && state2.on.includes(id)) {
          this.#failFastChecks.add(record.id);
          this.#scheduleReconcile();
        }
      }
    }
    for (const change of publication.changes) {
      if (change.type === "conversation" && !this.#edges.has(change.value.id)) {
        this.#setEdge(change.value.id, change.value.owner?.taskId ?? null);
      }
    }
    for (const change of publication.changes) {
      if (change.type !== "submission" || change.value.status !== "queued" || change.value.type !== "input")
        continue;
      const up = { conversation: change.value.conversationId };
      if (!this.#chainKnown(up) || this.#belowCancelled(up))
        this.#cascadePending = true;
    }
    for (const record of updated) {
      if (!this.#chainKnown(parentOf(record)))
        this.#scheduleReconcile();
      else if (!record.background && !record.abortRequested && this.#belowCancelled(parentOf(record))) {
        this.#cascadePending = true;
      }
    }
    if (this.#cascadePending)
      this.#scheduleReconcile();
    if (!changed)
      return;
    this.#resolveIdleWaiters();
    this.#kick();
  }
  #resolveIdleWaiters() {
    for (const conversationId of this.#idleWaiters.keys()) {
      if (this.#idle(conversationId))
        this.#idleWaiters.resolve(conversationId);
    }
  }
  // ─── Ownership ───────────────────────────────────────────────────────────
  #scheduleReconcile() {
    if (this.#reconcileScheduled || this.#closing)
      return;
    this.#reconcileScheduled = true;
    queueMicrotask(() => void this.#reconcile());
  }
  /**
   * One commit that applies what committed records imply: abort marks below live owners with cancellation intent
   * (spec §5.4), `failFast` marks (spec §5.5), withdrawn queued inputs below cancelled owners, and the final terminal
   * record of every `completing` task whose ordinary owned work is gone. The durable records are the intent, so this
   * also repairs whatever a crash left unapplied. Resolves idle waiters that the loaded edges decide.
   */
  async #reconcile() {
    this.#reconcileScheduled = false;
    const cascade = this.#cascadePending;
    this.#cascadePending = false;
    const checks = [...this.#failFastChecks];
    this.#failFastChecks.clear();
    try {
      await this.#session.commitWith(async (tx) => {
        if (this.#closing)
          return;
        const queued = await this.#loadScopes(cascade);
        const marked = /* @__PURE__ */ new Set();
        const mark = (record) => {
          if (record.abortRequested || marked.has(record.id))
            return;
          marked.add(record.id);
          tx.setTask({ ...record, abortRequested: true });
        };
        for (const record of this.#live.values()) {
          if (!record.background && this.#belowCancelled(parentOf(record)))
            mark(record);
        }
        for (const id of checks) {
          const waiter = this.#live.get(id);
          if (waiter?.state.status !== "waiting" || !await this.#anyFailed(waiter.state.on))
            continue;
          for (const member of waiter.state.on) {
            const record = this.#live.get(member);
            if (record !== void 0 && !failedOutcome(record))
              mark(record);
          }
        }
        for (const id of queued)
          if (this.#belowCancelled({ conversation: id }))
            await this.#withdrawInputs(tx, id);
        await this.#finalize(tx);
      }, this.#context);
    } catch (error) {
      this.#cascadePending = true;
      for (const id of checks)
        this.#failFastChecks.add(id);
      if (!this.#closing)
        this.#report(error);
    }
    this.#resolveIdleWaiters();
  }
  /** Whether any of `ids` holds or ended with an outcome other than `completed`. */
  async #anyFailed(ids) {
    for (const id of ids) {
      const record = this.#live.get(id) ?? await this.#storage.task(id, this.#context);
      if (record !== void 0 && failedOutcome(record))
        return true;
    }
    return false;
  }
  /**
   * Write the terminal record of every `completing` task without live ordinary owned work. Finalizing one can free its
   * owner, so this repeats over the commit's candidates until nothing changes. A held scheduler outcome gets its
   * Harness cleanup here.
   */
  async #finalize(tx) {
    for (; ; ) {
      const overlay = overlayOf(tx);
      const owned = this.#ownedLive(overlay);
      const done = [...this.#liveRecords(overlay)].filter((record) => record.state.status === "completing" && !owned.has(record.id));
      if (done.length === 0)
        return;
      for (const record of done) {
        const outcome = record.state.outcome;
        tx.setTask(withState(record, { status: "terminal", outcome }));
        if (outcome.status === "faulted" || outcome.status === "orphaned") {
          await this.#settleOutcome(tx, record, outcome);
        }
      }
    }
  }
  /**
   * Load the owner chains of every live task and, with `queued`, of every conversation with queued submissions, on the
   * Session line; returns the latter. Reads committed Storage directly, so it may run inside a commit callback.
   */
  async #loadScopes(queued) {
    for (const record of [...this.#live.values()]) {
      if (!this.#chainKnown(parentOf(record)))
        await this.#loadChain(parentOf(record));
    }
    if (!queued)
      return [];
    const submissions = await scanAll((cursor) => this.#storage.scanSubmissions({ status: "queued" }, SCAN_PAGE_SIZE3, cursor, this.#context));
    const conversations = [...new Set(submissions.map((submission) => submission.conversationId))];
    for (const id of conversations)
      await this.#loadChain({ conversation: id });
    return conversations;
  }
  /** Load the owner edges and task nodes from `start` up to its ownerless root. */
  async #loadChain(start, overlay) {
    let at = start;
    while (at !== void 0) {
      if ("task" in at) {
        let node = this.#node(at.task, overlay);
        if (node === void 0) {
          const record = await this.#storage.task(at.task, this.#context);
          if (record === void 0)
            return;
          node = nodeOf(record);
          if (record.state.status === "terminal")
            this.#settled.set(record.id, node);
        }
        at = parentOf(node);
      } else {
        let edge = this.#edge(at.conversation, overlay);
        if (edge === void 0) {
          const record = await this.#storage.conversation(at.conversation, this.#context);
          edge = record?.owner?.taskId ?? null;
          this.#setEdge(at.conversation, edge);
        }
        at = edge === null ? void 0 : { task: edge };
      }
    }
  }
  #setEdge(conversationId, owner) {
    this.#edges.set(conversationId, owner);
    if (owner !== null)
      this.#conversationOwners.add(owner);
  }
  /** Owner task of a conversation, `null` when ownerless, `undefined` while not loaded. */
  #edge(id, overlay) {
    return overlay?.edges.has(id) === true ? overlay.edges.get(id) : this.#edges.get(id);
  }
  #node(id, overlay) {
    return overlay?.tasks.get(id) ?? this.#live.get(id) ?? this.#settled.get(id);
  }
  /** Walk up from `start`: owner tasks and conversations, ending at an ownerless root or an edge not loaded yet. */
  *#above(start, overlay) {
    let at = start;
    while (at !== void 0) {
      if ("task" in at) {
        const node = this.#node(at.task, overlay);
        if (node === void 0) {
          yield { unknown: true };
          return;
        }
        yield { task: at.task, node };
        at = parentOf(node);
      } else {
        yield { conversation: at.conversation };
        const edge = this.#edge(at.conversation, overlay);
        if (edge === void 0) {
          yield { unknown: true };
          return;
        }
        at = edge === null ? void 0 : { task: edge };
      }
    }
  }
  /** Whether every owner above `start` is loaded. */
  #chainKnown(start, overlay) {
    for (const step of this.#above(start, overlay))
      if ("unknown" in step)
        return false;
    return true;
  }
  /** Live records, with the overlay's candidates replacing committed ones; terminal candidates are gone. */
  *#liveRecords(overlay) {
    for (const record of this.#live.values()) {
      const candidate = overlay?.tasks.get(record.id) ?? record;
      if (candidate.state.status !== "terminal")
        yield candidate;
    }
    if (overlay === void 0)
      return;
    for (const record of overlay.tasks.values()) {
      if (!this.#live.has(record.id) && record.state.status !== "terminal")
        yield record;
    }
  }
  /**
   * Every task with live ordinary owned work (spec §5.5), mapped to that work: each live non-background task counts for
   * every owner task above it up to and including the first background one. Owner chains must be loaded.
   */
  #ownedLive(overlay) {
    const owned = /* @__PURE__ */ new Map();
    for (const record of this.#liveRecords(overlay)) {
      if (record.background)
        continue;
      for (const step of this.#above(parentOf(record), overlay)) {
        if ("unknown" in step)
          break;
        if (!("task" in step))
          continue;
        const below = owned.get(step.task);
        if (below === void 0)
          owned.set(step.task, [record.id]);
        else
          below.push(record.id);
        if (step.node.background)
          break;
      }
    }
    return owned;
  }
  /**
   * Whether ordinary traversal from `scope` reaches `start`: walking up reaches the scope's conversation, or an
   * ownerless one for `roots`, without crossing a background owner, unless `crossBackground`. `undefined` while an
   * edge is not loaded.
   */
  #inScope(start, scope, crossBackground = false) {
    for (const step of this.#above(start)) {
      if ("unknown" in step)
        return void 0;
      if ("conversation" in step) {
        if ("conversation" in scope && step.conversation === scope.conversation)
          return true;
      } else if (step.node.background && !crossBackground) {
        return false;
      }
    }
    return "roots" in scope;
  }
  /**
   * Whether a live owner's cancellation intent reaches `start`: walking up finds an owner with intent before a
   * background owner without it. Terminal owners never cascade (spec §5.4).
   */
  #belowCancelled(start) {
    for (const step of this.#above(start)) {
      if ("unknown" in step)
        return false;
      if (!("task" in step))
        continue;
      const live = this.#live.get(step.task);
      if (live !== void 0 && cancellationIntent(live))
        return true;
      if (step.node.background)
        return false;
    }
    return false;
  }
  /** Close listener: runs synchronously once admission is sealed, before `join()`. */
  #seal() {
    this.#closing = true;
    this.#unsubscribeRegistry();
    const error = closedError();
    this.#taskWaiters.rejectAll(error);
    this.#idleWaiters.rejectAll(error);
    for (const invocation of this.#invocations.values())
      invocation.controller.abort();
  }
  #kick() {
    this.#dirty = true;
    if (this.#draining || !this.#enabled || this.#closing)
      return;
    this.#draining = true;
    queueMicrotask(() => void this.#drain());
  }
  async #drain() {
    try {
      while (this.#dirty && this.#enabled && !this.#closing) {
        this.#dirty = false;
        for (const reservation of await this.#reserve())
          this.#start(reservation);
      }
    } catch (error) {
      if (!this.#closing)
        this.#report(error);
    } finally {
      this.#draining = false;
      if (this.#dirty)
        this.#kick();
    }
  }
  /** Reserve every eligible task in one commit; orphan abort-marked tasks no definition can take. */
  async #reserve() {
    const reservations = [];
    try {
      await this.#session.commitWith(async (tx) => {
        if (!this.#enabled || this.#closing)
          return;
        await this.#loadScopes(false);
        const owned = this.#ownedLive();
        let snapshot;
        for (const record of [...this.#live.values()]) {
          if (this.#invocations.has(record.id) || this.#waitingOn(record, owned).length > 0)
            continue;
          if (record.state.status === "completing")
            continue;
          const runnable = record;
          const mode = record.abortRequested ? "abort" : "run";
          snapshot ??= this.#registry.snapshot();
          const resolution = this.#resolve(runnable, snapshot);
          if (resolution.kind === "blocked") {
            if (mode === "abort") {
              await this.#terminate(tx, record, { status: "orphaned", reason: resolution.reason });
            }
            continue;
          }
          if (resolution.record !== runnable || record.state.status !== "running") {
            tx.setTask(withState(resolution.record, {
              status: "running",
              checkpoint: resolution.record.state.checkpoint
            }));
          }
          const invocation = this.#createInvocation(record, mode);
          reservations.push({ invocation, task: resolution.task, snapshot });
        }
      }, this.#context);
    } catch (error) {
      for (const { invocation } of reservations) {
        this.#invocations.delete(invocation.taskId);
        invocation.finish();
      }
      throw error;
    }
    return reservations;
  }
  /**
   * Live tasks a task waits for before its next invocation: its live ordinary owned work when abort-marked, since
   * abort runs bottom-up, otherwise the live part of the `on` of a wait.
   */
  #waitingOn(record, owned) {
    if (record.abortRequested)
      return owned.get(record.id) ?? [];
    if (record.state.status !== "waiting")
      return [];
    return record.state.on.filter((id) => this.#live.has(id));
  }
  /** Resolve the record's definition by kind, migrating an older stored version. */
  #resolve(record, snapshot) {
    const fit = this.#fit(record, snapshot.task(record.kind));
    if ("reason" in fit)
      return { kind: "blocked", reason: fit.reason };
    if (!fit.migrates)
      return { kind: "ready", task: fit.task, record };
    const definition = erased(fit.task);
    try {
      if (definition.migrate === void 0)
        throw missingMigration(record, definition);
      const migrated = definition.migrate(record.input, record.state.checkpoint, record.version);
      const state2 = { ...record.state, checkpoint: copyJson(migrated.checkpoint) };
      const migratedRecord = { ...record, version: definition.version, input: copyJson(migrated.input), state: state2 };
      return { kind: "ready", task: fit.task, record: migratedRecord };
    } catch (error) {
      this.#failedMigrations.set(record.id, { task: fit.task, error });
      this.#report(error);
      return { kind: "blocked", reason: "migration_failed" };
    }
  }
  #fit(record, task) {
    if (task === void 0)
      return { reason: "missing_task" };
    const version = task.definition.version;
    if (version === record.version)
      return { task, migrates: false };
    if (version < record.version)
      return { reason: "task_too_old" };
    const failed = this.#failedMigrations.get(record.id);
    if (failed?.task === task)
      return { reason: "migration_failed", error: failed.error };
    return { task, migrates: true };
  }
  /**
   * Scheduling state and every live task with its derived state, read on the Session line. Runs no task code: a
   * pending migration shows as `ready` with `migrates`, and only a migration the scheduler already tried, or one that
   * cannot exist, shows as failed.
   */
  async inspect(snapshot) {
    await this.#loadScopes(false);
    const owned = this.#ownedLive();
    const tasks = [];
    for (const record of this.#live.values()) {
      tasks.push({ record, state: this.#inspectTask(record, snapshot, owned) });
    }
    const scheduling = this.#closing ? "closing" : this.#enabled ? "running" : "paused";
    return { scheduling, tasks };
  }
  #inspectTask(record, snapshot, owned) {
    if (this.#invocations.has(record.id))
      return { kind: "running" };
    if (record.state.status === "completing")
      return { kind: "completing" };
    const on = this.#waitingOn(record, owned);
    if (on.length > 0)
      return { kind: "waiting", on };
    const fit = this.#fit(record, snapshot.task(record.kind));
    if ("reason" in fit)
      return { kind: "blocked", ...fit };
    if (fit.migrates && fit.task.definition.migrate === void 0) {
      return { kind: "blocked", reason: "migration_failed", error: missingMigration(record, erased(fit.task)) };
    }
    return { kind: "ready", migrates: fit.migrates };
  }
  #createInvocation(record, mode) {
    const controller = new AbortController();
    const { promise: done, resolve: finish } = Promise.withResolvers();
    const invocation = {
      taskId: record.id,
      conversationId: record.conversationId,
      mode,
      controller,
      context: withAbortSignal(controller.signal, this.#context),
      watches: /* @__PURE__ */ new Set(),
      ended: false,
      done,
      finish: () => finish()
    };
    this.#invocations.set(record.id, invocation);
    return invocation;
  }
  #start(reservation) {
    const invocation = reservation.invocation;
    void (async () => {
      try {
        if (invocation.mode === "run")
          await this.#run(reservation);
        else
          await this.#runAbort(reservation);
      } catch (error) {
        this.#report(error);
      } finally {
        this.#end(invocation);
        invocation.finish();
        this.#kick();
      }
    })();
  }
  /** Run phase handlers, each preceded by a step that decides on the line whether the invocation continues. */
  async #run(reservation) {
    const invocation = reservation.invocation;
    const state2 = { task: reservation.task, snapshot: reservation.snapshot, reported: void 0 };
    const phase = { snapshot: () => state2.snapshot, task: () => state2.task, agent: void 0 };
    const runtime = this.#runtime(invocation, phase);
    let previous;
    for (; ; ) {
      const current = await this.#step(invocation, (tx, current2) => this.#decide(tx, current2, previous, state2));
      if (current === void 0 || this.#closing)
        return;
      const checkpoint = current.state.checkpoint;
      phase.agent = void 0;
      try {
        await erased(state2.task).phases[checkpoint.phase](current, runtime, invocation.context);
        previous = { checkpoint };
      } catch (error) {
        previous = { checkpoint, failure: { error } };
      }
    }
  }
  /**
   * Precedence rules for a run invocation, on the line. Rules 1 (terminal, `completing`, or `waiting`) and 2 (closing)
   * are applied by `#step`. Returns whether the invocation continues with the next phase.
   */
  #decide(tx, current, previous, state2) {
    if (current.abortRequested)
      return false;
    if (previous === void 0)
      return true;
    if (previous.failure !== void 0)
      return { fault: previous.failure.error };
    if (jsonEqual(current.state.checkpoint, previous.checkpoint)) {
      const message = `Task ${current.kind} phase ${previous.checkpoint.phase} returned without durable progress`;
      return { fault: new Error(message) };
    }
    state2.snapshot = this.#registry.snapshot();
    const next = state2.snapshot.task(current.kind);
    if (next !== state2.task) {
      if (next !== void 0 && canReserve(next, current)) {
        tx.setTask(withState(current, { status: "pending", checkpoint: current.state.checkpoint }));
        return false;
      }
      if (state2.reported === void 0 || state2.reported.task !== next) {
        state2.reported = { task: next };
        const cause = next === void 0 ? "missing_task" : "incompatible_task";
        this.#report(new Error(`Task ${current.id} keeps running under its old ${current.kind} definition`, { cause }));
      }
    }
    return true;
  }
  /** Run the abort handler once; rules 1, 2, and 4 apply, and returning without an outcome faults. */
  async #runAbort(reservation) {
    const invocation = reservation.invocation;
    const current = this.#live.get(invocation.taskId);
    if (current === void 0 || this.#closing)
      return;
    let failure;
    try {
      const phase = { snapshot: () => reservation.snapshot, task: () => reservation.task, agent: void 0 };
      const runtime = this.#runtime(invocation, phase);
      await erased(reservation.task).abort(current, runtime, invocation.context);
    } catch (error) {
      failure = { error };
    }
    const message = `Abort handler of task ${invocation.taskId} returned without a terminal outcome`;
    await this.#step(invocation, () => ({ fault: failure?.error ?? new Error(message) }));
  }
  /**
   * One synchronous decision on the Session line. A task that is no longer running (rule 1: terminal, `completing`, or
   * `waiting`) or a closing Harness (rule 2) ends the invocation without a write; otherwise `decide` may stage a write
   * and returns whether the invocation continues. Ending happens inside the callback, before a fault's Harness
   * cleanup. A rejected step, such as admission after close, also ends the invocation.
   */
  async #step(invocation, decide) {
    try {
      return await this.#session.commitWith(async (tx) => {
        const found = this.#live.get(invocation.taskId);
        const current = found?.state.status === "running" ? found : void 0;
        const decision = current !== void 0 && !this.#closing ? decide(tx, current) : false;
        if (decision === true)
          return current;
        this.#end(invocation);
        if (decision !== false) {
          const message = decision.fault instanceof Error ? decision.fault.message : String(decision.fault);
          await this.#terminate(tx, current, { status: "faulted", error: { message } });
        }
        return void 0;
      }, this.#context);
    } catch (error) {
      this.#end(invocation);
      if (!this.#closing)
        this.#report(error);
      return void 0;
    }
  }
  /**
   * Write an outcome the scheduler decided. While the task's ordinary owned work is live it holds as `completing` and
   * its Harness cleanup waits for the final commit (spec §5.5, rule 4); otherwise it is terminal with its cleanup.
   */
  async #terminate(tx, record, outcome) {
    await this.#loadScopes(false);
    if (this.#ownedLive(overlayOf(tx)).has(record.id)) {
      tx.setTask(withState(record, { status: "completing", outcome }));
      return;
    }
    tx.setTask(withState(record, { status: "terminal", outcome }));
    await this.#settleOutcome(tx, record, outcome);
  }
  /**
   * Replace a running task's state with what it committed. A terminal state holds as `completing` while ordinary owned
   * work is live, judged on the commit's candidates, so work the same commit creates below the task counts. A wait is
   * validated first.
   */
  async #commitState(tx, invocation, current, next) {
    if (next.status === "waiting")
      await this.#validateWait(tx, invocation, current, next.on, next.policy);
    if (next.status === "terminal") {
      const overlay = overlayOf(tx);
      await this.#loadScopes(false);
      for (const record of overlay.tasks.values())
        await this.#loadChain(parentOf(record), overlay);
      if (this.#ownedLive(overlay).has(current.id)) {
        tx.setTask(withState(current, { status: "completing", outcome: next.outcome }));
        return;
      }
    }
    tx.setTask(withState(current, next));
  }
  /**
   * A wait names existing tasks other than the waiter and its owners, which could never finish first; `failFast` only
   * tasks the waiter owns. An abort handler cannot wait.
   */
  async #validateWait(tx, invocation, current, on, policy) {
    if (invocation.mode === "abort")
      throw new Error(`Abort handler of task ${current.id} cannot wait`);
    const overlay = overlayOf(tx);
    await this.#loadChain(parentOf(current));
    const owners = /* @__PURE__ */ new Set();
    for (const step of this.#above(parentOf(current)))
      if ("task" in step)
        owners.add(step.task);
    for (const id of on) {
      if (id === current.id || owners.has(id)) {
        throw new Error(`Task ${current.id} cannot wait on itself or its owner ${id}`);
      }
      const member = overlay.tasks.get(id) ?? this.#live.get(id) ?? await this.#storage.task(id, this.#context);
      if (member === void 0)
        throw new Error(`Task ${id} does not exist`);
      if (policy === "failFast" && member.owner !== current.id) {
        throw new Error(`Task ${current.id} can wait failFast only on tasks it owns; ${id} is not one`);
      }
    }
  }
  /** End an invocation: its runtime operations reject from now on, its signal aborts, its watches stop, and its task is free. */
  #end(invocation) {
    if (invocation.ended)
      return;
    invocation.ended = true;
    if (this.#invocations.get(invocation.taskId) === invocation)
      this.#invocations.delete(invocation.taskId);
    for (const watch of invocation.watches)
      void watch.stop();
    invocation.controller.abort(endedError(invocation));
  }
  /** No live non-background task in the scope; a task whose owner edges are not loaded yet counts as inside. */
  #idle(conversationId) {
    const scope = conversationId === void 0 ? { roots: true } : { conversation: conversationId };
    for (const record of this.#live.values()) {
      if (!record.background && this.#inScope(parentOf(record), scope) !== false)
        return false;
    }
    return true;
  }
  // ─── Invocation runtime ──────────────────────────────────────────────────
  #runtime(invocation, phase) {
    const agent = () => {
      if (invocation.ended)
        return Promise.reject(endedError(invocation));
      if (phase.agent === void 0) {
        phase.agent = this.#agent(invocation.conversationId, phase.snapshot(), invocation.context);
        phase.agent.catch(() => {
        });
      }
      return phase.agent;
    };
    const hooks = {
      each: async (name, invoke) => {
        for (const handlers of agentHooks(await agent(), phase.task().definition.name)) {
          const handler = handlers[name];
          if (typeof handler !== "function")
            continue;
          try {
            await invoke(handler.bind(handlers));
          } catch (error) {
            if (invocation.controller.signal.aborted)
              throw error;
            this.#report(error);
          }
        }
      }
    };
    const settings2 = this.#settings;
    return {
      taskId: invocation.taskId,
      conversationId: invocation.conversationId,
      signal: invocation.controller.signal,
      models: this.#models,
      agent: (context) => invocation.ended ? Promise.reject(endedError(invocation)) : awaitWithContext(agent(), context),
      get settings() {
        return settings2();
      },
      env: (context) => this.#read(invocation, () => this.#env(invocation.conversationId, context)),
      hooks,
      get registry() {
        return phase.snapshot();
      },
      commit: (change, context) => this.#gated(invocation, async (tx, current) => {
        const next = await change(tx, current);
        if (next !== void 0)
          await this.#commitState(tx, invocation, current, next);
      }, context),
      memo: ((name, ...rest) => {
        if (rest.length === 1) {
          return this.#read(invocation, async () => memoOf(this.#live.get(invocation.taskId), name));
        }
        const candidate = rest[0];
        return this.#gated(invocation, (tx, current) => {
          const winner = memoOf(current, name);
          if (winner !== void 0)
            return winner;
          tx.setTask({ ...current, memos: { ...current.memos, [name]: candidate } });
          return candidate;
        }, rest[1]);
      }),
      sleep: (until, context) => this.#sleep(invocation, until, context),
      watchDoc: ((...args) => this.#watchDoc(invocation, args)),
      snapshot: ((...args) => this.#read(invocation, () => sessionMethod(this.#session, "snapshot")(...args))),
      snapshotAsOf: ((...args) => this.#read(invocation, () => sessionMethod(this.#session, "snapshotAsOf")(...args))),
      getTask: ((id, context) => this.#read(invocation, () => this.#session.readOnLine(() => this.#storage.task(id, context)))),
      waitForTask: ((id, context) => this.#read(invocation, () => this.waitForTask(id, withAbortSignal(invocation.controller.signal, context)))),
      outcomes: ((ids, context) => this.#read(invocation, () => this.#session.readOnLine(async () => {
        const outcomes = [];
        for (const id of ids) {
          const state2 = (await this.#storage.task(id, context))?.state;
          if (state2?.status !== "terminal")
            throw new Error(`Task ${id} is not terminal`);
          outcomes.push(state2.outcome);
        }
        return outcomes;
      }))),
      conversation: (id, context) => this.#read(invocation, () => this.#conversation(id, {
        signal: invocation.controller.signal,
        check: () => {
          if (invocation.ended)
            throw endedError(invocation);
        }
      }, context)),
      entry: ((...args) => {
        const [token, id, context] = args.length === 2 ? [void 0, args[0], args[1]] : [args[0], args[1], args[2]];
        return this.#read(invocation, async () => {
          const found = await this.#session.readOnLine(() => this.#storage.entry(invocation.conversationId, id, context));
          const entry = found?.entry;
          return token === void 0 || entry?.kind === token.kind ? entry : void 0;
        });
      }),
      context: (conversationId, context, at) => this.#read(invocation, () => readContext(this.#session, this.#storage, conversationId, context, at)),
      now: () => {
        if (invocation.ended)
          throw endedError(invocation);
        return this.#now();
      },
      report: (error) => {
        if (invocation.ended)
          throw endedError(invocation);
        this.#report(error);
      }
    };
  }
  /** Run a committed-state read unless the invocation has ended. */
  async #read(invocation, read2) {
    if (invocation.ended)
      throw endedError(invocation);
    return read2();
  }
  /** Commit after rereading the task on the line and gating the invocation. */
  #gated(invocation, change, context) {
    if (invocation.ended)
      return Promise.reject(endedError(invocation));
    return this.#session.commitWith(async (tx) => {
      if (invocation.ended)
        throw endedError(invocation);
      if (this.#closing)
        throw closedError();
      const found = this.#live.get(invocation.taskId);
      if (found === void 0)
        throw new Error(`Task ${invocation.taskId} is terminal`);
      if (found.state.status !== "running")
        throw new Error(`Task ${invocation.taskId} is ${found.state.status}`);
      const current = found;
      if (invocation.mode === "run" && current.abortRequested) {
        throw new Error(`Task ${invocation.taskId} has a durable abort mark`);
      }
      return change(tx, current);
    }, context, { conversationId: invocation.conversationId, taskId: invocation.taskId });
  }
  /** Wait until the Harness clock reaches `until`, rechecking it after every timer. */
  async #sleep(invocation, until, context) {
    if (invocation.ended)
      throw endedError(invocation);
    const signals = [invocation.controller.signal];
    if (context.abortSignal !== void 0)
      signals.push(context.abortSignal);
    const signal = AbortSignal.any(signals);
    for (; ; ) {
      signal.throwIfAborted();
      const remaining = until - this.#now();
      if (remaining <= 0)
        return;
      await delay(Math.min(remaining, MAX_TIMER_DELAY), signal);
    }
  }
  async #watchDoc(invocation, args) {
    if (invocation.ended)
      throw endedError(invocation);
    const watch = await sessionMethod(this.#session, "watchDoc")(...args);
    if (watch === void 0)
      return void 0;
    if (invocation.ended) {
      void watch.stop();
      throw endedError(invocation);
    }
    invocation.watches.add(watch);
    void watch.closed.then(() => invocation.watches.delete(watch));
    return watch;
  }
};
function cancellationIntent(record) {
  return record.state.status !== "terminal" && (record.abortRequested || failedOutcome(record));
}
function failedOutcome(record) {
  const state2 = record.state;
  return (state2.status === "completing" || state2.status === "terminal") && state2.outcome.status !== "completed";
}
function parentOf(node) {
  return node.owner !== void 0 ? { task: node.owner } : { conversation: node.conversationId };
}
function nodeOf(record) {
  return {
    conversationId: record.conversationId,
    ...record.owner === void 0 ? {} : { owner: record.owner },
    background: record.background
  };
}
function overlayOf(tx) {
  const tasks = new Map(tx.stagedTasks().map((record) => [record.id, record]));
  const edges = new Map(tx.stagedConversations().map((record) => [record.id, record.owner?.taskId ?? null]));
  return { tasks, edges };
}
function memoOf(record, name) {
  const memos = record?.memos;
  return memos !== void 0 && Object.hasOwn(memos, name) ? memos[name] : void 0;
}
function sessionMethod(session, name) {
  return session[name].bind(session);
}
function missingMigration(record, definition) {
  return new Error(`Task ${record.kind} version ${definition.version} has no migration from ${record.version}`);
}
function erased(task) {
  return task.definition;
}
function endedError(invocation) {
  return new Error(`Task ${invocation.taskId} invocation has ended`);
}
function withState(record, state2) {
  if (state2.status !== "terminal" && state2.status !== "completing")
    return { ...record, state: state2 };
  const { memos: _memos, ...rest } = record;
  return { ...rest, state: state2 };
}
function canReserve(task, record) {
  const definition = task.definition;
  return definition.version === record.version || definition.version > record.version && definition.migrate !== void 0;
}
function delay(ms, signal) {
  return new Promise((resolve5, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve5();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
function jsonEqual(left, right) {
  if (left === right)
    return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null)
    return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length)
      return false;
    return left.every((value, index3) => jsonEqual(value, right[index3]));
  }
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length)
    return false;
  return keys.every((key) => Object.hasOwn(right, key) && jsonEqual(left[key], right[key]));
}

// node_modules/@earendil-works/pi-durable/dist/harness/task-graph.js
var LIVE_STATUSES2 = ["pending", "running", "waiting", "completing"];
var SCAN_PAGE_SIZE4 = 256;
var TaskGraphView = class {
  #session;
  #storage;
  #mount;
  #closed = false;
  constructor(session, storage) {
    this.#session = session;
    this.#storage = storage;
    session.subscribeCommits((publication, context) => {
      if (this.#mount !== void 0)
        advance2(this.#mount, publication, context);
    });
    session.subscribeClose(() => {
      this.#closed = true;
      for (const observer of [...this.#mount?.observers ?? []])
        observer.closeSession();
      this.#mount = void 0;
    });
  }
  /** A disposable read-only Chord state of the graph. */
  async state(context) {
    const { observer, detach } = await this.#attach((value, release) => new CommittedStateSource(value, release), context);
    try {
      return replicatedState(observer);
    } catch (error) {
      detach();
      throw error;
    }
  }
  /** A serialized exact-frame watch of the graph; cancelling `context` stops it. */
  async watch(context) {
    const { observer } = await this.#attach((value, release) => new CommittedWatch(value, release), context);
    const signal = context.abortSignal;
    if (signal?.aborted) {
      observer.cancel();
      throw signal.reason;
    }
    if (signal !== void 0)
      observer.observeCancellation(signal);
    return observer;
  }
  /** Register an observer created from the current revision, atomically on the Session line. */
  #attach(create, context) {
    return this.#session.readOnLine(async () => {
      const mount = this.#mount ?? { value: await this.#build(context), observers: /* @__PURE__ */ new Set() };
      const detach = () => {
        mount.observers.delete(observer);
        if (mount.observers.size === 0 && this.#mount === mount)
          this.#mount = void 0;
      };
      const observer = create(mount.value, detach);
      if (this.#closed)
        throw closedError();
      context.abortSignal?.throwIfAborted();
      this.#mount = mount;
      mount.observers.add(observer);
      return { observer, detach };
    });
  }
  async #build(context) {
    const tasks = {};
    const records = [];
    for (const status of LIVE_STATUSES2) {
      records.push(...await scanAll((cursor) => this.#storage.scanTasks({ status }, SCAN_PAGE_SIZE4, cursor, context)));
    }
    records.sort((a, b) => a.id - b.id);
    for (const record of records) {
      const owned = await scanAll((cursor) => this.#storage.scanConversations({ ownerTaskId: record.id }, SCAN_PAGE_SIZE4, cursor, context));
      const conversations = owned.map((conversation) => conversation.id).sort((a, b) => a - b);
      tasks[String(record.id)] = nodeOf2(record, conversations);
    }
    return { tasks };
  }
};
function advance2(mount, publication, context) {
  const ops = [];
  const changed = /* @__PURE__ */ new Map();
  const node = (key) => changed.has(key) ? changed.get(key) : mount.value.tasks[key];
  for (const change of publication.changes) {
    if (change.type !== "task")
      continue;
    const record = change.value;
    const key = String(record.id);
    const previous = node(key);
    if (record.state.status === "terminal") {
      if (previous === void 0)
        continue;
      ops.push(["d", ["tasks", key]]);
      changed.set(key, void 0);
      continue;
    }
    const next = nodeOf2(record, previous?.conversations ?? []);
    if (previous !== void 0 && JSON.stringify(next) === JSON.stringify(previous))
      continue;
    ops.push(["s", ["tasks", key], next]);
    changed.set(key, next);
  }
  const created = /* @__PURE__ */ new Map();
  for (const change of publication.changes) {
    if (change.type !== "conversation" || change.value.owner === void 0)
      continue;
    const key = String(change.value.owner.taskId);
    if (node(key) !== void 0)
      created.set(key, [...created.get(key) ?? [], change.value.id]);
  }
  for (const [key, ids] of created) {
    const conversations = [...node(key).conversations, ...ids].sort((a, b) => a - b);
    ops.push(["s", ["tasks", key, "conversations"], conversations]);
  }
  if (ops.length === 0)
    return;
  mount.value = applyImmutable(mount.value, ops);
  const frameContext = withoutAbortSignal(context);
  for (const observer of [...mount.observers])
    observer.advance(mount.value, ops, frameContext);
}
function nodeOf2(record, conversations) {
  return {
    id: record.id,
    kind: record.kind,
    conversationId: record.conversationId,
    ...record.owner === void 0 ? {} : { owner: record.owner },
    background: record.background,
    abortRequested: record.abortRequested,
    state: stateOf(record),
    conversations
  };
}
function stateOf(record) {
  const state2 = record.state;
  switch (state2.status) {
    case "pending":
    case "running":
      return { status: state2.status, phase: phaseOf(state2.checkpoint) };
    case "waiting":
      return { status: "waiting", phase: phaseOf(state2.checkpoint), on: [...state2.on], policy: state2.policy };
    // Terminal records never reach here: they leave the graph.
    case "completing":
    case "terminal":
      return { status: "completing", outcome: state2.outcome.status };
  }
}
function phaseOf(checkpoint) {
  return checkpoint.phase;
}

// node_modules/@earendil-works/pi-durable/dist/harness/harness.js
var SCAN_PAGE_SIZE5 = 256;
var ConversationImpl = class {
  id;
  #host;
  constructor(id, host) {
    this.id = id;
    this.#host = host;
  }
  agent(context) {
    return this.#host.harness.resolveAgent(this.id, void 0, context);
  }
  configure(change, context) {
    return this.#host.harness.commitWith((tx) => configure(tx, this.id, change), context);
  }
  submit(submission, context) {
    return this.#host.submissions.submit(this.id, submission, context);
  }
  compact(instructions, context) {
    this.#host.tasks.resume();
    const input = { reason: "manual", ...instructions === void 0 ? {} : { instructions } };
    return this.#host.harness.commitWith((tx) => createCompaction(tx, this.id, input), context);
  }
  async reset(handoff, context) {
    const model = handoff === void 0 ? {} : { model: [{ role: "user", content: handoff, timestamp: this.#host.now() }] };
    const entry = { kind: ResetEntry.kind, head: "self", ...model };
    await this.#host.submissions.submit(this.id, { type: "write", entry }, context);
  }
  commit(change, context) {
    return this.#host.harness.commitWith(change, context, { conversationId: this.id });
  }
  context(context) {
    return readContext(this.#host.harness, this.#host.storage, this.id, context);
  }
  entries(query, limit, cursor, context) {
    const bounded = {
      conversationId: this.id,
      ...query.minEntryId === void 0 ? {} : { minEntryId: query.minEntryId },
      ...query.maxEntryId === void 0 ? {} : { maxEntryId: query.maxEntryId }
    };
    return this.#host.harness.readOnLine(() => this.#host.storage.scanEntries(bounded, limit, cursor, context));
  }
  fork(at, options, context) {
    return this.#host.create({ kind: "fork", parentId: this.id, at, ownership: options.ownership }, options, context);
  }
  abort(context, options) {
    this.#host.tasks.resume();
    return this.#host.tasks.abortConversation(this.id, options?.background === true, context);
  }
  waitForIdle(context) {
    this.#host.tasks.resume();
    return this.#host.tasks.waitForIdle(this.id, context);
  }
  viewState(context) {
    return this.#host.views.state(this.id, context);
  }
  watch(context) {
    return this.#host.views.watch(this.id, context);
  }
};
var HarnessImpl = class extends SessionImpl {
  #storage;
  #options;
  #report;
  #host;
  #tasks;
  #submissions;
  #taskGraph;
  #closed = false;
  constructor(storage, options, context) {
    super(storage);
    this.#storage = storage;
    this.#options = options;
    this.#report = options.onReport ?? (() => {
    });
    const now = options.now ?? Date.now;
    const settings2 = () => resolveSettings(options.settings);
    this.#tasks = new TaskScheduler({
      session: this,
      storage,
      registry: options.registry,
      models: options.models,
      agent: (id, snapshot, callContext) => this.resolveAgent(id, snapshot, callContext),
      settings: settings2,
      env: (id, callContext) => this.buildEnv(id, callContext),
      now,
      report: this.#report,
      settleOutcome: settleSchedulerOutcome,
      withdrawInputs: withdrawQueuedInputs,
      conversation: async (id, binding, callContext) => {
        const record = await this.readOnLine(() => storage.conversation(id, callContext));
        return record === void 0 ? void 0 : boundConversation(id, binding, this.#submissions, this.#tasks);
      },
      context: withoutAbortSignal(context)
    });
    this.#submissions = new Submissions(this, storage, now, settings2, () => this.#tasks.resume());
    this.#taskGraph = new TaskGraphView(this, storage);
    this.#host = {
      harness: this,
      storage,
      tasks: this.#tasks,
      submissions: this.#submissions,
      views: new ConversationViews(this, storage),
      now,
      create: (target, createOptions, context2) => this.#create(target, createOptions, context2)
    };
  }
  /** Resolve a conversation's committed `pi.agent` against `snapshot`, or the current one, and the current settings. */
  async resolveAgent(id, snapshot, context) {
    const registry = snapshot ?? this.#options.registry.snapshot();
    const state2 = await this.snapshot(AgentDoc, id, context);
    return resolveAgent(state2, registry, resolveSettings(this.#options.settings), this.#report);
  }
  /** Build a conversation's environment from its current `cwd`; `undefined` without an `env` option. */
  async buildEnv(id, context) {
    const build = this.#options.env;
    if (build === void 0)
      return void 0;
    const cwd = (await this.snapshot(AgentDoc, id, context))?.cwd;
    return build({ conversationId: id, ...cwd === void 0 ? {} : { cwd }, read: this }, context);
  }
  /** Reconcile surviving `running` tasks to `pending`; part of open. */
  openTasks(context) {
    return this.#tasks.open(context);
  }
  resume() {
    this.#assertOpen();
    this.#tasks.resume();
  }
  getTask(id, context) {
    return this.readOnLine(() => this.#storage.task(id, context));
  }
  inspect(context) {
    return this.readOnLine(async () => {
      const { scheduling, tasks } = await this.#tasks.inspect(this.#options.registry.snapshot());
      const scan = (status) => scanAll((cursor) => this.#storage.scanSubmissions({ status }, SCAN_PAGE_SIZE5, cursor, context));
      const submissions = [...await scan("queued"), ...await scan("placed")].sort((a, b) => a.id - b.id);
      return { scheduling, tasks, submissions };
    });
  }
  submission(id, context) {
    return this.#submissions.get(id, context);
  }
  abortSubmission(id, context, conversationId) {
    return this.#submissions.abort(id, context, conversationId);
  }
  abortTask(id, context) {
    return this.#tasks.abort(id, context);
  }
  waitForTask(id, context) {
    this.#tasks.resume();
    return this.#tasks.waitForTask(id, context);
  }
  waitForIdle(context) {
    this.#tasks.resume();
    return this.#tasks.waitForIdle(void 0, context);
  }
  /** Sum every conversation's committed `pi.usage`. Each document is read at its own point; totals only grow. */
  async usage(context) {
    const conversations = await this.readOnLine(() => scanAll((cursor) => this.#storage.scanConversations({}, SCAN_PAGE_SIZE5, cursor, context)));
    const total = UsageDoc.definition.initial();
    for (const { id } of conversations) {
      const state2 = await this.snapshot(UsageDoc, id, context);
      if (state2 !== void 0)
        addUsageState(total, state2);
    }
    return total;
  }
  taskGraph(context) {
    return this.#taskGraph.state(context);
  }
  watchTaskGraph(context) {
    return this.#taskGraph.watch(context);
  }
  root(context, options) {
    return this.#create({ kind: "root" }, options ?? {}, context);
  }
  async conversation(id, context) {
    this.#assertOpen();
    const record = await this.readOnLine(() => this.#storage.conversation(id, context));
    return record === void 0 ? void 0 : new ConversationImpl(record.id, this.#host);
  }
  createConversation(options, context) {
    return this.#create({ kind: "independent", ownership: options.ownership }, options, context);
  }
  close(context) {
    this.#closed = true;
    return super.close(context);
  }
  /** Join task invocations after admission is sealed and before Storage closes; writes no task outcome. */
  beforeClose() {
    return this.#tasks.join();
  }
  async #create(target, options, context) {
    this.#assertOpen();
    const id = await this.commitWith(async (tx) => {
      if (target.kind === "root" && await tx.conversation(ROOT_CONVERSATION_ID) !== void 0) {
        return ROOT_CONVERSATION_ID;
      }
      const record = target.kind === "root" ? await tx.createRootConversation() : target.kind === "fork" ? await tx.forkConversation(target.parentId, target.at, { ownership: target.ownership }) : await tx.createConversation({ ownership: target.ownership });
      if (options.agent !== void 0)
        await configure(tx, record.id, options.agent);
      if (options.init !== void 0)
        await options.init(tx, record.id);
      return record.id;
    }, context);
    return new ConversationImpl(id, this.#host);
  }
  /**
   * The built-in creation hook, in every commit that creates or forks a conversation: empty `pi.live`, `pi.inbox`, and
   * `pi.usage`, a fresh `pi.provider`, the conversation's `pi.agent` (see `createAgent()`), then
   * `HarnessOptions.conversationCreated`.
   */
  async conversationCreated(tx, record) {
    await tx.doc(LiveDoc, record.id);
    await tx.doc(InboxDoc, record.id);
    await tx.doc(UsageDoc, record.id);
    await tx.doc(ProviderDoc, record.id);
    await createAgent(tx, record);
    await this.#options.conversationCreated?.(tx, record);
  }
  #assertOpen() {
    if (this.#closed)
      throw new Error("Harness is closed");
  }
};
function boundConversation(id, binding, submissions, tasks) {
  const bind = (context) => withAbortSignal(binding.signal, context);
  const bound = (operation) => {
    return async (context) => {
      binding.check();
      return operation(bind(context));
    };
  };
  return {
    id,
    submit: async (draft, context) => {
      binding.check();
      const submission = await submissions.submit(id, draft, bind(context));
      return {
        id: submission.id,
        status: bound((callContext) => submission.status(callContext)),
        wait: bound((callContext) => submission.wait(callContext)),
        abort: bound((callContext) => submission.abort(callContext))
      };
    },
    abort: async (context, options) => {
      binding.check();
      return tasks.abortConversation(id, options?.background === true, bind(context));
    },
    waitForIdle: bound((callContext) => tasks.waitForIdle(id, callContext))
  };
}
var Harness = {
  /** Open a Harness over storage. The registry may keep changing while the Harness runs. */
  async open(storage, options, context) {
    context.abortSignal?.throwIfAborted();
    const snapshot = options.registry.snapshot();
    const missing = BUILTIN_TASKS.filter((task) => snapshot.task(task.definition.name) === void 0);
    if (missing.length > 0) {
      const names3 = missing.map((task) => task.definition.name).join(", ");
      throw new Error(`Registry lacks built-in tasks ${names3}; create it with createRegistry()`);
    }
    const harness = new HarnessImpl(storage, options, context);
    try {
      await harness.openTasks(context);
    } catch (error) {
      await harness.close(withoutAbortSignal(context)).catch((closeError) => options.onReport?.(closeError));
      throw error;
    }
    return harness;
  }
};

// src/errors.ts
var STATUS = {
  unauthorized: 401,
  not_found: 404,
  invalid: 400,
  busy: 409,
  conflict: 409,
  ambiguous: 409,
  unavailable: 503,
  internal: 500,
  offline: 503
};
var ApiFault = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.status = STATUS[code];
  }
  code;
  status;
};
var invalid2 = (message) => new ApiFault("invalid", message);
var notFound = (message) => new ApiFault("not_found", message);

// src/proactive-harness.ts
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync as mkdirSync2, mkdtempSync, readFileSync as readFileSync2, rmSync, copyFileSync } from "node:fs";
import { tmpdir as tmpdir2 } from "node:os";
import { dirname as dirname4, join as join2, resolve as resolve3 } from "node:path";

// node_modules/typebox/build/typebox.mjs
var typebox_exports = {};
__export(typebox_exports, {
  Any: () => Any,
  Array: () => _Array_,
  BigInt: () => BigInt2,
  Boolean: () => Boolean2,
  Call: () => Call2,
  Capitalize: () => Capitalize,
  Codec: () => Codec,
  Conditional: () => Conditional,
  Constructor: () => Constructor,
  ConstructorParameters: () => ConstructorParameters,
  Cyclic: () => Cyclic,
  Decode: () => Decode2,
  DecodeBuilder: () => DecodeBuilder,
  Dependent: () => Dependent,
  Encode: () => Encode2,
  EncodeBuilder: () => EncodeBuilder,
  Enum: () => Enum,
  Evaluate: () => Evaluate2,
  Exclude: () => Exclude,
  Extends: () => Extends,
  ExtendsResult: () => result_exports,
  Extract: () => Extract,
  Function: () => _Function_,
  Generic: () => Generic,
  Identifier: () => Identifier,
  Immutable: () => Immutable,
  Index: () => Index,
  Infer: () => Infer,
  InstanceType: () => InstanceType,
  Instantiate: () => Instantiate,
  Integer: () => Integer,
  Interface: () => Interface,
  Intersect: () => Intersect,
  IsAny: () => IsAny,
  IsArray: () => IsArray3,
  IsBigInt: () => IsBigInt3,
  IsBoolean: () => IsBoolean4,
  IsCall: () => IsCall,
  IsCodec: () => IsCodec,
  IsConstructor: () => IsConstructor3,
  IsCyclic: () => IsCyclic,
  IsDependent: () => IsDependent,
  IsEnum: () => IsEnum2,
  IsEnumValue: () => IsEnumValue,
  IsFunction: () => IsFunction3,
  IsGeneric: () => IsGeneric,
  IsIdentifier: () => IsIdentifier2,
  IsImmutable: () => IsImmutable,
  IsInfer: () => IsInfer,
  IsInteger: () => IsInteger3,
  IsIntersect: () => IsIntersect,
  IsKind: () => IsKind,
  IsLiteral: () => IsLiteral,
  IsNever: () => IsNever,
  IsNull: () => IsNull3,
  IsNumber: () => IsNumber4,
  IsObject: () => IsObject3,
  IsOptional: () => IsOptional,
  IsParameter: () => IsParameter,
  IsReadonly: () => IsReadonly,
  IsRecord: () => IsRecord,
  IsRef: () => IsRef2,
  IsRefine: () => IsRefine2,
  IsRest: () => IsRest,
  IsSchema: () => IsSchema2,
  IsString: () => IsString4,
  IsSymbol: () => IsSymbol3,
  IsTemplateLiteral: () => IsTemplateLiteral,
  IsThis: () => IsThis,
  IsTuple: () => IsTuple,
  IsUndefined: () => IsUndefined3,
  IsUnion: () => IsUnion,
  IsUnknown: () => IsUnknown,
  IsUnsafe: () => IsUnsafe,
  IsVoid: () => IsVoid,
  KeyOf: () => KeyOf2,
  Literal: () => Literal,
  Lowercase: () => Lowercase,
  Mapped: () => Mapped,
  Module: () => Module2,
  Never: () => Never,
  NonNullable: () => NonNullable,
  Null: () => Null,
  Number: () => Number2,
  Object: () => _Object_,
  Omit: () => Omit,
  Optional: () => Optional,
  Parameter: () => Parameter,
  Parameters: () => Parameters,
  Partial: () => Partial,
  Pick: () => Pick,
  Readonly: () => Readonly,
  ReadonlyObject: () => ReadonlyObject,
  ReadonlyType: () => ReadonlyType,
  Record: () => Record,
  RecordKey: () => RecordKey,
  RecordPattern: () => RecordPattern,
  RecordValue: () => RecordValue,
  Ref: () => Ref2,
  Refine: () => Refine,
  Required: () => Required,
  Rest: () => Rest,
  ReturnType: () => ReturnType,
  Script: () => Script2,
  String: () => String2,
  Symbol: () => Symbol2,
  TemplateLiteral: () => TemplateLiteral2,
  This: () => This,
  Tuple: () => Tuple,
  Uncapitalize: () => Uncapitalize,
  Undefined: () => Undefined,
  Union: () => Union,
  Unknown: () => Unknown,
  Unsafe: () => Unsafe,
  Uppercase: () => Uppercase,
  Void: () => Void,
  With: () => With2
});

// node_modules/@earendil-works/pi-durable/dist/storage/sqlite/node.js
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

// node_modules/@earendil-works/pi-durable/dist/storage/sqlite/migrations.js
var INITIAL_SCHEMA = [
  `CREATE TABLE durable_metadata (
		singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
		next_id TEXT NOT NULL,
		next_seq INTEGER NOT NULL
	) STRICT`,
  `INSERT INTO durable_metadata (singleton, next_id, next_seq) VALUES (1, '2', 1)`,
  `CREATE TABLE record_ids (
		id INTEGER PRIMARY KEY,
		record_type TEXT NOT NULL CHECK (record_type IN ('conversation', 'entry', 'task', 'submission', 'document'))
	) STRICT`,
  `CREATE TABLE conversations (
		id INTEGER PRIMARY KEY,
		owner_conversation_id INTEGER,
		owner_task_id INTEGER,
		record TEXT NOT NULL CHECK (json_valid(record))
	) STRICT`,
  "CREATE INDEX conversations_by_owner_conversation ON conversations (owner_conversation_id, id)",
  "CREATE INDEX conversations_by_owner_task ON conversations (owner_task_id, id)",
  `CREATE TABLE entries (
		id INTEGER PRIMARY KEY,
		conversation_id INTEGER NOT NULL,
		head INTEGER,
		commit_seq INTEGER NOT NULL,
		record TEXT NOT NULL CHECK (json_valid(record))
	) STRICT`,
  "CREATE INDEX entries_by_conversation ON entries (conversation_id, id DESC)",
  "CREATE INDEX entry_heads_by_conversation ON entries (conversation_id, id DESC) WHERE head IS NOT NULL",
  `CREATE TABLE tasks (
		id INTEGER PRIMARY KEY,
		conversation_id INTEGER NOT NULL,
		kind TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'waiting', 'completing', 'terminal')),
		abort_requested INTEGER NOT NULL CHECK (abort_requested IN (0, 1)),
		background INTEGER NOT NULL CHECK (background IN (0, 1)),
		record TEXT NOT NULL CHECK (json_valid(record))
	) STRICT`,
  "CREATE INDEX tasks_by_status ON tasks (status, id)",
  "CREATE INDEX tasks_by_conversation ON tasks (conversation_id, id)",
  "CREATE INDEX tasks_by_kind ON tasks (kind, id)",
  "CREATE INDEX tasks_by_abort_requested ON tasks (abort_requested, id)",
  "CREATE INDEX tasks_by_background ON tasks (background, id)",
  `CREATE TABLE submissions (
		id INTEGER PRIMARY KEY,
		conversation_id INTEGER NOT NULL,
		request_id TEXT,
		status TEXT NOT NULL CHECK (status IN ('queued', 'placed', 'done', 'unanswered')),
		record TEXT NOT NULL CHECK (json_valid(record))
	) STRICT`,
  "CREATE INDEX submissions_by_request ON submissions (conversation_id, request_id)",
  "CREATE INDEX submissions_by_conversation ON submissions (conversation_id, id)",
  "CREATE INDEX submissions_by_status ON submissions (status, id)",
  `CREATE TABLE documents (
		id INTEGER PRIMARY KEY,
		kind TEXT NOT NULL,
		family INTEGER NOT NULL CHECK (family IN (0, 1)),
		key_value TEXT NOT NULL,
		scope_kind TEXT NOT NULL CHECK (scope_kind IN ('session', 'conversation', 'task')),
		owner_id INTEGER NOT NULL,
		created_at INTEGER NOT NULL,
		retired_at INTEGER,
		record TEXT NOT NULL CHECK (json_valid(record))
	) STRICT`,
  `CREATE INDEX documents_by_address
		ON documents (kind, scope_kind, owner_id, family, key_value, created_at DESC, retired_at)`,
  "CREATE INDEX documents_by_scope ON documents (scope_kind, owner_id, id)",
  "CREATE INDEX documents_by_scope_kind ON documents (scope_kind, owner_id, kind, id)",
  `CREATE TABLE document_revisions (
		document_id INTEGER NOT NULL,
		seq INTEGER NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('base', 'delta')),
		version INTEGER NOT NULL,
		content TEXT NOT NULL CHECK (json_valid(content)),
		PRIMARY KEY (document_id, seq)
	) STRICT`,
  "CREATE INDEX document_revisions_by_kind ON document_revisions (document_id, kind, seq DESC)"
];
var SQLITE_MIGRATIONS = [{ version: 1, statements: INITIAL_SCHEMA }];
var CURRENT_SQLITE_SCHEMA_VERSION = SQLITE_MIGRATIONS.at(-1)?.version ?? 0;
async function applySqliteMigrations(database, migrations = SQLITE_MIGRATIONS) {
  for (let index3 = 0; index3 < migrations.length; index3++) {
    if (migrations[index3]?.version !== index3 + 1) {
      throw new Error("Durable SQLite migrations must have contiguous versions starting at 1");
    }
  }
  await database.transaction(async (transaction) => {
    await transaction.exec(`CREATE TABLE IF NOT EXISTS durable_schema (
			singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
			version INTEGER NOT NULL CHECK (version >= 0)
		) STRICT`);
    await transaction.run("INSERT OR IGNORE INTO durable_schema (singleton, version) VALUES (1, 0)");
    const row = await transaction.get("SELECT version FROM durable_schema WHERE singleton = 1");
    if (row === void 0)
      throw new Error("Durable SQLite schema metadata is missing");
    const currentVersion = migrations.at(-1)?.version ?? 0;
    if (row.version > currentVersion) {
      throw new Error(`Durable SQLite schema version ${row.version} is newer than supported version ${currentVersion}`);
    }
    for (const migration of migrations) {
      if (migration.version <= row.version)
        continue;
      for (const statement of migration.statements)
        await transaction.exec(statement);
      await transaction.run("UPDATE durable_schema SET version = ? WHERE singleton = 1", migration.version);
    }
  });
}

// node_modules/@earendil-works/pi-durable/dist/storage/sqlite/storage.js
var parseJson = (value) => JSON.parse(value);
var encodeJson = (value) => JSON.stringify(value);
var encodeIndexedString = (value) => JSON.stringify(value);
var cursorId = (cursor) => {
  const after = cursor?.after;
  if (after === void 0)
    return void 0;
  if (typeof after !== "number" || !Number.isSafeInteger(after))
    throw new TypeError("Invalid storage cursor");
  return idFromNumber(after);
};
var page = (values, limit) => {
  const items = values.slice(0, limit);
  if (values.length <= limit)
    return { items };
  return { items, next: { after: items.at(-1).id } };
};
var scopeColumns = (scope) => {
  switch (scope.kind) {
    case "session":
      return { scopeKind: "session", ownerId: 0 };
    case "conversation":
      return { scopeKind: "conversation", ownerId: scope.conversationId };
    case "task":
      return { scopeKind: "task", ownerId: scope.taskId };
  }
};
var addressParts = (address) => {
  const scope = scopeColumns(address.scope);
  return {
    kind: encodeIndexedString(address.kind),
    ...scope,
    family: address.key === void 0 ? 0 : 1,
    keyValue: encodeIndexedString(address.key ?? "")
  };
};
var addressKey = (address) => {
  const parts = addressParts(address);
  return JSON.stringify([parts.kind, parts.scopeKind, parts.ownerId, parts.family, parts.keyValue]);
};
var isAliveAt = (record, at) => {
  if (at === "current")
    return record.retiredAt === void 0;
  return record.createdAt <= at && (record.retiredAt === void 0 || at < record.retiredAt);
};
var isCurrentOnly = (record) => record.scope.kind !== "conversation" || record.history === "latest";
var writeId = (write) => {
  switch (write.type) {
    case "conversation":
    case "entry":
    case "task":
    case "submission":
      return write.value.id;
    case "document.create":
    case "document.copy":
      return write.record.id;
    case "document.change":
    case "document.retire":
      return void 0;
  }
};
var SqliteStorage = class _SqliteStorage {
  db;
  nextId;
  closed = false;
  closing;
  admittedReads = 0;
  readsDrained;
  constructor(db, nextId) {
    this.db = db;
    this.nextId = nextId;
  }
  /** Initialize storage over an owned SQLite database facade. */
  static async open(db) {
    try {
      await applySqliteMigrations(db);
      const metadata = await db.get("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1");
      if (metadata === void 0)
        throw new Error("Durable SQLite metadata is missing");
      return new _SqliteStorage(db, Number(metadata.next_id));
    } catch (error) {
      try {
        await db.close();
      } catch {
      }
      throw error;
    }
  }
  async commit(writes, _context) {
    this.assertOpen();
    const documentActions = this.prepareDocumentActions(writes);
    const candidateNextId = this.candidateNextId(writes);
    const seq = await this.db.transaction(async (transaction) => {
      const metadata = await transaction.get("SELECT next_id, next_seq FROM durable_metadata WHERE singleton = 1");
      if (metadata === void 0)
        throw new Error("Durable SQLite metadata is missing");
      const committedSeq = seqFromNumber(metadata.next_seq);
      await this.checkGlobalIds(transaction, writes);
      await this.checkDocumentActions(transaction, documentActions);
      for (const write of writes)
        await this.applyTableWrite(transaction, write, committedSeq);
      await this.applyDocumentActions(transaction, documentActions, committedSeq);
      await transaction.run("UPDATE durable_metadata SET next_id = ?, next_seq = ? WHERE singleton = 1", String(Math.max(Number(metadata.next_id), candidateNextId)), committedSeq + 1);
      return committedSeq;
    });
    this.nextId = Math.max(this.nextId, candidateNextId);
    return seq;
  }
  async mintId() {
    this.assertOpen();
    if (!Number.isSafeInteger(this.nextId))
      throw new Error("ID space is exhausted");
    return idFromNumber(this.nextId++);
  }
  async conversation(id, _context) {
    this.assertOpen();
    const row = await this.db.get("SELECT record FROM conversations WHERE id = ?", id);
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async scanConversations(query, limit, cursor, _context) {
    this.assertOpen();
    const clauses = ["id > ?"];
    const params = [cursorId(cursor) ?? -1];
    if (query.ownerConversationId !== void 0) {
      clauses.push("owner_conversation_id = ?");
      params.push(query.ownerConversationId);
    }
    if (query.ownerTaskId !== void 0) {
      clauses.push("owner_task_id = ?");
      params.push(query.ownerTaskId);
    }
    params.push(limit + 1);
    const rows = await this.db.all(`SELECT record FROM conversations WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`, ...params);
    return page(rows.map((row) => parseJson(row.record)), limit);
  }
  entry(idOrConversationId, idOrContext, context) {
    return this.admitRead(() => this.readEntry(idOrConversationId, idOrContext, context));
  }
  findLatestHeadMarker(conversationId, atOrBeforeEntryId, _context) {
    return this.admitRead(() => this.readLatestHeadMarker(conversationId, atOrBeforeEntryId));
  }
  scanEntries(query, limit, cursor, _context) {
    return this.admitRead(() => this.readEntries(query, limit, cursor));
  }
  async readEntry(idOrConversationId, idOrContext, context) {
    const id = context === void 0 ? idFromNumber(idOrConversationId) : typeof idOrContext === "number" ? idFromNumber(idOrContext) : void 0;
    if (id === void 0)
      throw new TypeError("Storage.entry() requires an entry ID");
    let conversation;
    if (context !== void 0) {
      const conversationId = idFromNumber(idOrConversationId);
      conversation = await this.readConversation(conversationId);
      if (conversation === void 0)
        throw new Error(`Unknown conversation: ${conversationId}`);
    }
    const row = await this.db.get("SELECT record, commit_seq FROM entries WHERE id = ?", id);
    if (row === void 0)
      return void 0;
    const entry = parseJson(row.record);
    if (conversation !== void 0) {
      let upperEntryId = Number.POSITIVE_INFINITY;
      while (conversation.id !== entry.conversationId) {
        if (conversation.parent === void 0)
          return void 0;
        upperEntryId = Math.min(upperEntryId, conversation.parent.at);
        conversation = await this.readConversation(conversation.parent.conversationId);
      }
      if (entry.id > upperEntryId)
        return void 0;
    }
    return { entry, commitSeq: seqFromNumber(row.commit_seq) };
  }
  async readLatestHeadMarker(conversationId, atOrBeforeEntryId) {
    let conversation = await this.readConversation(conversationId);
    if (conversation === void 0)
      throw new Error(`Unknown conversation: ${conversationId}`);
    let upper = atOrBeforeEntryId;
    while (true) {
      const row = upper === void 0 ? await this.db.get("SELECT record FROM entries WHERE conversation_id = ? AND head IS NOT NULL ORDER BY id DESC LIMIT 1", conversation.id) : await this.db.get("SELECT record FROM entries WHERE conversation_id = ? AND head IS NOT NULL AND id <= ? ORDER BY id DESC LIMIT 1", conversation.id, upper);
      if (row !== void 0)
        return parseJson(row.record);
      if (conversation.parent === void 0)
        return void 0;
      upper = upper === void 0 ? conversation.parent.at : Math.min(upper, conversation.parent.at);
      conversation = await this.readConversation(conversation.parent.conversationId);
    }
  }
  async readEntries(query, limit, cursor) {
    let conversation = await this.readConversation(query.conversationId);
    if (conversation === void 0)
      throw new Error(`Unknown conversation: ${query.conversationId}`);
    const after = cursorId(cursor);
    let upper = query.maxEntryId;
    if (after !== void 0)
      upper = Math.min(upper ?? Number.MAX_SAFE_INTEGER, after - 1);
    const values = [];
    while (true) {
      const clauses = ["conversation_id = ?"];
      const params = [conversation.id];
      if (query.minEntryId !== void 0) {
        clauses.push("id >= ?");
        params.push(query.minEntryId);
      }
      if (upper !== void 0) {
        clauses.push("id <= ?");
        params.push(upper);
      }
      params.push(limit + 1 - values.length);
      const rows = await this.db.all(`SELECT record FROM entries WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`, ...params);
      values.push(...rows.map((row) => parseJson(row.record)));
      if (values.length > limit || conversation.parent === void 0)
        break;
      upper = upper === void 0 ? conversation.parent.at : Math.min(upper, conversation.parent.at);
      if (query.minEntryId !== void 0 && upper < query.minEntryId)
        break;
      conversation = await this.readConversation(conversation.parent.conversationId);
    }
    return page(values, limit);
  }
  async task(id, _context) {
    this.assertOpen();
    const row = await this.db.get("SELECT record FROM tasks WHERE id = ?", id);
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async scanTasks(query, limit, cursor, _context) {
    this.assertOpen();
    const clauses = ["id > ?"];
    const params = [cursorId(cursor) ?? -1];
    if (query.conversationId !== void 0) {
      clauses.push("conversation_id = ?");
      params.push(query.conversationId);
    }
    if (query.kind !== void 0) {
      clauses.push("kind = ?");
      params.push(encodeIndexedString(query.kind));
    }
    if (query.status !== void 0) {
      clauses.push("status = ?");
      params.push(query.status);
    }
    if (query.abortRequested !== void 0) {
      clauses.push("abort_requested = ?");
      params.push(query.abortRequested ? 1 : 0);
    }
    if (query.background !== void 0) {
      clauses.push("background = ?");
      params.push(query.background ? 1 : 0);
    }
    params.push(limit + 1);
    const rows = await this.db.all(`SELECT record FROM tasks WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`, ...params);
    return page(rows.map((row) => parseJson(row.record)), limit);
  }
  async submission(id, _context) {
    this.assertOpen();
    const row = await this.db.get("SELECT record FROM submissions WHERE id = ?", id);
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async scanSubmissions(query, limit, cursor, _context) {
    this.assertOpen();
    const clauses = ["id > ?"];
    const params = [cursorId(cursor) ?? -1];
    if (query.conversationId !== void 0) {
      clauses.push("conversation_id = ?");
      params.push(query.conversationId);
    }
    if (query.status !== void 0) {
      clauses.push("status = ?");
      params.push(query.status);
    }
    params.push(limit + 1);
    const rows = await this.db.all(`SELECT record FROM submissions WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`, ...params);
    return page(rows.map((row) => parseJson(row.record)), limit);
  }
  async submissionByRequest(conversationId, requestId, _context) {
    this.assertOpen();
    const row = await this.db.get("SELECT record FROM submissions WHERE conversation_id = ? AND request_id = ?", conversationId, encodeIndexedString(requestId));
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async findDocument(address, at, _context) {
    this.assertOpen();
    const parts = addressParts(address);
    const sql = at === "current" ? `SELECT record FROM documents
					WHERE kind = ? AND scope_kind = ? AND owner_id = ? AND family = ? AND key_value = ?
					AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1` : `SELECT record FROM documents
					WHERE kind = ? AND scope_kind = ? AND owner_id = ? AND family = ? AND key_value = ?
					AND created_at <= ? AND (retired_at IS NULL OR retired_at > ?)
					ORDER BY created_at DESC LIMIT 1`;
    const params = [parts.kind, parts.scopeKind, parts.ownerId, parts.family, parts.keyValue];
    if (at !== "current")
      params.push(at, at);
    const row = await this.db.get(sql, ...params);
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async document(id, at, _context) {
    this.assertOpen();
    return this.db.transaction((transaction) => this.materializeDocument(transaction, id, at));
  }
  async scanDocuments(query, limit, cursor, _context) {
    this.assertOpen();
    const scope = scopeColumns(query.scope);
    const clauses = ["scope_kind = ?", "owner_id = ?", "id > ?"];
    const params = [scope.scopeKind, scope.ownerId, cursorId(cursor) ?? -1];
    if (query.kind !== void 0) {
      clauses.push("kind = ?");
      params.push(encodeIndexedString(query.kind));
    }
    if (query.at === "current") {
      clauses.push("retired_at IS NULL");
    } else {
      clauses.push("created_at <= ?", "(retired_at IS NULL OR retired_at > ?)");
      params.push(query.at, query.at);
    }
    params.push(limit + 1);
    const rows = await this.db.all(`SELECT record FROM documents WHERE ${clauses.join(" AND ")} ORDER BY id LIMIT ?`, ...params);
    return page(rows.map((row) => parseJson(row.record)), limit);
  }
  close(_context) {
    if (this.closing === void 0) {
      this.closed = true;
      this.closing = this.closeDatabase();
    }
    return this.closing;
  }
  async closeDatabase() {
    if (this.admittedReads > 0) {
      await new Promise((resolve5) => {
        this.readsDrained = resolve5;
      });
    }
    await this.db.close();
  }
  /**
   * Run a read that issues several queries. Close waits for admitted reads, so their later queries never reach a
   * closed database. Single-query reads and transactions are already ordered before close by the database.
   */
  async admitRead(read2) {
    this.assertOpen();
    this.admittedReads++;
    try {
      return await read2();
    } finally {
      if (--this.admittedReads === 0)
        this.readsDrained?.();
    }
  }
  async readConversation(id) {
    const row = await this.db.get("SELECT record FROM conversations WHERE id = ?", id);
    return row === void 0 ? void 0 : parseJson(row.record);
  }
  async materializeDocument(executor, id, at) {
    const row = await executor.get("SELECT record FROM documents WHERE id = ?", id);
    if (row === void 0)
      return void 0;
    const record = parseJson(row.record);
    if (at !== "current" && isCurrentOnly(record)) {
      throw new Error(`Document ${id} does not retain historical content`);
    }
    if (!isAliveAt(record, at))
      return void 0;
    const upper = at === "current" ? Number.MAX_SAFE_INTEGER : at;
    const base = await executor.get(`SELECT seq, kind, version, content FROM document_revisions
				WHERE document_id = ? AND kind = 'base' AND seq <= ? ORDER BY seq DESC LIMIT 1`, id, upper);
    if (base === void 0)
      throw new Error(`Document ${id} is missing a required base`);
    let value = parseJson(base.content);
    const tail = await executor.all(`SELECT seq, kind, version, content FROM document_revisions
				WHERE document_id = ? AND seq > ? AND seq <= ? ORDER BY seq`, id, base.seq, upper);
    for (const revision of tail) {
      if (revision.kind !== "delta" || revision.version !== base.version) {
        throw new Error(`Document ${id} crosses a stored version boundary without a base`);
      }
      value = apply(value, parseJson(revision.content));
    }
    return { record, version: base.version, value, deltasSinceBase: tail.length };
  }
  candidateNextId(writes) {
    let nextId = this.nextId;
    for (const write of writes) {
      const id = writeId(write);
      if (id !== void 0)
        nextId = Math.max(nextId, id + 1);
    }
    return nextId;
  }
  async checkGlobalIds(executor, writes) {
    const claimed = /* @__PURE__ */ new Map();
    for (const write of writes) {
      if (write.type === "document.change" || write.type === "document.retire")
        continue;
      const document = write.type === "document.create" || write.type === "document.copy";
      const table = document ? "document" : write.type;
      const id = document ? write.record.id : write.value.id;
      const existing = (await executor.get("SELECT record_type FROM record_ids WHERE id = ?", id))?.record_type;
      const earlier = claimed.get(id);
      if (table === "conversation" || table === "entry" || table === "document") {
        if (existing !== void 0)
          throw new Error(`ID ${id} already belongs to ${existing}`);
        if (earlier !== void 0)
          throw new Error(`ID ${id} is written more than once`);
      } else {
        if (existing !== void 0 && existing !== table)
          throw new Error(`ID ${id} already belongs to ${existing}`);
        if (earlier !== void 0 && earlier !== table)
          throw new Error(`ID ${id} is written as two record types`);
      }
      claimed.set(id, table);
    }
  }
  prepareDocumentActions(writes) {
    const actions = /* @__PURE__ */ new Map();
    for (const write of writes) {
      if (write.type !== "document.create" && write.type !== "document.copy" && write.type !== "document.change" && write.type !== "document.retire") {
        continue;
      }
      const id = write.type === "document.create" || write.type === "document.copy" ? write.record.id : write.id;
      let action = actions.get(id);
      if (action === void 0) {
        action = { retire: false };
        actions.set(id, action);
      }
      switch (write.type) {
        case "document.create":
          if (action.create !== void 0 || action.content !== void 0 || action.copy !== void 0) {
            throw new Error(`Document ${id} has more than one content command`);
          }
          action.create = write.record;
          action.content = write.content;
          break;
        case "document.copy":
          if (action.create !== void 0 || action.content !== void 0 || action.copy !== void 0) {
            throw new Error(`Document ${id} has more than one content command`);
          }
          action.create = write.record;
          action.copy = write.source;
          break;
        case "document.change":
          if (action.content !== void 0 || action.copy !== void 0) {
            throw new Error(`Document ${id} has more than one content command`);
          }
          action.content = write.content;
          break;
        case "document.retire":
          if (action.retire)
            throw new Error(`Document ${id} is retired more than once`);
          action.retire = true;
          break;
      }
    }
    return actions;
  }
  async checkDocumentActions(executor, actions) {
    const liveCounts = /* @__PURE__ */ new Map();
    for (const [id, action] of actions) {
      if (action.copy !== void 0 && actions.has(action.copy.id)) {
        throw new StorageRejected(`Document copy ${id} source is changed in the copy batch`);
      }
      const row = await executor.get("SELECT record FROM documents WHERE id = ?", id);
      const existing = row === void 0 ? void 0 : parseJson(row.record);
      if (action.create === void 0 && existing === void 0)
        throw new Error(`Unknown document: ${id}`);
      if (action.create !== void 0 && existing !== void 0)
        throw new Error(`Document ${id} already exists`);
      if (existing?.retiredAt !== void 0)
        throw new Error(`Document ${id} is retired`);
      if (action.content?.kind === "delta") {
        const previous = await executor.get("SELECT version FROM document_revisions WHERE document_id = ? ORDER BY seq DESC LIMIT 1", id);
        if (previous === void 0)
          throw new Error(`Document ${id} delta has no base`);
        if (previous.version !== action.content.version) {
          throw new Error(`Document ${id} version transition requires a base`);
        }
      }
      const record = action.create ?? existing;
      const key = addressKey(record);
      let live = liveCounts.get(key);
      if (live === void 0)
        live = await this.currentDocumentId(executor, record) === void 0 ? 0 : 1;
      if (action.retire && existing !== void 0)
        live--;
      if (action.create !== void 0 && !action.retire)
        live++;
      liveCounts.set(key, live);
    }
    for (const live of liveCounts.values()) {
      if (live > 1)
        throw new Error("Document address already has a current incarnation");
    }
  }
  async currentDocumentId(executor, address) {
    const parts = addressParts(address);
    const id = (await executor.get(`SELECT id FROM documents
				WHERE kind = ? AND scope_kind = ? AND owner_id = ? AND family = ? AND key_value = ? AND retired_at IS NULL
				LIMIT 1`, parts.kind, parts.scopeKind, parts.ownerId, parts.family, parts.keyValue))?.id;
    return id === void 0 ? void 0 : idFromNumber(id);
  }
  async applyTableWrite(executor, write, seq) {
    switch (write.type) {
      case "conversation":
        await this.claimId(executor, write.value.id, "conversation");
        await executor.run("INSERT INTO conversations (id, owner_conversation_id, owner_task_id, record) VALUES (?, ?, ?, ?)", write.value.id, write.value.owner?.conversationId ?? null, write.value.owner?.taskId ?? null, encodeJson(write.value));
        break;
      case "entry":
        await this.claimId(executor, write.value.id, "entry");
        await executor.run("INSERT INTO entries (id, conversation_id, head, commit_seq, record) VALUES (?, ?, ?, ?, ?)", write.value.id, write.value.conversationId, write.value.head ?? null, seq, encodeJson(write.value));
        break;
      case "task":
        await this.claimId(executor, write.value.id, "task");
        await executor.run(`INSERT INTO tasks (id, conversation_id, kind, status, abort_requested, background, record)
						VALUES (?, ?, ?, ?, ?, ?, ?)
						ON CONFLICT(id) DO UPDATE SET conversation_id = excluded.conversation_id, kind = excluded.kind,
						status = excluded.status, abort_requested = excluded.abort_requested,
						background = excluded.background, record = excluded.record`, write.value.id, write.value.conversationId, encodeIndexedString(write.value.kind), write.value.state.status, write.value.abortRequested ? 1 : 0, write.value.background ? 1 : 0, encodeJson(write.value));
        break;
      case "submission":
        await this.claimId(executor, write.value.id, "submission");
        await executor.run(`INSERT INTO submissions (id, conversation_id, request_id, status, record) VALUES (?, ?, ?, ?, ?)
						ON CONFLICT(id) DO UPDATE SET conversation_id = excluded.conversation_id,
						request_id = excluded.request_id, status = excluded.status, record = excluded.record`, write.value.id, write.value.conversationId, write.value.requestId === void 0 ? null : encodeIndexedString(write.value.requestId), write.value.status, encodeJson(write.value));
        break;
      case "document.create":
      case "document.copy":
      case "document.change":
      case "document.retire":
        break;
    }
  }
  async claimId(executor, id, table) {
    await executor.run("INSERT OR IGNORE INTO record_ids (id, record_type) VALUES (?, ?)", id, table);
  }
  async applyDocumentActions(executor, actions, seq) {
    for (const [id, action] of actions) {
      let content = action.content;
      if (action.copy !== void 0) {
        try {
          const stored = await this.materializeDocument(executor, action.copy.id, action.copy.at);
          if (stored === void 0)
            throw new Error(`Fork source document ${action.copy.id} cannot be read`);
          const create = action.create;
          if (stored.record.scope.kind !== "conversation" || create.scope.kind !== "conversation" || stored.record.kind !== create.kind || stored.record.key !== create.key || stored.record.history !== create.history || stored.record.fork !== create.fork) {
            throw new Error(`Fork source document ${action.copy.id} does not match the copied record`);
          }
          content = { kind: "base", version: stored.version, value: stored.value };
        } catch (error) {
          if (error instanceof StorageRejected)
            throw error;
          throw new StorageRejected(`Document copy ${id} was rejected`, { cause: error });
        }
      }
      let record;
      if (action.create !== void 0) {
        record = {
          ...action.create,
          createdAt: seq,
          ...action.retire ? { retiredAt: seq } : {}
        };
        const parts = addressParts(record);
        await this.claimId(executor, id, "document");
        await executor.run(`INSERT INTO documents
						(id, kind, family, key_value, scope_kind, owner_id, created_at, retired_at, record)
						VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, parts.kind, parts.family, parts.keyValue, parts.scopeKind, parts.ownerId, seq, action.retire ? seq : null, encodeJson(record));
      } else {
        const row = await executor.get("SELECT record FROM documents WHERE id = ?", id);
        record = parseJson(row.record);
      }
      if (content !== void 0) {
        if (content.kind === "base" && isCurrentOnly(record)) {
          await executor.run("DELETE FROM document_revisions WHERE document_id = ?", id);
        }
        const encodedContent = content.kind === "base" ? encodeJson(content.value) : encodeJson(content.ops);
        await executor.run("INSERT INTO document_revisions (document_id, seq, kind, version, content) VALUES (?, ?, ?, ?, ?)", id, seq, content.kind, content.version, encodedContent);
      }
      if (action.retire) {
        if (action.create === void 0) {
          record = { ...record, retiredAt: seq };
          await executor.run("UPDATE documents SET retired_at = ?, record = ? WHERE id = ?", seq, encodeJson(record), id);
        }
        if (isCurrentOnly(record)) {
          await executor.run("DELETE FROM document_revisions WHERE document_id = ?", id);
        }
      }
    }
  }
  assertOpen() {
    if (this.closed)
      throw new Error("SqliteStorage is closed");
  }
};

// node_modules/@earendil-works/pi-durable/dist/storage/sqlite/node.js
var DEFAULT_WAL_AUTO_CHECKPOINT_PAGES = 1e3;
var DEFAULT_BUSY_TIMEOUT_MS = 5e3;
var ignore = () => {
};
var SerialOperationQueue = class {
  tail = Promise.resolve();
  pending = 0;
  run(operation) {
    if (this.pending > 0)
      return this.enqueue(operation);
    try {
      return Promise.resolve(operation());
    } catch (error) {
      return Promise.reject(error);
    }
  }
  runAsync(operation) {
    if (this.pending > 0)
      return this.enqueue(operation);
    this.pending++;
    const { promise: barrier, resolve: releaseBarrier } = Promise.withResolvers();
    this.tail = barrier;
    let started;
    try {
      started = operation();
    } catch (error) {
      started = Promise.reject(error);
    }
    return started.finally(() => {
      this.pending--;
      releaseBarrier();
    });
  }
  enqueue(operation) {
    this.pending++;
    return this.release(this.tail.then(operation));
  }
  release(operation) {
    const settled = operation.finally(() => {
      this.pending--;
    });
    this.tail = settled.then(ignore, ignore);
    return settled;
  }
};
var NodeSqliteExecutor = class {
  database;
  statements;
  constructor(database, statements) {
    this.database = database;
    this.statements = statements;
  }
  exec(sql) {
    return this.runOperation(() => {
      this.database.exec(sql);
    });
  }
  run(sql, ...params) {
    return this.runOperation(() => {
      this.statement(sql).run(...params);
    });
  }
  get(sql, ...params) {
    return this.runOperation(() => this.statement(sql).get(...params));
  }
  all(sql, ...params) {
    return this.runOperation(() => this.statement(sql).all(...params));
  }
  statement(sql) {
    let statement = this.statements.get(sql);
    if (statement === void 0) {
      statement = this.database.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }
};
var NodeSqliteTransaction = class extends NodeSqliteExecutor {
  scope;
  constructor(database, statements, scope) {
    super(database, statements);
    this.scope = scope;
  }
  async runOperation(operation) {
    if (!this.scope.active)
      throw new Error("SQLite transaction handle is no longer active");
    return operation();
  }
};
var NodeSqliteDatabase = class extends NodeSqliteExecutor {
  access = new SerialOperationQueue();
  closed = false;
  constructor(database) {
    super(database, /* @__PURE__ */ new Map());
  }
  transaction(callback) {
    return this.access.runAsync(async () => {
      this.database.exec("BEGIN IMMEDIATE");
      const scope = { active: true };
      try {
        const result = await callback(new NodeSqliteTransaction(this.database, this.statements, scope));
        scope.active = false;
        this.database.exec("COMMIT");
        return result;
      } catch (error) {
        scope.active = false;
        try {
          this.database.exec("ROLLBACK");
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], "SQLite transaction failed and rollback failed");
        }
        throw error;
      }
    });
  }
  close() {
    return this.access.run(() => {
      if (this.closed)
        return;
      this.closed = true;
      this.statements.clear();
      try {
        this.database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      } finally {
        this.database.close();
      }
    });
  }
  runOperation(operation) {
    return this.access.run(operation);
  }
};
async function openNodeSqliteDatabase(path, options = {}) {
  const checkpointPages = options.walAutoCheckpointPages ?? DEFAULT_WAL_AUTO_CHECKPOINT_PAGES;
  const timeout = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  if (path !== ":memory:")
    await mkdir(dirname(path), { recursive: true });
  const database = new DatabaseSync(path, { timeout });
  const adapter = new NodeSqliteDatabase(database);
  try {
    await adapter.exec("PRAGMA journal_mode = WAL");
    await adapter.exec("PRAGMA synchronous = NORMAL");
    await adapter.exec(`PRAGMA wal_autocheckpoint = ${checkpointPages}`);
    return adapter;
  } catch (error) {
    try {
      await adapter.close();
    } catch {
    }
    throw error;
  }
}
async function openNodeSqliteStorage(path, options = {}) {
  return SqliteStorage.open(await openNodeSqliteDatabase(path, options));
}

// node_modules/@earendil-works/pi-durable/dist/tools/env.js
function requireEnv(api) {
  if (api.env === void 0)
    throw new Error("No execution environment is configured");
  return api.env;
}

// node_modules/@earendil-works/pi-durable/dist/tools/bash.js
var MAX_TIMEOUT_SECONDS = 2147483647 / 1e3;
var bashSchema = typebox_exports.Object({
  command: typebox_exports.String({ description: "Bash command to execute" }),
  timeout: typebox_exports.Optional(typebox_exports.Number({ description: "Timeout in seconds (optional, no default timeout)" }))
});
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
function createBashTool(options) {
  return defineTool({
    name: "bash",
    description: `Execute a bash command in the current working directory. Returns combined stdout and stderr. Output is truncated to last ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). If truncated, full output is saved to a temp file. Optionally provide a timeout in seconds.`,
    parameters: bashSchema,
    outputLimits: { retain: "tail" },
    async execute(args, api, context) {
      const { command, timeout } = args;
      validateTimeout(timeout);
      const env = requireEnv(api);
      const execution = {
        command: options?.commandPrefix ? `${options.commandPrefix}
${command}` : command,
        cwd: env.cwd,
        env: {},
        inheritEnv: true
      };
      await options?.prepare?.(execution, api, context);
      const result = await env.exec(execution.command, {
        cwd: execution.cwd,
        env: execution.env,
        inheritEnv: execution.inheritEnv,
        ...timeout === void 0 ? {} : { timeout },
        onOutput: (text, _context, info) => api.output(text, info.skipped),
        spill: { afterBytes: DEFAULT_MAX_BYTES, afterLines: DEFAULT_MAX_LINES },
        // An environment may then omit output outside the retained tail and report the omission.
        ...api.outputWindow === void 0 ? {} : { window: api.outputWindow }
      }, context);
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
      if (result.value.exitCode !== 0)
        throw new Error(`Command exited with code ${result.value.exitCode}`);
      return {};
    }
  });
}

// node_modules/diff/libesm/diff/base.js
var Diff2 = class {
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

// node_modules/diff/libesm/diff/line.js
var LineDiff = class extends Diff2 {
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

// node_modules/diff/libesm/patch/create.js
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

// node_modules/@earendil-works/pi-durable/dist/tools/edit-diff.js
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

// node_modules/@earendil-works/pi-durable/dist/env/decode.js
function rangeDecoder() {
  return new TextDecoder("utf-8", { ignoreBOM: true });
}
function startsWithBom(firstBytes) {
  return firstBytes[0] === 239 && firstBytes[1] === 187 && firstBytes[2] === 191;
}
var StreamDecoder = class {
  #decoder = rangeDecoder();
  #started = false;
  /** Text for `bytes`, holding back an incomplete character; without `bytes`, the end of the stream. */
  decode(bytes) {
    const text = bytes === void 0 ? this.#decoder.decode() : this.#decoder.decode(bytes, { stream: true });
    if (this.#started || text === "")
      return text;
    this.#started = true;
    return text.startsWith("\uFEFF") ? text.slice(1) : text;
  }
};

// node_modules/@earendil-works/pi-durable/dist/env/line-scan.js
var NEWLINE2 = 10;
var encoder3 = new TextEncoder();
function decodedBytes(text) {
  return text === "" ? 0 : encoder3.encode(text).length;
}
var LineScanner = class {
  #startLine;
  #endLine;
  #position = 0;
  #newlines = 0;
  #lineStart = 0;
  #start;
  #end;
  #firstLineEnd;
  #lastLineStart;
  #selectedBytes = 0;
  #firstLineBytes = 0;
  #selection;
  #firstLine;
  /** The first bytes, held until it is known whether they are a byte-order mark. */
  #head = [];
  #bom = false;
  /** `startLine` and `endLine` must be non-negative integers with `endLine > startLine`; `endLine` absent: to the end. */
  constructor(startLine, endLine = Number.POSITIVE_INFINITY) {
    if (!Number.isSafeInteger(startLine) || startLine < 0 || !(endLine > startLine)) {
      throw new RangeError("Invalid line range");
    }
    if (endLine !== Number.POSITIVE_INFINITY && !Number.isSafeInteger(endLine))
      throw new RangeError("Invalid line range");
    this.#startLine = startLine;
    this.#endLine = endLine;
    if (startLine === 0)
      this.#begin(0);
  }
  push(chunk) {
    if (this.#head !== void 0) {
      const take = Math.min(3 - this.#head.length, chunk.length);
      this.#head.push(...chunk.subarray(0, take));
      if (this.#head.length < 3)
        return;
      this.#releaseHead();
      chunk = chunk.subarray(take);
    }
    this.#process(chunk);
  }
  #releaseHead() {
    const head = Uint8Array.from(this.#head ?? []);
    this.#head = void 0;
    this.#bom = startsWithBom(head);
    this.#process(head);
  }
  #process(chunk) {
    const base = this.#position;
    let from = 0;
    for (let index3 = chunk.indexOf(NEWLINE2); index3 !== -1; index3 = chunk.indexOf(NEWLINE2, index3 + 1)) {
      this.#feed(chunk, base, from, index3);
      const line = this.#newlines;
      const position = base + index3;
      if (line === this.#startLine)
        this.#endFirstLine(position);
      if (line === this.#endLine - 1)
        this.#endSelection(position);
      this.#feed(chunk, base, index3, index3 + 1);
      from = index3 + 1;
      this.#newlines++;
      this.#lineStart = position + 1;
      if (this.#newlines === this.#startLine)
        this.#begin(this.#lineStart);
      if (this.#newlines === this.#endLine - 1)
        this.#lastLineStart = this.#lineStart;
    }
    this.#feed(chunk, base, from, chunk.length);
    this.#position += chunk.length;
  }
  finish() {
    if (this.#head !== void 0)
      this.#releaseHead();
    const size = this.#position;
    if (this.#start === void 0) {
      return {
        newlines: this.#newlines,
        start: size,
        end: size,
        firstLineEnd: size,
        lastLineStart: size,
        selectedBytes: 0,
        firstLineBytes: 0
      };
    }
    if (this.#firstLineEnd === void 0)
      this.#endFirstLine(size);
    if (this.#end === void 0)
      this.#endSelection(size);
    return {
      newlines: this.#newlines,
      start: this.#start,
      end: this.#end ?? size,
      firstLineEnd: this.#firstLineEnd ?? size,
      // A selection that reaches past the last line ends with the last line.
      lastLineStart: this.#lastLineStart ?? this.#lineStart,
      selectedBytes: this.#selectedBytes,
      firstLineBytes: this.#firstLineBytes
    };
  }
  #begin(start) {
    this.#start = start;
    if (this.#startLine === this.#endLine - 1)
      this.#lastLineStart = start;
    this.#selection = rangeDecoder();
    this.#firstLine = rangeDecoder();
  }
  #endFirstLine(position) {
    this.#firstLineEnd = position;
    if (this.#firstLine !== void 0)
      this.#firstLineBytes += decodedBytes(this.#firstLine.decode());
    this.#firstLine = void 0;
  }
  #endSelection(position) {
    this.#end = position;
    if (this.#selection !== void 0)
      this.#selectedBytes += decodedBytes(this.#selection.decode());
    this.#selection = void 0;
  }
  /** Feed `chunk[from, to)`, which starts at file offset `base`, to the decoders of the ranges still open. */
  #feed(chunk, base, from, to) {
    if (this.#bom && base + from < 3)
      from = Math.min(to, 3 - base);
    if (to <= from)
      return;
    const bytes = chunk.subarray(from, to);
    if (this.#selection !== void 0) {
      this.#selectedBytes += decodedBytes(this.#selection.decode(bytes, { stream: true }));
    }
    if (this.#firstLine !== void 0) {
      this.#firstLineBytes += decodedBytes(this.#firstLine.decode(bytes, { stream: true }));
    }
  }
};

// node_modules/@earendil-works/pi-durable/dist/env/index.js
function ok(value) {
  return { ok: true, value };
}
function err(error) {
  return { ok: false, error };
}
function getOrThrow(result) {
  if (!result.ok)
    throw result.error;
  return result.value;
}
function toError3(error) {
  if (error instanceof Error)
    return error;
  if (typeof error === "string")
    return new Error(error);
  try {
    return new Error(JSON.stringify(error));
  } catch {
    return new Error(String(error));
  }
}
var FileError = class extends Error {
  code;
  path;
  constructor(code, message, path, cause) {
    super(message, cause === void 0 ? void 0 : { cause });
    this.name = "FileError";
    this.code = code;
    this.path = path;
  }
};
var ExecutionError = class extends Error {
  code;
  /** Spill file of a command that timed out or was aborted after its output crossed the spill thresholds. */
  spillPath;
  constructor(code, message, cause) {
    super(message, cause === void 0 ? void 0 : { cause });
    this.name = "ExecutionError";
    this.code = code;
  }
};

// node_modules/@earendil-works/pi-durable/dist/tools/file-mutation-queue.js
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
  const done = new Promise((resolve5) => {
    release = resolve5;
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

// node_modules/@earendil-works/pi-durable/dist/tools/path-utils.js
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

// node_modules/@earendil-works/pi-durable/dist/tools/edit.js
var replaceEditSchema = typebox_exports.Object({
  oldText: typebox_exports.String({
    description: "Exact text for one targeted replacement. It must be unique in the original file and must not overlap with any other edits[].oldText in the same call."
  }),
  newText: typebox_exports.String({ description: "Replacement text for this targeted edit." })
});
var editSchema = typebox_exports.Object({
  path: typebox_exports.String({ description: "Path to the file to edit (relative or absolute)" }),
  edits: typebox_exports.Array(replaceEditSchema, {
    description: "One or more targeted replacements. Each edit is matched against the original file, not incrementally. Do not include overlapping or nested edits. If two changes touch the same block or nearby lines, merge them into one edit instead."
  })
});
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
          content: [{ type: "text", text: `Successfully replaced ${edits.length} block(s) in ${path}.` }],
          details
        };
      }, context);
    }
  });
}

// node_modules/@earendil-works/pi-durable/dist/tools/image.js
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
function readUint32BE(buffer, offset) {
  return (buffer[offset] ?? 0) * 16777216 + ((buffer[offset + 1] ?? 0) << 16) + ((buffer[offset + 2] ?? 0) << 8) + (buffer[offset + 3] ?? 0);
}
function readUint32LE(buffer, offset) {
  return (buffer[offset] ?? 0) + ((buffer[offset + 1] ?? 0) << 8) + ((buffer[offset + 2] ?? 0) << 16) + (buffer[offset + 3] ?? 0) * 16777216;
}
function startsWith(buffer, bytes) {
  if (buffer.length < bytes.length)
    return false;
  return bytes.every((byte, index3) => buffer[index3] === byte);
}
function startsWithAscii(buffer, offset, text) {
  if (buffer.length < offset + text.length)
    return false;
  for (let index3 = 0; index3 < text.length; index3++) {
    if (buffer[offset + index3] !== text.charCodeAt(index3))
      return false;
  }
  return true;
}

// node_modules/@earendil-works/pi-durable/dist/tools/read.js
var readSchema = typebox_exports.Object({
  path: typebox_exports.String({ description: "Path to the file to read (relative or absolute)" }),
  offset: typebox_exports.Optional(typebox_exports.Number({ description: "Line number to start reading from (1-indexed)" })),
  limit: typebox_exports.Optional(typebox_exports.Number({ description: "Maximum number of lines to read" }))
});
var READ_CHUNK = 64 * 1024;
function sliceIndex(value) {
  return Number.isNaN(value) ? 0 : Math.trunc(value);
}
async function readHead(reader, start, end, skipBom, context) {
  const decoder2 = rangeDecoder();
  let text = "";
  let newlines = 0;
  for (let position = skipBom && start === 0 ? 3 : start; position < end; ) {
    const bytes = getOrThrow(await reader.read(position, Math.min(READ_CHUNK, end - position), context));
    if (bytes.length === 0)
      break;
    position += bytes.length;
    const decoded = decoder2.decode(bytes, { stream: true });
    text += decoded;
    for (let index3 = decoded.indexOf("\n"); index3 !== -1; index3 = decoded.indexOf("\n", index3 + 1))
      newlines++;
    if (newlines >= DEFAULT_MAX_LINES || utf8ByteLength(text) > DEFAULT_MAX_BYTES + 1)
      return text;
  }
  return text + decoder2.decode();
}
function createReadTool() {
  return defineTool({
    name: "read",
    description: `Read the contents of a text file. Output is truncated to ${DEFAULT_MAX_LINES} lines or ${DEFAULT_MAX_BYTES / 1024}KB (whichever is hit first). Use offset/limit for large files. When you need the full file, continue with offset until complete.`,
    parameters: readSchema,
    async execute(args, api, context) {
      const { path, offset, limit } = args;
      const env = requireEnv(api);
      const absolutePath = await resolveReadToolPath(env, path, context);
      const reader = getOrThrow(await env.openBinaryReader(absolutePath, void 0, context));
      try {
        for (let attempt = 0; ; attempt++) {
          const before = getOrThrow(await reader.info(context));
          const result = await readText(reader, before, path, offset, limit, context);
          const after = getOrThrow(await reader.info(context));
          if (after.size === before.size && after.mtimeMs === before.mtimeMs)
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
async function readText(reader, info, path, offset, limit, context) {
  const mimeType = await detectSupportedImageMimeTypeOf({
    size: info.size,
    read: async (position, length) => getOrThrow(await reader.read(position, length, context))
  });
  if (mimeType) {
    return {
      content: [],
      isError: true,
      diagnostics: [
        {
          severity: "error",
          code: "unsupported_image",
          message: `${path} is an image (${mimeType}); reading images is not supported`
        }
      ]
    };
  }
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
    content: outputText === "" ? [] : [{ type: "text", text: outputText }],
    ...details === void 0 ? {} : { details },
    diagnostics
  };
}

// node_modules/@earendil-works/pi-durable/dist/tools/write.js
var writeSchema = typebox_exports.Object({
  path: typebox_exports.String({ description: "Path to the file to write (relative or absolute)" }),
  content: typebox_exports.String({ description: "Content to write to the file" })
});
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
        return { content: [{ type: "text", text: `Successfully wrote to ${path}` }] };
      }, context);
    }
  });
}

// node_modules/@earendil-works/pi-durable/dist/tools/index.js
var CodingTools = defineExtension({
  name: "coding-tools",
  tools: [createReadTool(), createWriteTool(), createEditTool(), createBashTool()]
});

// node_modules/@earendil-works/pi-durable/dist/env/node.js
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import { access, appendFile, lstat as lstat2, mkdir as mkdir2, mkdtemp, opendir, open as openFile, readdir as readdir2, readFile as readFile2, realpath, rename, rm, writeFile } from "node:fs/promises";
import { homedir, constants as osConstants, tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";

// node_modules/@earendil-works/pi-durable/dist/env/node-watch.js
import { createHash } from "node:crypto";
import { watch as fsWatch } from "node:fs";
import { lstat, readdir, readFile, stat, statfs } from "node:fs/promises";
import { dirname as dirname2, relative, sep } from "node:path";
var DEBOUNCE_MS = 50;
var FSEVENTS_SETTLE_MS = 500;
var DEFAULT_POLL_MS = 2e3;
var DEFAULT_MAX_DIRECTORIES = 1e4;
var HASH_MAX_BYTES = 256 * 1024;
var HASH_RECENT_MS = 5e3;
var UNRELIABLE_FILE_SYSTEMS = /* @__PURE__ */ new Set([
  26985,
  // NFS
  20859,
  // SMB
  4283649346,
  // CIFS
  4266872130,
  // SMB2
  1702057286,
  // FUSE (sshfs, Android shared storage)
  16914839,
  // 9P (WSL2 Windows drives)
  198183888,
  // Lustre
  1196443219,
  // GPFS
  12805120,
  // Ceph
  1397113167,
  // OpenAFS
  1799439955,
  // kAFS
  1573531125
  // sdcardfs
]);
var BudgetExceeded = class extends Error {
};
function isNodeError(error) {
  return error instanceof Error && "code" in error;
}
function entryOf(stats, hash) {
  const kind = stats.isFile() ? "file" : stats.isDirectory() ? "directory" : stats.isSymbolicLink() ? "symlink" : "other";
  return {
    kind,
    dev: stats.dev,
    ino: stats.ino,
    size: kind === "directory" ? 0 : stats.size,
    mtimeMs: kind === "directory" ? 0 : stats.mtimeMs,
    ...hash === void 0 ? {} : { hash }
  };
}
function sameEntry(a, b) {
  return a.kind === b.kind && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.hash === b.hash;
}
function ancestorsOf(path) {
  const result = [];
  for (let current = dirname2(path); ; current = dirname2(current)) {
    result.push(current);
    if (dirname2(current) === current)
      return result;
  }
}
function isWithin(path, ancestor) {
  return path === ancestor || path.startsWith(ancestor.endsWith(sep) ? ancestor : ancestor + sep);
}
function excluded(target, name) {
  return target.hidden && name.startsWith(".") || target.names.has(name);
}
var NodeFileWatcher = class _NodeFileWatcher {
  #targets;
  #onChange;
  #pollIntervalMs;
  #maxDirectories;
  #watchers = /* @__PURE__ */ new Map();
  #events = /* @__PURE__ */ new Set();
  #mode;
  #snapshot = /* @__PURE__ */ new Map();
  #timer;
  #settleTimer;
  #running;
  #dirty = false;
  #closed = false;
  constructor(targets, onChange, mode, options) {
    this.#targets = targets;
    this.#onChange = onChange;
    this.#mode = mode;
    this.#pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_MS;
    this.#maxDirectories = options.maxDirectories ?? DEFAULT_MAX_DIRECTORIES;
  }
  /** Establish coverage: watchers first, then the snapshot later changes are compared with. */
  static async open(targets, resolvePath3, onChange, options) {
    const resolved = targets.map((target) => ({
      path: resolvePath3(target.path),
      recursive: target.recursive === true,
      hidden: target.exclude?.hidden === true,
      names: new Set(target.exclude?.names ?? [])
    }));
    const mode = options.mode ?? (process.platform === "win32" || await anyUnreliable(resolved.map((target) => target.path)) ? "polling" : "native");
    const watcher = new _NodeFileWatcher(resolved, onChange, mode, options);
    try {
      await watcher.#sync(false);
    } catch (error) {
      watcher.#stop();
      if (error instanceof BudgetExceeded)
        throw new FileError("invalid", error.message);
      throw error;
    }
    watcher.#schedulePoll();
    return watcher;
  }
  get mode() {
    return this.#mode;
  }
  async close(_context) {
    if (this.#closed)
      return;
    this.#stop();
    await this.#running;
  }
  #stop() {
    this.#closed = true;
    clearTimeout(this.#timer);
    this.#timer = void 0;
    clearTimeout(this.#settleTimer);
    this.#settleTimer = void 0;
    for (const watcher of this.#watchers.values())
      watcher.close();
    this.#watchers.clear();
  }
  #deliver(change) {
    if (this.#closed)
      return;
    try {
      this.#onChange(change);
    } catch {
    }
  }
  #schedulePoll() {
    if (this.#closed || this.#mode !== "polling")
      return;
    this.#timer = setTimeout(() => {
      this.#timer = void 0;
      void this.#flush().finally(() => this.#schedulePoll());
    }, this.#pollIntervalMs);
  }
  #scheduleFlush() {
    if (this.#closed || this.#timer !== void 0)
      return;
    this.#timer = setTimeout(() => {
      this.#timer = void 0;
      void this.#flush();
    }, DEBOUNCE_MS);
  }
  #scheduleSettle() {
    if (this.#closed)
      return;
    clearTimeout(this.#settleTimer);
    this.#settleTimer = setTimeout(() => {
      this.#settleTimer = void 0;
      void this.#flush();
    }, FSEVENTS_SETTLE_MS);
  }
  #flush() {
    if (this.#running !== void 0) {
      this.#dirty = true;
      return this.#running;
    }
    this.#running = (async () => {
      try {
        do {
          this.#dirty = false;
          const events = [...this.#events];
          this.#events.clear();
          const changed = await this.#sync(true);
          for (const path of events)
            changed.add(path);
          if (changed.size > 0)
            this.#deliver({ paths: [...changed].sort() });
        } while (this.#dirty && !this.#closed);
      } catch (error) {
        const fileError = error instanceof FileError ? error : new FileError("invalid", error instanceof Error ? error.message : String(error));
        this.#deliver({ error: fileError });
        this.#stop();
      } finally {
        this.#running = void 0;
      }
    })();
    return this.#running;
  }
  /** Rescan, report differences, and install watchers for new directories, rescanning until none are new. */
  async #sync(report) {
    const changed = /* @__PURE__ */ new Set();
    for (let round = 0; round < 10 && !this.#closed; round++) {
      const next = await this.#scan();
      if (report)
        for (const path of this.#diff(this.#snapshot, next))
          changed.add(path);
      this.#snapshot = next;
      if (this.#mode === "polling" || !this.#reconcileWatchers(next))
        break;
      if (process.platform === "darwin")
        this.#scheduleSettle();
      report = true;
    }
    return changed;
  }
  #diff(previous, next) {
    const changed = [];
    for (const [path, entry] of next) {
      const before = previous.get(path);
      if (before === void 0 || !sameEntry(before, entry))
        changed.push(this.#reported(path));
    }
    for (const path of previous.keys())
      if (!next.has(path))
        changed.push(this.#reported(path));
    return changed;
  }
  /** An ancestor that changed identity moved every target below it; report those targets. */
  #reported(path) {
    if (this.#targets.some((target) => isWithin(path, target.path)))
      return path;
    return this.#targets.find((target) => isWithin(target.path, path))?.path ?? path;
  }
  async #scan() {
    const snapshot = /* @__PURE__ */ new Map();
    let directories = 0;
    const countDirectory = () => {
      if (++directories > this.#maxDirectories) {
        throw new BudgetExceeded(`Watched paths exceed ${this.#maxDirectories} directories`);
      }
    };
    const record = async (path, stats) => {
      let hash;
      if (this.#mode === "polling" && stats.isFile() && stats.size <= HASH_MAX_BYTES && Date.now() - stats.mtimeMs < HASH_RECENT_MS) {
        hash = await readFile(path).then((content) => createHash("sha256").update(content).digest("hex"), () => void 0);
      }
      snapshot.set(path, entryOf(stats, hash));
    };
    const scanDirectory = async (target, directory) => {
      let names3;
      try {
        names3 = await readdir(directory);
      } catch (error) {
        if (isNodeError(error) && ["ENOENT", "EACCES", "EPERM", "ENOTDIR"].includes(error.code ?? ""))
          return;
        throw error;
      }
      for (const name of names3) {
        if (excluded(target, name))
          continue;
        const path = `${directory.endsWith(sep) ? directory : directory + sep}${name}`;
        if (snapshot.has(path))
          continue;
        const stats = await lstat(path).catch(() => void 0);
        if (stats === void 0)
          continue;
        await record(path, stats);
        if (target.recursive && stats.isDirectory()) {
          countDirectory();
          await scanDirectory(target, path);
        }
      }
    };
    for (const target of this.#targets) {
      for (const ancestor of ancestorsOf(target.path)) {
        if (snapshot.has(ancestor))
          continue;
        const stats2 = await lstat(ancestor).catch(() => void 0);
        if (stats2 !== void 0)
          snapshot.set(ancestor, { ...entryOf(stats2), size: 0, mtimeMs: 0 });
      }
      const stats = await stat(target.path).catch(() => void 0);
      if (stats === void 0)
        continue;
      await record(target.path, stats);
      if (stats.isDirectory()) {
        countDirectory();
        await scanDirectory(target, target.path);
      }
    }
    return snapshot;
  }
  /**
   * Watch every existing ancestor of each target, each target directory, and on Linux each directory below a recursive
   * target (elsewhere one recursive watcher per target). Returns whether a watcher was added.
   */
  #reconcileWatchers(snapshot) {
    const wanted = /* @__PURE__ */ new Map();
    const perDirectory = process.platform === "linux" || process.platform === "android";
    for (const target of this.#targets) {
      for (const ancestor of ancestorsOf(target.path)) {
        if (snapshot.get(ancestor)?.kind === "directory" && !wanted.has(ancestor))
          wanted.set(ancestor, false);
      }
      if (snapshot.get(target.path)?.kind !== "directory")
        continue;
      const recursiveRoot = target.recursive && !perDirectory;
      wanted.set(target.path, recursiveRoot);
      if (target.recursive && perDirectory) {
        for (const [path, entry] of snapshot) {
          if (entry.kind === "directory" && path !== target.path && isWithin(path, target.path)) {
            wanted.set(path, false);
          }
        }
      }
    }
    for (const [path, watcher] of this.#watchers) {
      if (!wanted.has(path)) {
        watcher.close();
        this.#watchers.delete(path);
      }
    }
    let added = false;
    for (const [path, recursive] of wanted) {
      if (this.#watchers.has(path))
        continue;
      try {
        const watcher = fsWatch(path, { recursive, persistent: false }, (_event, filename) => this.#onEvent(path, filename === null ? void 0 : String(filename)));
        watcher.on("error", () => {
          watcher.close();
          if (this.#watchers.get(path) === watcher)
            this.#watchers.delete(path);
          this.#scheduleFlush();
        });
        this.#watchers.set(path, watcher);
        added = true;
      } catch (error) {
        if (isNodeError(error) && error.code !== "ENOENT" && error.code !== "EACCES" && error.code !== "EPERM") {
          this.#switchToPolling();
          return false;
        }
      }
    }
    return added;
  }
  #switchToPolling() {
    if (this.#mode === "polling")
      return;
    this.#mode = "polling";
    for (const watcher of this.#watchers.values())
      watcher.close();
    this.#watchers.clear();
    this.#deliver({ overflow: true });
    clearTimeout(this.#timer);
    this.#timer = void 0;
    this.#schedulePoll();
  }
  #onEvent(directory, filename) {
    if (this.#closed)
      return;
    const path = filename === void 0 ? directory : `${directory.endsWith(sep) ? directory : directory + sep}${filename}`;
    const relevant = this.#inScope(path);
    if (relevant)
      this.#events.add(this.#reported(path));
    if (relevant || filename === void 0)
      this.#scheduleFlush();
  }
  #inScope(path) {
    for (const target of this.#targets) {
      if (isWithin(target.path, path))
        return true;
      if (!isWithin(path, target.path) || path === target.path)
        continue;
      const components = relative(target.path, path).split(sep);
      if (!target.recursive && components.length > 1)
        continue;
      if (components.some((name) => excluded(target, name)))
        continue;
      return true;
    }
    return false;
  }
};
async function anyUnreliable(paths) {
  if (process.platform !== "linux" && process.platform !== "android")
    return false;
  for (const path of paths) {
    for (const candidate of [path, ...ancestorsOf(path)]) {
      const info = await statfs(candidate).catch(() => void 0);
      if (info === void 0)
        continue;
      if (UNRELIABLE_FILE_SYSTEMS.has(info.type))
        return true;
      break;
    }
  }
  return false;
}

// node_modules/@earendil-works/pi-durable/dist/env/node.js
var MAX_TIMEOUT_MS = 2147483647;
var MAX_TIMEOUT_SECONDS2 = MAX_TIMEOUT_MS / 1e3;
var EXIT_STDIO_GRACE_MS = 100;
var SPILL_HIGH_WATER_MARK = 1024 * 1024;
var BINARY_READ_CHUNK = 1024 * 1024;
function resolveTimeoutMs(timeout) {
  if (timeout === void 0)
    return ok(void 0);
  if (!Number.isFinite(timeout) || timeout <= 0) {
    return err(new ExecutionError("timeout", "Invalid timeout: must be a finite number of seconds"));
  }
  const timeoutMs = timeout * 1e3;
  if (timeoutMs > MAX_TIMEOUT_MS) {
    return err(new ExecutionError("timeout", `Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS2} seconds`));
  }
  return ok(timeoutMs);
}
function resolvePath2(cwd, path) {
  let normalized = path;
  if (normalized === "~") {
    normalized = homedir();
  } else if (normalized.startsWith("~/") || process.platform === "win32" && normalized.startsWith("~\\")) {
    normalized = join(homedir(), normalized.slice(2));
  } else if (normalized.startsWith("file://")) {
    try {
      normalized = fileURLToPath(normalized);
    } catch {
    }
  }
  return isAbsolute(normalized) ? resolve2(normalized) : resolve2(cwd, normalized);
}
function fileKindFromStats(stats) {
  if (stats.isFile())
    return "file";
  if (stats.isDirectory())
    return "directory";
  if (stats.isSymbolicLink())
    return "symlink";
  return void 0;
}
function fileInfoFromStats(path, stats) {
  const kind = fileKindFromStats(stats);
  if (!kind)
    return err(new FileError("invalid", "Unsupported file type", path));
  return ok({
    name: basename(path),
    path,
    kind,
    size: stats.size,
    mtimeMs: stats.mtimeMs
  });
}
function isNodeError2(error) {
  return error instanceof Error && "code" in error;
}
function toFileError(error, fallbackPath) {
  if (error instanceof FileError)
    return error;
  const cause = toError3(error);
  const nodeError = isNodeError2(error) ? error : void 0;
  const path = typeof nodeError?.path === "string" ? nodeError.path : fallbackPath;
  if (nodeError) {
    const message = nodeError.message;
    switch (nodeError.code) {
      case "ABORT_ERR":
        return new FileError("aborted", message, path, cause);
      case "ENOENT":
        return new FileError("not_found", message, path, cause);
      case "EACCES":
      case "EPERM":
        return new FileError("permission_denied", message, path, cause);
      case "ENOTDIR":
        return new FileError("not_directory", message, path, cause);
      case "EISDIR":
        return new FileError("is_directory", message, path, cause);
      case "EINVAL":
        return new FileError("invalid", message, path, cause);
    }
  }
  return new FileError("unknown", cause.message, path, cause);
}
function abortResult(signal, path) {
  return signal?.aborted ? err(new FileError("aborted", "aborted", path)) : void 0;
}
async function pathExists(path) {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}
async function runCommand(command, args, timeoutMs) {
  return await new Promise((resolve5) => {
    let stdout = "";
    let child;
    try {
      child = spawn(command, args, {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true
      });
    } catch {
      resolve5({ stdout: "", status: null });
      return;
    }
    const timeout = setTimeout(() => {
      if (child.pid)
        killProcessTree(child.pid);
    }, timeoutMs);
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.on("error", () => {
      clearTimeout(timeout);
      resolve5({ stdout: "", status: null });
    });
    child.on("close", (status) => {
      clearTimeout(timeout);
      resolve5({ stdout, status });
    });
  });
}
async function findBashOnPath() {
  const result = process.platform === "win32" ? await runCommand("where", ["bash.exe"], 5e3) : await runCommand("which", ["bash"], 5e3);
  if (result.status !== 0 || !result.stdout)
    return null;
  const firstMatch = result.stdout.trim().split(/\r?\n/)[0];
  return firstMatch && await pathExists(firstMatch) ? firstMatch : null;
}
function isLegacyWslBashPath(path) {
  const normalized = path.replace(/\//g, "\\").toLowerCase();
  return /^[a-z]:\\windows\\(?:system32|sysnative)\\bash\.exe$/.test(normalized);
}
function getBashShellConfig(shell) {
  return isLegacyWslBashPath(shell) ? { shell, args: ["-s"], commandTransport: "stdin" } : { shell, args: ["-c"] };
}
async function getShellConfig(customShellPath) {
  if (customShellPath) {
    if (await pathExists(customShellPath)) {
      return ok(getBashShellConfig(customShellPath));
    }
    return err(new ExecutionError("shell_unavailable", `Custom shell path not found: ${customShellPath}`));
  }
  if (process.platform === "win32") {
    const candidates = [];
    const programFiles = process.env.ProgramFiles;
    if (programFiles)
      candidates.push(`${programFiles}\\Git\\bin\\bash.exe`);
    const programFilesX86 = process.env["ProgramFiles(x86)"];
    if (programFilesX86)
      candidates.push(`${programFilesX86}\\Git\\bin\\bash.exe`);
    for (const candidate of candidates) {
      if (await pathExists(candidate)) {
        return ok(getBashShellConfig(candidate));
      }
    }
    const bashOnPath2 = await findBashOnPath();
    if (bashOnPath2) {
      return ok(getBashShellConfig(bashOnPath2));
    }
    return err(new ExecutionError("shell_unavailable", `No bash shell found. Options:
  1. Install Git for Windows: https://git-scm.com/download/win
  2. Add your bash to PATH (Cygwin, MSYS2, etc.)
  3. Configure an explicit shellPath

Searched Git Bash in:
${candidates.map((path) => `  ${path}`).join("\n")}`));
  }
  if (await pathExists("/bin/bash")) {
    return ok(getBashShellConfig("/bin/bash"));
  }
  const bashOnPath = await findBashOnPath();
  if (bashOnPath) {
    return ok(getBashShellConfig(bashOnPath));
  }
  return ok({ shell: "sh", args: ["-c"] });
}
function getShellEnv(baseEnv, extraEnv, inheritEnv = true) {
  if (!inheritEnv)
    return { ...extraEnv };
  return {
    ...process.env,
    ...baseEnv,
    ...extraEnv
  };
}
function killProcessTree(pid) {
  if (process.platform === "win32") {
    try {
      const child = spawn(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/F", "/T", "/PID", String(pid)], {
        stdio: "ignore",
        detached: true,
        windowsHide: true
      });
      child.once("error", () => {
      });
    } catch {
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
    }
  }
}
function waitForChildProcess(child, spillIsDraining) {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let exited = false;
    let exitCode = null;
    let exitSignal = null;
    let postExitTimer;
    let stdoutEnded = child.stdout === null;
    let stderrEnded = child.stderr === null;
    const cleanup = () => {
      if (postExitTimer)
        clearTimeout(postExitTimer);
      child.removeListener("error", onError);
      child.removeListener("exit", onExit);
      child.removeListener("close", onClose);
      child.stdout?.removeListener("end", onStdoutEnd);
      child.stderr?.removeListener("end", onStderrEnd);
      child.stdout?.removeListener("data", onData);
      child.stderr?.removeListener("data", onData);
    };
    const finalize = () => {
      if (settled)
        return;
      settled = true;
      cleanup();
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolvePromise({ code: exitCode, signal: exitSignal });
    };
    const maybeFinalizeAfterExit = () => {
      if (exited && stdoutEnded && stderrEnded)
        finalize();
    };
    const armIdleTimer = () => {
      if (postExitTimer)
        clearTimeout(postExitTimer);
      postExitTimer = setTimeout(() => {
        if (spillIsDraining())
          armIdleTimer();
        else
          finalize();
      }, EXIT_STDIO_GRACE_MS);
    };
    const onData = () => {
      if (exited && !settled)
        armIdleTimer();
    };
    const onStdoutEnd = () => {
      stdoutEnded = true;
      maybeFinalizeAfterExit();
    };
    const onStderrEnd = () => {
      stderrEnded = true;
      maybeFinalizeAfterExit();
    };
    const onError = (error) => {
      if (settled)
        return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onExit = (code, signal) => {
      exited = true;
      exitCode = code;
      exitSignal = signal;
      maybeFinalizeAfterExit();
      if (!settled)
        armIdleTimer();
    };
    const onClose = (code, signal) => {
      exitCode = code;
      exitSignal = signal;
      finalize();
    };
    child.stdout?.once("end", onStdoutEnd);
    child.stderr?.once("end", onStderrEnd);
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
    child.once("close", onClose);
  });
}
var NodeTextLineReader = class {
  file;
  path;
  decoder = new StreamDecoder();
  chunk = new Uint8Array(64 * 1024);
  byteOffset = 0;
  buffered = "";
  ended = false;
  closed = false;
  constructor(file, path) {
    this.file = file;
    this.path = path;
  }
  async readLine(context) {
    const aborted = abortResult(context.abortSignal, this.path);
    if (aborted)
      return aborted;
    if (this.closed)
      return err(new FileError("invalid", "Text line reader is closed", this.path));
    try {
      while (true) {
        const newline = this.buffered.indexOf("\n");
        if (newline !== -1) {
          const text = this.buffered.slice(0, newline);
          this.buffered = this.buffered.slice(newline + 1);
          return ok({ text, terminated: true });
        }
        if (this.ended) {
          if (this.buffered.length === 0)
            return ok(void 0);
          const text = this.buffered;
          this.buffered = "";
          return ok({ text, terminated: false });
        }
        const { bytesRead } = await this.file.read(this.chunk, 0, this.chunk.length, this.byteOffset);
        const afterReadAbort = abortResult(context.abortSignal, this.path);
        if (afterReadAbort)
          return afterReadAbort;
        this.byteOffset += bytesRead;
        if (bytesRead === 0) {
          this.buffered += this.decoder.decode();
          this.ended = true;
        } else {
          this.buffered += this.decoder.decode(this.chunk.subarray(0, bytesRead));
        }
      }
    } catch (error) {
      return err(toFileError(error, this.path));
    }
  }
  async close(_context) {
    if (this.closed)
      return;
    this.closed = true;
    this.buffered = "";
    try {
      await this.file.close();
    } catch {
    }
  }
};
function closedResult(what, path) {
  return err(new FileError("invalid", `${what} is closed`, path));
}
var NodeBinaryReader = class {
  file;
  path;
  closed = false;
  constructor(file, path) {
    this.file = file;
    this.path = path;
  }
  async info(context) {
    const aborted = abortResult(context.abortSignal, this.path);
    if (aborted)
      return aborted;
    if (this.closed)
      return closedResult("Binary reader", this.path);
    try {
      return fileInfoFromStats(this.path, await this.file.stat());
    } catch (error) {
      return err(toFileError(error, this.path));
    }
  }
  async read(offset, length, context) {
    const aborted = abortResult(context.abortSignal, this.path);
    if (aborted)
      return aborted;
    if (this.closed)
      return closedResult("Binary reader", this.path);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) {
      return err(new FileError("invalid", "Offset and length must be non-negative safe integers", this.path));
    }
    const chunks = [];
    let total = 0;
    try {
      while (total < length) {
        const chunk = new Uint8Array(Math.min(length - total, BINARY_READ_CHUNK));
        const { bytesRead } = await this.file.read(chunk, 0, chunk.length, offset + total);
        const afterReadAbort = abortResult(context.abortSignal, this.path);
        if (afterReadAbort)
          return afterReadAbort;
        if (bytesRead === 0)
          break;
        chunks.push(bytesRead === chunk.length ? chunk : chunk.subarray(0, bytesRead));
        total += bytesRead;
      }
    } catch (error) {
      return err(toFileError(error, this.path));
    }
    if (chunks.length === 1)
      return ok(chunks[0]);
    const bytes = new Uint8Array(total);
    let position = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, position);
      position += chunk.length;
    }
    return ok(bytes);
  }
  async scanLines(options, context) {
    const aborted = abortResult(context.abortSignal, this.path);
    if (aborted)
      return aborted;
    if (this.closed)
      return closedResult("Binary reader", this.path);
    let scanner;
    try {
      scanner = new LineScanner(options.startLine, options.endLine);
    } catch {
      return err(new FileError("invalid", "Invalid line range", this.path));
    }
    const chunk = new Uint8Array(64 * 1024);
    try {
      for (let position = 0; ; ) {
        const { bytesRead } = await this.file.read(chunk, 0, chunk.length, position);
        const afterReadAbort = abortResult(context.abortSignal, this.path);
        if (afterReadAbort)
          return afterReadAbort;
        if (bytesRead === 0)
          return ok(scanner.finish());
        scanner.push(chunk.subarray(0, bytesRead));
        position += bytesRead;
      }
    } catch (error) {
      return err(toFileError(error, this.path));
    }
  }
  async close(_context) {
    if (this.closed)
      return;
    this.closed = true;
    await this.file.close().catch(() => void 0);
  }
};
var NodeDirReader = class {
  dir;
  path;
  done = false;
  closed = false;
  constructor(dir, path) {
    this.dir = dir;
    this.path = path;
  }
  async next(maxEntries, context) {
    const aborted = abortResult(context.abortSignal, this.path);
    if (aborted)
      return aborted;
    if (this.closed)
      return closedResult("Directory reader", this.path);
    if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
      return err(new FileError("invalid", "maxEntries must be a positive safe integer", this.path));
    }
    const entries = [];
    try {
      while (!this.done && entries.length < maxEntries) {
        const entry = await this.dir.read();
        if (entry === null) {
          this.done = true;
          break;
        }
        const loopAbort = abortResult(context.abortSignal, this.path);
        if (loopAbort)
          return loopAbort;
        const entryPath = resolve2(this.path, entry.name);
        let stats;
        try {
          stats = await lstat2(entryPath);
        } catch (error) {
          if (isNodeError2(error) && error.code === "ENOENT")
            continue;
          return err(toFileError(error, entryPath));
        }
        const info = fileInfoFromStats(entryPath, stats);
        if (info.ok)
          entries.push(info.value);
      }
      return ok({ entries, done: this.done });
    } catch (error) {
      return err(toFileError(error, this.path));
    }
  }
  async close(_context) {
    if (this.closed)
      return;
    this.closed = true;
    await this.dir.close().catch(() => void 0);
  }
};
function symlinkRefused(path, cause) {
  return new FileError("invalid", "Refusing to follow a symbolic link", path, cause);
}
var NodeExecutionEnv = class {
  /** Every local environment sees the same files. */
  id = "node:local";
  cwd;
  shellPath;
  shellEnv;
  watchOptions;
  activeChildPids = /* @__PURE__ */ new Set();
  constructor(options) {
    this.cwd = options.cwd;
    this.shellPath = options.shellPath;
    this.shellEnv = options.shellEnv;
    this.watchOptions = options.watch ?? {};
  }
  async watch(targets, onChange, context) {
    const aborted = abortResult(context.abortSignal);
    if (aborted)
      return aborted;
    try {
      const watcher = await NodeFileWatcher.open(targets, (path) => resolvePath2(this.cwd, path), onChange, this.watchOptions);
      const afterOpenAbort = abortResult(context.abortSignal);
      if (afterOpenAbort) {
        await watcher.close(context);
        return afterOpenAbort;
      }
      return ok(watcher);
    } catch (error) {
      return err(toFileError(error));
    }
  }
  async absolutePath(path, _context) {
    return ok(resolvePath2(this.cwd, path));
  }
  async joinPath(parts, _context) {
    return ok(join(...parts));
  }
  async exec(command, options, context) {
    const signal = context.abortSignal;
    if (signal?.aborted)
      return err(new ExecutionError("aborted", "aborted"));
    const timeoutMsResult = resolveTimeoutMs(options?.timeout);
    if (!timeoutMsResult.ok)
      return err(timeoutMsResult.error);
    const timeoutMs = timeoutMsResult.value;
    const cwd = options?.cwd ? resolvePath2(this.cwd, options.cwd) : this.cwd;
    let program;
    let args;
    let stdinCommand;
    if (typeof command === "string") {
      const shellConfig = await getShellConfig(this.shellPath);
      if (!shellConfig.ok)
        return shellConfig;
      const commandFromStdin = shellConfig.value.commandTransport === "stdin";
      program = shellConfig.value.shell;
      args = commandFromStdin ? shellConfig.value.args : [...shellConfig.value.args, command];
      stdinCommand = commandFromStdin ? command : void 0;
    } else {
      const [first, ...rest] = command;
      if (first === void 0)
        return err(new ExecutionError("spawn_error", "Empty argv: no program to run"));
      program = first;
      args = rest;
    }
    try {
      await access(cwd, constants.F_OK);
    } catch (error) {
      const cause = toError3(error);
      return err(new ExecutionError("spawn_error", `Working directory does not exist: ${cwd}
Cannot execute bash commands.`, cause));
    }
    return await new Promise((resolvePromise) => {
      let settled = false;
      let timedOut = false;
      let callbackError;
      let spillError;
      let child;
      let timeoutId;
      const spillPrefix = [];
      let spillPath;
      const spillQueue = [];
      let spillStart;
      let spillStream;
      let spillBackpressured = false;
      const onAbort = () => {
        if (child?.pid)
          killProcessTree(child.pid);
      };
      const failCallback = (error) => {
        if (callbackError !== void 0)
          return;
        const cause = toError3(error);
        callbackError = new ExecutionError("callback_error", cause.message, cause);
        onAbort();
      };
      const stdoutDecoder = new StreamDecoder();
      const stderrDecoder = new StreamDecoder();
      const emit = (text, stream) => {
        if (settled || text === "" || options?.onOutput === void 0 || callbackError !== void 0)
          return;
        try {
          options.onOutput(text, context, { stream });
        } catch (error) {
          failCallback(error);
        }
      };
      let seenBytes = 0;
      let seenNewlines = 0;
      const settle2 = (result) => {
        if (settled)
          return;
        settled = true;
        if (timeoutId)
          clearTimeout(timeoutId);
        if (signal)
          signal.removeEventListener("abort", onAbort);
        if (child?.pid)
          this.activeChildPids.delete(child.pid);
        resolvePromise(result);
      };
      const pauseOutput = () => {
        child?.stdout?.pause();
        child?.stderr?.pause();
      };
      const resumeOutput = () => {
        if (callbackError || spillError || timedOut || signal?.aborted || spillBackpressured)
          return;
        child?.stdout?.resume();
        child?.stderr?.resume();
      };
      const failSpill = (error) => {
        if (spillError !== void 0)
          return;
        const cause = toError3(error);
        spillError = new ExecutionError("unknown", `Failed to preserve complete shell output: ${cause.message}`, cause);
        spillBackpressured = false;
        onAbort();
      };
      const writeSpill = (chunk) => {
        if (spillStream === void 0 || chunk.length === 0)
          return;
        if (spillStream.write(chunk) || spillBackpressured)
          return;
        spillBackpressured = true;
        pauseOutput();
        spillStream.once("drain", () => {
          spillBackpressured = false;
          resumeOutput();
        });
      };
      const startSpill = (chunk) => {
        if (spillStream !== void 0) {
          writeSpill(chunk);
          return;
        }
        spillQueue.push(chunk);
        if (spillStart !== void 0)
          return;
        pauseOutput();
        spillStart = (async () => {
          const created = await this.createTempFile({ prefix: "pi-output-", suffix: ".log" }, context);
          if (!created.ok)
            throw created.error;
          spillPath = created.value;
          spillStream = createWriteStream(spillPath, { flags: "a", highWaterMark: SPILL_HIGH_WATER_MARK });
          spillStream.on("error", failSpill);
          for (const queued of spillQueue)
            writeSpill(queued);
          spillQueue.length = 0;
        })().catch(failSpill).finally(resumeOutput);
      };
      const finishSpill = async () => {
        await spillStart;
        const stream = spillStream;
        if (stream === void 0 || spillError !== void 0 || stream.destroyed)
          return;
        await new Promise((resolveFinish) => {
          stream.once("error", () => resolveFinish());
          stream.once("finish", resolveFinish);
          stream.end();
        });
      };
      try {
        child = spawn(program, args, {
          cwd,
          detached: process.platform !== "win32",
          env: getShellEnv(this.shellEnv, options?.env, options?.inheritEnv),
          stdio: [stdinCommand === void 0 ? "ignore" : "pipe", "pipe", "pipe"],
          windowsHide: true
        });
        if (child.pid)
          this.activeChildPids.add(child.pid);
        if (stdinCommand !== void 0) {
          child.stdin?.on("error", () => {
          });
          child.stdin?.end(stdinCommand);
        }
      } catch (error) {
        const cause = toError3(error);
        settle2(err(new ExecutionError("spawn_error", cause.message, cause)));
        return;
      }
      timeoutId = timeoutMs === void 0 ? void 0 : setTimeout(() => {
        timedOut = true;
        onAbort();
      }, timeoutMs);
      if (signal) {
        if (signal.aborted)
          onAbort();
        else
          signal.addEventListener("abort", onAbort, { once: true });
      }
      const feed = (source, decoder2) => (chunk) => {
        emit(decoder2.decode(chunk), source);
        const spill = options?.spill;
        if (spill === void 0 || chunk.length === 0)
          return;
        if (spillStart !== void 0) {
          startSpill(chunk);
          return;
        }
        seenBytes += chunk.length;
        for (let index3 = chunk.indexOf(10); index3 !== -1; index3 = chunk.indexOf(10, index3 + 1))
          seenNewlines++;
        const lines2 = seenNewlines + (chunk[chunk.length - 1] === 10 ? 0 : 1);
        if (seenBytes <= spill.afterBytes && lines2 <= spill.afterLines) {
          spillPrefix.push(chunk);
          return;
        }
        for (const prefix of spillPrefix)
          startSpill(prefix);
        spillPrefix.length = 0;
        startSpill(chunk);
      };
      child.stdout?.on("data", feed("stdout", stdoutDecoder));
      child.stderr?.on("data", feed("stderr", stderrDecoder));
      void waitForChildProcess(child, () => spillError === void 0 && spillStart !== void 0 && (spillStream === void 0 || spillBackpressured)).then(async ({ code, signal: exitSignal }) => {
        await finishSpill();
        emit(stdoutDecoder.decode(), "stdout");
        emit(stderrDecoder.decode(), "stderr");
        if (callbackError) {
          settle2(err(callbackError));
          return;
        }
        const interrupted = timedOut ? new ExecutionError("timeout", `timeout:${options?.timeout}`) : signal?.aborted ? new ExecutionError("aborted", "aborted") : void 0;
        if (interrupted !== void 0) {
          if (spillPath !== void 0)
            interrupted.spillPath = spillPath;
          settle2(err(interrupted));
          return;
        }
        if (spillError) {
          settle2(err(spillError));
          return;
        }
        const exitCode = code ?? (exitSignal ? 128 + (osConstants.signals[exitSignal] ?? 0) : 1);
        settle2(ok({ exitCode, ...spillPath === void 0 ? {} : { spillPath } }));
      }, (error) => settle2(err(new ExecutionError("spawn_error", error.message, error))));
    });
  }
  async openTextLineReader(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      const file = await openFile(resolved, "r");
      const afterOpenAbort = abortResult(context.abortSignal, resolved);
      if (afterOpenAbort) {
        await file.close().catch(() => void 0);
        return afterOpenAbort;
      }
      return ok(new NodeTextLineReader(file, resolved));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async readTextFile(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    try {
      return ok(await readFile2(resolved, { encoding: "utf8", signal }));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async readTextLines(path, options, context) {
    if (options?.maxLines !== void 0 && options.maxLines <= 0)
      return ok([]);
    const opened = await this.openTextLineReader(path, context);
    if (!opened.ok)
      return opened;
    const lines2 = [];
    try {
      while (options?.maxLines === void 0 || lines2.length < options.maxLines) {
        const line = await opened.value.readLine(context);
        if (!line.ok)
          return line;
        if (line.value === void 0)
          break;
        lines2.push(line.value.text);
      }
      return ok(lines2);
    } finally {
      await opened.value.close(context);
    }
  }
  async readBinaryFile(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    try {
      return ok(await readFile2(resolved, { signal }));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async openBinaryReader(path, options, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    const noFollow = options?.noFollow === true;
    let file;
    try {
      let flags = constants.O_RDONLY;
      if (process.platform === "win32") {
        if (noFollow && (await lstat2(resolved)).isSymbolicLink())
          return err(symlinkRefused(resolved));
      } else {
        flags |= constants.O_NONBLOCK;
        if (noFollow)
          flags |= constants.O_NOFOLLOW;
      }
      file = await openFile(resolved, flags);
      const stats = await file.stat();
      if (!stats.isFile()) {
        await file.close().catch(() => void 0);
        return err(stats.isDirectory() ? new FileError("is_directory", "EISDIR: illegal operation on a directory, read", resolved) : new FileError("invalid", "Not a regular file", resolved));
      }
      const afterOpenAbort = abortResult(context.abortSignal, resolved);
      if (afterOpenAbort) {
        await file.close().catch(() => void 0);
        return afterOpenAbort;
      }
      return ok(new NodeBinaryReader(file, resolved));
    } catch (error) {
      await file?.close().catch(() => void 0);
      if (noFollow && isNodeError2(error) && (error.code === "ELOOP" || error.code === "EMLINK")) {
        return err(symlinkRefused(resolved, toError3(error)));
      }
      return err(toFileError(error, resolved));
    }
  }
  async writeFile(path, content, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    try {
      await mkdir2(resolve2(resolved, ".."), { recursive: true });
      const afterMkdirAbort = abortResult(signal, resolved);
      if (afterMkdirAbort)
        return afterMkdirAbort;
      await writeFile(resolved, content, { signal });
      return ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async appendFile(path, content, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    try {
      await mkdir2(resolve2(resolved, ".."), { recursive: true });
      const afterMkdirAbort = abortResult(signal, resolved);
      if (afterMkdirAbort)
        return afterMkdirAbort;
      await appendFile(resolved, content);
      const afterAppendAbort = abortResult(signal, resolved);
      return afterAppendAbort ?? ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async truncateFile(path, size, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    if (!Number.isSafeInteger(size) || size < 0) {
      return err(new FileError("invalid", "File size must be a non-negative safe integer", resolved));
    }
    let file;
    try {
      file = await openFile(resolved, "r+");
      await file.truncate(size);
      const afterTruncateAbort = abortResult(signal, resolved);
      return afterTruncateAbort ?? ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    } finally {
      await file?.close().catch(() => void 0);
    }
  }
  async flushFile(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    let file;
    try {
      file = await openFile(resolved, "r+");
      if ((await file.stat()).isDirectory())
        return err(new FileError("is_directory", "Is a directory", resolved));
      await file.sync();
      const afterSyncAbort = abortResult(signal, resolved);
      return afterSyncAbort ?? ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    } finally {
      await file?.close().catch(() => void 0);
    }
  }
  async renameFile(sourcePath, destinationPath, context) {
    const source = resolvePath2(this.cwd, sourcePath);
    const destination = resolvePath2(this.cwd, destinationPath);
    const aborted = abortResult(context.abortSignal, destination);
    if (aborted)
      return aborted;
    try {
      await rename(source, destination);
      return ok(void 0);
    } catch (error) {
      return err(toFileError(error, source));
    }
  }
  async fileInfo(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      return fileInfoFromStats(resolved, await lstat2(resolved));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async listDir(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const signal = context.abortSignal;
    const aborted = abortResult(signal, resolved);
    if (aborted)
      return aborted;
    try {
      const entries = await readdir2(resolved, { withFileTypes: true });
      const infos = [];
      for (const entry of entries) {
        const loopAbort = abortResult(signal, resolved);
        if (loopAbort)
          return loopAbort;
        const entryPath = resolve2(resolved, entry.name);
        try {
          const info = fileInfoFromStats(entryPath, await lstat2(entryPath));
          if (info.ok)
            infos.push(info.value);
        } catch (error) {
          return err(toFileError(error, entryPath));
        }
      }
      return ok(infos);
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async openDirReader(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      const dir = await opendir(resolved);
      const afterOpenAbort = abortResult(context.abortSignal, resolved);
      if (afterOpenAbort) {
        await dir.close().catch(() => void 0);
        return afterOpenAbort;
      }
      return ok(new NodeDirReader(dir, resolved));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async canonicalPath(path, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      return ok(await realpath(resolved));
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async exists(path, context) {
    const result = await this.fileInfo(path, context);
    if (result.ok)
      return ok(true);
    if (result.error.code === "not_found")
      return ok(false);
    return err(result.error);
  }
  async createDir(path, options, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      await mkdir2(resolved, { recursive: options?.recursive ?? true });
      return ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async remove(path, options, context) {
    const resolved = resolvePath2(this.cwd, path);
    const aborted = abortResult(context.abortSignal, resolved);
    if (aborted)
      return aborted;
    try {
      await rm(resolved, { recursive: options?.recursive ?? false, force: options?.force ?? false });
      return ok(void 0);
    } catch (error) {
      return err(toFileError(error, resolved));
    }
  }
  async createTempDir(prefix, context) {
    const aborted = abortResult(context.abortSignal);
    if (aborted)
      return aborted;
    try {
      prefix ??= "tmp-";
      return ok(await mkdtemp(join(tmpdir(), prefix)));
    } catch (error) {
      return err(toFileError(error));
    }
  }
  async createTempFile(options, context) {
    const dir = await this.createTempDir("tmp-", context);
    if (!dir.ok)
      return dir;
    const filePath = join(dir.value, `${options?.prefix ?? ""}${randomUUID()}${options?.suffix ?? ""}`);
    try {
      await writeFile(filePath, "");
      return ok(filePath);
    } catch (error) {
      return err(toFileError(error, filePath));
    }
  }
  async cleanup(_context) {
    for (const pid of this.activeChildPids)
      killProcessTree(pid);
    this.activeChildPids.clear();
  }
};

// src/locks.ts
import { randomUUID as randomUUID2 } from "node:crypto";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname as dirname3 } from "node:path";
var ownedLocks = /* @__PURE__ */ new Map();
function processStartTime(pid) {
  if (process.platform !== "linux") return void 0;
  try {
    const stat2 = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat2.slice(stat2.lastIndexOf(")") + 1).trim().split(/\s+/);
    return /^\d+$/.test(fields[19] ?? "") ? fields[19] : void 0;
  } catch {
    return void 0;
  }
}
function parseOwner(contents) {
  try {
    const value = JSON.parse(contents);
    if (Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.token === "string" && (typeof value.startTime === "string" || value.startTime === null)) return { pid: value.pid, token: value.token, startTime: value.startTime };
  } catch {
  }
  const pid = Number(contents.trim());
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, token: "", startTime: null, legacy: true } : void 0;
}
function processOwnsLock(path, owner) {
  if (ownedLocks.has(path)) return true;
  if (owner.pid === process.pid) return false;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (error.code === "ESRCH") return false;
  }
  const startTime = processStartTime(owner.pid);
  if (owner.startTime && startTime) return owner.startTime === startTime;
  if ((owner.legacy || !owner.startTime) && process.platform === "linux") {
    try {
      const command = readFileSync(`/proc/${owner.pid}/cmdline`, "utf8").replaceAll("\0", " ");
      if (command.trim()) return /(?:^|\s)src\/main\.ts(?:\s|$)/.test(command);
    } catch {
    }
  }
  return true;
}
function lockFile(path) {
  mkdirSync(dirname3(path), { recursive: true });
  const contents = JSON.stringify({
    pid: process.pid,
    startTime: processStartTime(process.pid) ?? null,
    token: randomUUID2()
  });
  const take = () => {
    writeFileSync(path, contents, { flag: "wx", mode: 384 });
    ownedLocks.set(path, contents);
  };
  try {
    take();
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const previous = readFileSync(path, "utf8");
    const owner = parseOwner(previous);
    if (!owner) throw Error(`Database lock is malformed: ${path}`);
    if (processOwnsLock(path, owner)) throw Error(`Database already owned by process ${owner.pid}: ${path}`);
    if (readFileSync(path, "utf8") !== previous) throw Error(`Database lock changed while recovering: ${path}`);
    unlinkSync(path);
    take();
  }
  return () => {
    let released = false;
    try {
      if (readFileSync(path, "utf8") === contents) {
        unlinkSync(path);
        released = true;
      }
    } catch {
    }
    if (released && ownedLocks.get(path) === contents) ownedLocks.delete(path);
  };
}

// src/proactive-harness.ts
var Deploys = defineDoc({
  kind: "fleet.proactive.deploys",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} })
});
var IncidentConversations = defineDoc({
  kind: "fleet.proactive.incident-conversations",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} })
});
var IncidentReviewCards = defineDoc({
  kind: "fleet.proactive.incident-review-cards",
  version: 1,
  scope: "session",
  initial: () => ({ items: {} })
});
var STAGES = ["starting", "investigating", "root_cause_found", "fix_in_progress", "ready_for_review", "deployed"];
var git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 }).trim();
function ensureMockRepo(repo, template) {
  if (existsSync(join2(repo, ".git"))) return;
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
  if (existsSync(join2(path, ".git"))) return;
  mkdirSync2(dirname4(path), { recursive: true });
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
  if (!existsSync(join2(path, ".git"))) return { ahead: 0, head: null, log: "", diffStat: "", diff: "" };
  return { ahead: Number(git(path, "rev-list", "--count", "main..HEAD")), head: git(path, "rev-parse", "--short", "HEAD"), log: git(path, "log", "--format=%h %an: %s", "main..HEAD"), diffStat: git(path, "diff", "--stat", "main...HEAD"), diff: git(path, "diff", "main...HEAD") };
}
function verifyAndCommit(worktree, message) {
  git(worktree, "add", "-A");
  const changed = git(worktree, "diff", "--cached", "--name-only", "main").split("\n").filter(Boolean);
  if (!changed.length) throw Error("Nothing differs from main yet. Make the fix and a regression test first.");
  const tests = changed.filter((path) => /^test\/.+\.test\.(?:ts|js|mjs|cjs)$/.test(path) && existsSync(join2(worktree, path)));
  if (!tests.length) throw Error("Add a regression test under test/ that reproduces the failure.");
  const scratch = mkdtempSync(join2(tmpdir2(), "fleet-proactive-verify-"));
  let before;
  try {
    const archive = execFileSync("git", ["archive", "main"], { cwd: worktree, maxBuffer: 8 * 1024 * 1024 });
    const extract = spawnSync("tar", ["-x", "-C", scratch], { input: archive });
    if (extract.status !== 0) throw Error("Could not extract baseline repository");
    for (const test of tests) {
      mkdirSync2(dirname4(join2(scratch, test)), { recursive: true });
      copyFileSync(join2(worktree, test), join2(scratch, test));
    }
    before = runTests(scratch, tests);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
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
  constructor(harness, root, store, repo, worktrees, ops, unlock, extension, deployTask) {
    this.harness = harness;
    this.root = root;
    this.store = store;
    this.repo = repo;
    this.worktrees = worktrees;
    this.ops = ops;
    this.unlock = unlock;
    this.extension = extension;
    this.deployTask = deployTask;
  }
  harness;
  root;
  store;
  repo;
  worktrees;
  ops;
  unlock;
  extension;
  deployTask;
  static async open(store, dataDir, ops, template = resolve3(import.meta.dirname, "../../proactive-dpi-demo/mock-repo-template")) {
    const rootDir = join2(dataDir, "proactive-ops");
    mkdirSync2(rootDir, { recursive: true, mode: 448 });
    const repo = join2(rootDir, "repo");
    const worktrees = join2(rootDir, "worktrees");
    ensureMockRepo(repo, template);
    mkdirSync2(worktrees, { recursive: true });
    const dbPath = join2(dataDir, "proactive-ops-agent.sqlite");
    const unlock = lockFile(`${dbPath}.lock`);
    let opened;
    try {
      const registry = createRegistry();
      registry.install(CodingTools);
      const deployTask = createDeployTask(ops);
      const extensions = createIncidentExtension(ops, deployTask);
      registry.install(extensions.opsDesk);
      registry.install(extensions.incidentAgent);
      const shellEnv = Object.fromEntries(["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG", "TERM"].flatMap((key) => process.env[key] ? [[key, process.env[key]]] : []));
      opened = await Harness.open(await openNodeSqliteStorage(dbPath), {
        models: store.models,
        registry,
        env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? repo, shellEnv }),
        settings: { progress: { partialIntervalMs: 100, outputIntervalMs: 100 }, toolExecution: "sequential" },
        onReport: (error) => console.error("[proactive durable agent]", error)
      }, BACKGROUND_CONTEXT);
      const harness = opened;
      const model = store.routedModel();
      const root = await harness.root(BACKGROUND_CONTEXT, { agent: { model, cwd: repo, extensions: [extensions.opsDesk] } });
      const service = new _ProactiveHarness(harness, root, store, repo, worktrees, ops, unlock, extensions, deployTask);
      store.installProactiveExtensions((sessionId) => service.sessionExtensions(sessionId));
      await service.recover();
      harness.resume();
      return service;
    } catch (error) {
      await opened?.close(BACKGROUND_CONTEXT).catch(() => {
      });
      unlock();
      throw error;
    }
  }
  sessionExtensions(sessionId) {
    const incident = createIncidentExtension(this.ops, this.deployTask, (conversationId) => this.ops.managedIncidentForAgent(sessionId, conversationId) ?? this.ops.incidentByConversation(conversationId));
    return { [this.extension.opsDesk.name]: this.extension.opsDesk, [incident.incidentAgent.name]: incident.incidentAgent };
  }
  async recover() {
    await this.recoverDeploys();
    const conversations = await this.harness.snapshot(IncidentConversations, BACKGROUND_CONTEXT);
    for (const incident of this.ops.incidentRecords()) {
      ensureWorktree(this.repo, incident.branch, incident.worktree);
      if (incident.conversationId || conversations?.items[incident.id]) await this.startIncident(incident);
    }
  }
  prepareIncidentWorktree(incident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
  }
  async recoverDeploys() {
    const deploys = await this.harness.snapshot(Deploys, BACKGROUND_CONTEXT);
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
  async startIncident(incident) {
    ensureWorktree(this.repo, incident.branch, incident.worktree);
    let conversation;
    if (incident.conversationId) conversation = await this.harness.conversation(incident.conversationId, BACKGROUND_CONTEXT);
    if (!conversation) {
      const model = this.store.routedModel();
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
    await conversation.submit({
      type: "input",
      content: incidentPlaybook(incident),
      requestId: `incident-${incident.id}-brief`,
      whenBusy: "followUp"
    }, BACKGROUND_CONTEXT);
    this.harness.resume();
    return incident.conversationId;
  }
  async requestDeploy(incidentId, commit, summary) {
    const incident = this.ops.incident(incidentId);
    if (incident.status !== "ready_for_review" || incident.report.commit !== commit)
      throw new Error("Only the reviewed incident commit can be deployed.");
    const taskId = await this.harness.commit(async (tx) => {
      const deploys = await tx.doc(Deploys);
      const existing = Object.values(deploys.items).find((entry) => entry.incidentId === incidentId && entry.status !== "declined");
      if (existing) return existing.id;
      const id = await tx.createTask(this.deployTask, { incidentId, commit }, { ownership: { kind: "conversation" }, conversationId: this.root.id });
      deploys.items[String(id)] = {
        id: Number(id),
        incidentId,
        commit,
        summary,
        status: "awaiting_approval",
        revision: null,
        requestedAt: Date.now(),
        decidedAt: null,
        note: null,
        verification: null
      };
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
    const h = this.store.harness(row);
    const deploys = await h.snapshot(Deploys, BACKGROUND_CONTEXT);
    const request = Object.values(deploys?.items ?? {}).find((item) => item.incidentId === incidentId && item.status === "awaiting_approval");
    if (!request) throw new Error("Incident has no pending deploy approval in this session");
    const currentTask = await h.getTask(request.id, BACKGROUND_CONTEXT);
    const replace = !currentTask || currentTask.state.status === "terminal" && currentTask.state.outcome.status !== "completed";
    const agentId = replace ? this.ops.managedAgentForIncident(row.id, incidentId) : void 0;
    if (replace && agentId === void 0) throw new Error("Incident agent is not mapped in this session");
    await h.commit(async (tx) => {
      const doc = await tx.doc(Deploys);
      const pending = doc.items[String(request.id)];
      if (!pending || pending.status !== "awaiting_approval") throw new Error("Deploy is no longer awaiting approval");
      if (approved && replace) {
        const id = await tx.createTask(this.deployTask, { incidentId, commit: pending.commit }, { ownership: { kind: "conversation" }, conversationId: agentId });
        pending.status = "failed";
        pending.note = "Previous durable task was orphaned; restarted after approval.";
        doc.items[String(id)] = { ...pending, id: Number(id), status: "deploying", decidedAt: Date.now(), note };
      } else {
        pending.status = approved ? "deploying" : "declined";
        pending.decidedAt = Date.now();
        pending.note = note;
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
  close() {
    return this.harness.close(BACKGROUND_CONTEXT).finally(this.unlock);
  }
};
function createDeployTask(ops) {
  return defineTask({
    name: "ops.deploy",
    version: 1,
    initial: () => ({ phase: "approval" }),
    phases: {
      approval: async (task, runtime, context) => {
        for (; ; ) {
          const request = (await runtime.snapshot(Deploys, context))?.items[String(task.id)];
          if (request?.status === "declined") {
            await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: { approved: false, note: request.note, revision: null, checkouts: 0, errors: 0 } } }), context);
            return;
          }
          if (request?.status === "deploying") {
            const revision = `sim-${task.input.incidentId.toLowerCase()}-${task.input.commit.slice(0, 7)}`;
            await runtime.commit(async (tx) => {
              (await tx.doc(Deploys)).items[String(task.id)].revision = revision;
              return { status: "running", checkpoint: { phase: "rollout", revision } };
            }, context);
            return;
          }
          await runtime.sleep(runtime.now() + 400, context);
        }
      },
      rollout: async (task, runtime, context) => {
        const revision = task.state.checkpoint.revision;
        await runtime.sleep(runtime.now() + 1e3, context);
        await runtime.commit(async (tx) => {
          (await tx.doc(Deploys)).items[String(task.id)].status = "verifying";
          return { status: "running", checkpoint: { phase: "verify", revision, liveAt: runtime.now() } };
        }, context);
      },
      verify: async (task, runtime, context) => {
        const checkpoint = task.state.checkpoint;
        await runtime.sleep(runtime.now() + 1e3, context);
        const checkouts = 3;
        const errors = 0;
        await runtime.commit(async (tx) => {
          const doc = await tx.doc(Deploys);
          const request = doc.items[String(task.id)];
          request.status = errors === 0 ? "deployed" : "failed";
          request.verification = { checkouts, errors };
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
    parameters: typebox_exports.Object({
      since_minutes: typebox_exports.Optional(typebox_exports.Number({ minimum: 1, maximum: 1440 })),
      service: typebox_exports.Optional(typebox_exports.String()),
      route: typebox_exports.Optional(typebox_exports.String()),
      status: typebox_exports.Optional(typebox_exports.Integer()),
      revision: typebox_exports.Optional(typebox_exports.String()),
      text: typebox_exports.Optional(typebox_exports.String()),
      jev: typebox_exports.Optional(typebox_exports.Union(["normal", "suspicious", "incident"].map((decision) => typebox_exports.Literal(decision)))),
      limit: typebox_exports.Optional(typebox_exports.Integer({ minimum: 1, maximum: 100 })),
      full: typebox_exports.Optional(typebox_exports.Boolean())
    }),
    replay: "safe",
    execute: async (args) => ({ content: [{ type: "text", text: JSON.stringify(ops.queryLogs(args), null, 2) }] })
  });
  const logSummary = defineTool({
    name: "log_summary",
    description: "Aggregate traffic, errors, Jev verdicts, revisions and flagged fingerprints in the mock stream.",
    parameters: typebox_exports.Object({ since_minutes: typebox_exports.Optional(typebox_exports.Number({ minimum: 1, maximum: 1440 })), service: typebox_exports.Optional(typebox_exports.String()) }),
    replay: "safe",
    execute: async (args) => ({ content: [{ type: "text", text: ops.logSummary(args) }] })
  });
  const listIncidents = defineTool({
    name: "list_incidents",
    description: "List incidents opened by the watcher, with status and branch.",
    parameters: typebox_exports.Object({}),
    replay: "safe",
    execute: async () => ({ content: [{ type: "text", text: JSON.stringify(ops.incidentRecords(), null, 2) }] })
  });
  const updateIncident = defineTool({
    name: "update_incident",
    description: "Advance your incident through investigating, root_cause_found, and fix_in_progress, in order. Use blocked if progress is impossible.",
    parameters: typebox_exports.Object({
      status: typebox_exports.Union(["investigating", "root_cause_found", "fix_in_progress", "blocked"].map((status) => typebox_exports.Literal(status))),
      summary: typebox_exports.String({ description: "One or two sentences for the on-call engineer" }),
      root_cause: typebox_exports.Optional(typebox_exports.String())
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
      return { content: [{ type: "text", text: `${incident.id} is now ${incident.status}.` }] };
    }
  });
  const submitFix = defineTool({
    name: "submit_fix",
    description: "Require a regression test that fails on main and the full test suite to pass on the incident branch; then commit the fix for review.",
    parameters: typebox_exports.Object({
      summary: typebox_exports.String(),
      root_cause: typebox_exports.String(),
      fix: typebox_exports.String(),
      commit_message: typebox_exports.String({ description: "fix(<area>): <change> (<incident id>)" })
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
      return { content: [{ type: "text", text: `${incident.id} committed ${proof.head} on ${incident.branch}; ready for review.
${incident.report.tests}
${proof.diffStat}` }] };
    }
  });
  const deploy = defineTool({
    name: "deploy",
    description: "Request on-call approval after submit_fix. Runs only the durable simulated rollout and verification task; it cannot deploy externally.",
    parameters: typebox_exports.Object({ summary: typebox_exports.String({ description: "Why this reviewed fix is safe to simulate" }) }),
    replay: "safe",
    execute: async (args, api, context) => {
      const incident = await ownIncident(api);
      if (incident.status !== "ready_for_review" || !incident.report.commit)
        throw Error("Nothing to deploy yet. Run submit_fix first.");
      let taskId = await api.commit(async (tx) => {
        const doc = await tx.doc(Deploys);
        const existing = Object.values(doc.items).find((item) => item.incidentId === incident.id && item.commit === incident.report.commit && ["awaiting_approval", "deploying", "verifying", "deployed"].includes(item.status));
        if (existing) return existing.id;
        const id = await tx.createTask(deployTask, { incidentId: incident.id, commit: incident.report.commit }, { ownership: { kind: "conversation" }, conversationId: api.conversationId });
        doc.items[String(id)] = {
          id: Number(id),
          incidentId: incident.id,
          commit: incident.report.commit,
          summary: args.summary,
          status: "awaiting_approval",
          revision: null,
          requestedAt: Date.now(),
          decidedAt: null,
          note: null,
          verification: null
        };
        incident.deploy = { status: "awaiting_approval", updatedAt: Date.now() };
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
          const id = await tx.createTask(deployTask, { incidentId: incident.id, commit: previous.commit }, { ownership: { kind: "conversation" }, conversationId: api.conversationId });
          previous.status = "failed";
          previous.note = "Previous durable task was orphaned; a replacement was created.";
          doc.items[String(id)] = {
            ...previous,
            id: Number(id),
            status: approved ? "deploying" : "awaiting_approval",
            decidedAt: approved ? previous.decidedAt : null
          };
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
        return { content: [{ type: "text", text: `Simulated rollout ${result.revision} verified ${result.checkouts} checkouts with ${result.errors} errors. No external deployment occurred.` }] };
      }
      if (outcome.state.outcome.status === "completed") {
        const note = outcome.state.outcome.result.note;
        return { content: [{ type: "text", text: `The engineer declined${note ? `: ${note}` : ""}. Nothing was deployed.` }] };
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
    tasks: [deployTask],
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

// src/proactive.ts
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
var isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
var clipped = (value, max) => value.length > max ? value.slice(0, max) : value;
var ProactiveOps = class _ProactiveOps extends EventEmitter {
  constructor(store, dataDir, ask, resolveJevCredential) {
    super();
    this.store = store;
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
  store;
  resolveJevCredential;
  db;
  jevAvailable = false;
  ask;
  inflight = /* @__PURE__ */ new Set();
  triggering = /* @__PURE__ */ new Set();
  closedState = false;
  opsHarness;
  pollTimer;
  demoTimer;
  running = false;
  cursor = 0;
  activeJudgments = 0;
  queue = [];
  demoSequence = Date.now();
  static async open(store, dataDir, ask = askJev, templateDir = resolve4(import.meta.dirname, "../../proactive-dpi-demo/mock-repo-template")) {
    const service = new _ProactiveOps(store, dataDir, ask, (provider) => store.jevCredential(provider));
    try {
      service.jevAvailable = await service.hasJevCredentials();
      service.opsHarness = await ProactiveHarness.open(store, dataDir, service, templateDir);
      if (service.enabled && service.jevAvailable) service.start();
      return service;
    } catch (error) {
      service.db.close();
      throw error;
    }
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
    if (typeof value !== "boolean") throw invalid2("enabled must be a boolean");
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
    const sequence2 = ++this.demoSequence;
    const failed = sequence2 % 7 >= 4;
    const entry = {
      insertId: `fleet-demo-${sequence2}`,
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
      const answer2 = answers.verdict;
      const impact = answers.impact;
      const verdict = this.record(row, {
        decision: answer2.choice,
        probability: answer2.probabilities[answer2.choice] ?? answer2.confidence,
        probabilities: answer2.probabilities,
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
  async openIncident(trigger) {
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
  async ingest(entries) {
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 100) throw invalid2("entries must contain 1 to 100 log entries");
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO logs(insert_id,ts,severity,service,revision,method,route,status,latency_ms,message,error_type,entry)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    let accepted = 0;
    this.db.exec("BEGIN");
    try {
      for (const raw of entries) {
        if (!isObject(raw) || typeof raw.insertId !== "string" || !raw.insertId || raw.insertId.length > 200 || typeof raw.timestamp !== "string" || !Number.isFinite(Date.parse(raw.timestamp)) || typeof raw.severity !== "string" || !SEVERITIES.has(raw.severity) || !isObject(raw.resource) || typeof raw.resource.type !== "string" || !isObject(raw.resource.labels) || raw.jsonPayload !== void 0 && !isObject(raw.jsonPayload) || raw.labels !== void 0 && !isObject(raw.labels) || raw.httpRequest !== void 0 && !isObject(raw.httpRequest) || (JSON.stringify(raw) ?? "").length > 32e3)
          throw invalid2("Each entry must be a bounded log entry with insertId, timestamp, severity, resource.labels, and object payloads");
        const entry = raw;
        const request = entry.httpRequest;
        if (request?.requestMethod !== void 0 && typeof request.requestMethod !== "string" || request?.requestUrl !== void 0 && typeof request.requestUrl !== "string" || request?.status !== void 0 && (!Number.isSafeInteger(request.status) || request.status < 100 || request.status > 599) || entry.jsonPayload?.message !== void 0 && typeof entry.jsonPayload.message !== "string")
          throw invalid2("Log message or HTTP request fields have an invalid shape");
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
    const incident = this.incident(incidentId);
    if (!incident.report.commit) throw new ApiFault("conflict", "Incident has no reviewed commit");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.requestDeploy(incidentId, incident.report.commit, summary);
  }
  async decide(id, approved, note) {
    if (typeof approved !== "boolean" || note !== void 0 && typeof note !== "string") throw invalid2("approved must be boolean and note must be a string");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decide(id, approved, typeof note === "string" ? clipped(note, 2e3) : null);
  }
  async decideManaged(row, incidentId, approved, note) {
    if (typeof approved !== "boolean" || note !== void 0 && typeof note !== "string")
      throw invalid2("approved must be a boolean and note must be a string");
    const agentId = this.managedAgentForIncident(row.id, incidentId);
    if (agentId === void 0) throw new ApiFault("conflict", "No incident agent exists in this session");
    if (!this.managedIncidentForAgent(row.id, agentId)) throw new ApiFault("conflict", "Incident agent ownership is invalid");
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.decideManaged(row, incidentId, approved, typeof note === "string" ? clipped(note, 2e3) : null);
  }
  async ensureAgent(row, request) {
    if (request.kind === "ops-desk") {
      return this.store.ensureProactiveAgent(row, {
        role: "ops-desk",
        name: "Proactive Ops Desk",
        extension: "proactive-ops-desk",
        instructions: "You are the Fleet Ops desk for the Lumen Market mock service. Use the proactive tools to answer the on-call engineer. You do not edit code or deploy."
      });
    }
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    const incident = this.incident(request.incidentId);
    this.opsHarness.prepareIncidentWorktree(incident);
    return this.store.ensureProactiveAgent(row, {
      role: `incident:${incident.id}`,
      name: `Incident ${incident.id}`,
      extension: "proactive-incident-agent",
      cwd: incident.worktree,
      instructions: `Investigate ${incident.id}: ${incident.title}. Work only in isolated worktree ${incident.worktree} on branch ${incident.branch}. Never push, merge, rebase, switch branches, alter worktrees, or deploy externally. Deployment is simulated and approval-gated.`,
      onCanonical: async (agentId) => {
        this.bindManagedIncidentAgent(row.id, agentId, incident.id);
        const agent = await this.store.harness(row).conversation(agentId, BACKGROUND_CONTEXT);
        if (!agent) throw new ApiFault("unavailable", `Managed incident agent ${agentId} is unavailable`);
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
      }
    });
  }
  review(id) {
    if (!this.opsHarness) throw new ApiFault("unavailable", "Proactive agent harness is not available");
    return this.opsHarness.review(id);
  }
  get closed() {
    return this.closedState;
  }
  async close() {
    if (this.closedState) return;
    this.stop();
    await Promise.allSettled(this.inflight);
    await this.opsHarness?.close();
    this.closedState = true;
    this.db.close();
  }
};

// ../../packs/proactive-ops/backend/index.ts
var object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
var route = (fn) => (req, res, next) => {
  void Promise.resolve(fn(req, res)).catch(next);
};
async function register(host) {
  const { router, store } = host;
  const proactive = await ProactiveOps.open(store, host.dataDir, void 0, join4(host.packDir, "assets/mock-repo-template"));
  router.get("/proactive/state", (_req, res) => res.json(proactive.snapshot()));
  router.get("/proactive/events", (_req, res) => {
    res.status(200).set({ "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.flushHeaders();
    const send = (event, value) => res.write(`event: ${event}
data: ${JSON.stringify(value)}

`);
    send("snapshot", proactive.snapshot());
    const log = (row) => send("log", row);
    const verdict = (value) => send("verdict", value);
    const incident = (value) => send("incident", value);
    const state2 = () => send("snapshot", proactive.snapshot());
    proactive.on("log", log);
    proactive.on("verdict", verdict);
    proactive.on("incident", incident);
    proactive.on("state", state2);
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 15e3);
    res.on("close", () => {
      clearInterval(heartbeat);
      proactive.off("log", log);
      proactive.off("verdict", verdict);
      proactive.off("incident", incident);
      proactive.off("state", state2);
    });
  });
  router.post("/proactive/logs", route(async (req, res) => res.json(await proactive.ingest(object(req.body).entries))));
  router.patch("/packs/proactive-ops", route(async (req, res) => res.json(await proactive.activate(object(req.body).enabled))));
  router.post("/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    res.json(await proactive.decide(req.params.id, body.approved, body.note));
  }));
  router.get("/proactive/incidents/:id", route(async (req, res) => res.json(proactive.incident(req.params.id))));
  router.get("/proactive/incidents/:id/review", route(async (req, res) => res.json(proactive.review(req.params.id))));
  router.post("/sessions/:s/proactive/agents", route(async (req, res) => {
    const body = object(req.body);
    if (body.kind !== "ops-desk" && body.kind !== "incident") throw invalid2('kind must be "ops-desk" or "incident"');
    const incidentId = body.incidentId;
    if (body.kind === "incident" && (typeof incidentId !== "string" || !incidentId)) throw invalid2("incidentId is required for incident agents");
    const row = store.resolveSession(req.params.s);
    res.json(await proactive.ensureAgent(row, body.kind === "incident" ? { kind: "incident", incidentId } : { kind: "ops-desk" }));
  }));
  router.post("/sessions/:s/proactive/incidents/:id/decision", route(async (req, res) => {
    const body = object(req.body);
    const row = store.resolveSession(req.params.s);
    res.json(await proactive.decideManaged(row, req.params.id, body.approved, body.note));
  }));
  return async () => {
    store.removeProactiveExtensions();
    await proactive.close();
  };
}
export {
  register
};
