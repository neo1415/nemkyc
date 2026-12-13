'use strict';
/**
 * A small in-memory stand-in for the parts of firebase-admin Firestore the drafts and retention
 * code use: doc get/set/update/delete, where(<field> == | <=).limit().get(), count(), batch,
 * getAll and runTransaction. Timestamps are { toMillis() } objects; FieldValue has
 * serverTimestamp() and delete().
 */
const DELETE = Symbol('delete');
const SERVER_TIME = Symbol('serverTime');

const Timestamp = {
  fromMillis: (ms) => ({ toMillis: () => ms, _ms: ms }),
  now: () => Timestamp.fromMillis(Date.now()),
};
const FieldValue = { serverTimestamp: () => SERVER_TIME, delete: () => DELETE };

const valueOf = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v);

function createFakeFirestore() {
  const data = new Map(); // "collection/id" -> object
  const key = (c, id) => `${c}/${id}`;
  let autoId = 0;

  const resolve = (doc) => {
    const out = {};
    for (const [k, v] of Object.entries(doc)) {
      if (v === DELETE) continue;
      out[k] = v === SERVER_TIME ? Timestamp.now() : v;
    }
    return out;
  };

  const snapshot = (c, id) => {
    const stored = data.get(key(c, id));
    return { id, exists: stored !== undefined, data: () => (stored ? { ...stored } : undefined), ref: docRef(c, id) };
  };

  function docRef(c, id) {
    return {
      id,
      path: key(c, id),
      _c: c,
      get: async () => snapshot(c, id),
      set: async (doc) => { data.set(key(c, id), resolve(doc)); },
      update: async (patch) => {
        if (!data.has(key(c, id))) throw new Error('NOT_FOUND');
        const merged = { ...data.get(key(c, id)) };
        for (const [k, v] of Object.entries(patch)) {
          if (v === DELETE) delete merged[k];
          else merged[k] = v === SERVER_TIME ? Timestamp.now() : v;
        }
        data.set(key(c, id), merged);
      },
      delete: async () => { data.delete(key(c, id)); },
    };
  }

  function query(c, filters = [], max = Infinity) {
    const run = () => [...data.entries()]
      .filter(([k]) => k.startsWith(`${c}/`) && !k.slice(c.length + 1).includes('/'))
      .map(([k]) => k.slice(c.length + 1))
      .filter((id) => filters.every(([field, op, value]) => {
        const v = valueOf(data.get(key(c, id))[field]);
        if (v === undefined) return false;
        if (op === '==') return v === valueOf(value);
        if (op === '<=') return v <= valueOf(value);
        throw new Error(`op ${op}`);
      }))
      .slice(0, max)
      .map((id) => snapshot(c, id));
    return {
      where: (field, op, value) => query(c, [...filters, [field, op, value]], max),
      limit: (n) => query(c, filters, n),
      get: async () => { const docs = run(); return { docs, size: docs.length, empty: docs.length === 0 }; },
      count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
    };
  }

  const db = {
    collection: (c) => ({
      doc: (id) => docRef(c, id === undefined ? `auto${++autoId}` : id),
      ...query(c),
    }),
    getAll: async (...refs) => refs.map((r) => r.get()).reduce(async (acc, p) => [...(await acc), await p], Promise.resolve([])),
    batch: () => {
      const ops = [];
      return {
        set: (ref, doc) => ops.push(() => ref.set(doc)),
        update: (ref, patch) => ops.push(() => ref.update(patch)),
        delete: (ref) => ops.push(() => ref.delete()),
        commit: async () => { for (const op of ops) await op(); },
      };
    },
    runTransaction: async (fn) => {
      const ops = [];
      const tx = {
        get: (ref) => ref.get(),
        getAll: (...refs) => db.getAll(...refs),
        set: (ref, doc) => { ops.push(() => ref.set(doc)); return tx; },
        update: (ref, patch) => { ops.push(() => ref.update(patch)); return tx; },
        delete: (ref) => { ops.push(() => ref.delete()); return tx; },
      };
      const result = await fn(tx);
      for (const op of ops) await op();
      return result;
    },
    _data: data,
    _raw: (c, id) => data.get(key(c, id)),
  };
  return db;
}

/** A storage bucket that remembers which objects exist and which were deleted. */
function createFakeBucket(name = 'demo-bucket', objects = []) {
  const existing = new Set(objects);
  const deleted = [];
  return {
    name,
    existing,
    deleted,
    file: (objectName) => ({
      delete: async () => { deleted.push(objectName); existing.delete(objectName); },
    }),
  };
}

module.exports = { createFakeFirestore, createFakeBucket, Timestamp, FieldValue };
