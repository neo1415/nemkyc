'use strict';

/**
 * A small in-memory stand-in for the Firestore calls the usage code makes: collection().add,
 * doc().get/set(merge)/update, where('==') chains, limit, get, and doc.ref.update. FieldValue
 * sentinels (increment, serverTimestamp) are stored as they are; tests read the plain fields.
 */
function createFakeFirestore() {
  const store = new Map(); // collection name -> Map(id -> data)
  let nextId = 1;
  const coll = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  };

  function docRef(name, id) {
    return {
      id,
      async get() {
        const data = coll(name).get(id);
        return { id, exists: data !== undefined, data: () => (data ? { ...data } : undefined), ref: docRef(name, id) };
      },
      async set(data, options = {}) {
        const current = options.merge ? coll(name).get(id) || {} : {};
        coll(name).set(id, { ...current, ...data });
      },
      async update(data) {
        if (!coll(name).has(id)) throw new Error(`No document ${name}/${id}`);
        coll(name).set(id, { ...coll(name).get(id), ...data });
      },
      async delete() {
        coll(name).delete(id);
      },
    };
  }

  function query(name, filters = [], max = Infinity) {
    return {
      where(field, op, value) {
        if (op !== '==') throw new Error(`fake Firestore supports '==' only, got ${op}`);
        return query(name, [...filters, [field, value]], max);
      },
      limit(n) {
        return query(name, filters, n);
      },
      async get() {
        const docs = [...coll(name).entries()]
          .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
          .slice(0, max)
          .map(([id, data]) => ({ id, exists: true, data: () => ({ ...data }), ref: docRef(name, id) }));
        return { docs, empty: docs.length === 0, size: docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }

  return {
    collection(name) {
      return {
        ...query(name),
        doc: (id) => docRef(name, id || `auto-${nextId++}`),
        async add(data) {
          const id = `auto-${nextId++}`;
          coll(name).set(id, { ...data });
          return docRef(name, id);
        },
      };
    },
    /** Plain rows of a collection, for assertions. */
    rows(name) {
      return [...coll(name).values()].map((data) => ({ ...data }));
    },
  };
}

module.exports = { createFakeFirestore };
