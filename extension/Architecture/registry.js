// src/inspector/registry.js
//
// The reference registry: hands out temporary IDs ("e1", "e2", ...) and is the
// ONLY place that holds real DOM nodes on behalf of the blueprint.
//
// - Nothing is written to the page (no data-* attributes).
// - Elements are held weakly, so the registry never keeps a removed page
//   element alive.
// - IDs and target metadata are strictly scoped to one epoch (one inspection run).
// - Each call to createRegistry(epoch) allocates isolated WeakMap/Map state with
//   no clear() method and no cross-epoch sharing. Reinspection creates a new
//   registry with a higher monotonic epoch.

import { validateTargetMeta, freezeTargetMeta } from './target-tier.js';

export function createRegistry(epoch) {
  let counter = 0;
  const idByElement = new WeakMap(); // element -> id
  const refById = new Map();         // id -> WeakRef(element)
  const metaById = new Map();        // id -> frozen target metadata (write-once, no DOM refs)

  return {
    epoch,

    /** Give an element an ID (or return the one it already has). */
    assign(el) {
      const existing = idByElement.get(el);
      if (existing) return existing;
      const id = 'e' + ++counter;
      idByElement.set(el, id);
      refById.set(id, new WeakRef(el));
      return id;
    },

    /** The ID of an element, or null if it was never recorded. */
    idOf(el) {
      return idByElement.get(el) ?? null;
    },

    /** The real element for an ID, or null if it is gone or unknown. */
    resolve(id) {
      return refById.get(id)?.deref() ?? null;
    },

    /**
     * Write-once storage for validated inspection-time target metadata.
     * Rejects unknown IDs, duplicate writes, DOM references, and invalid shapes.
     */
    setMeta(id, meta) {
      if (typeof id !== 'string' || !refById.has(id)) {
        throw new Error(`registry.setMeta(): unknown element ID "${String(id)}"`);
      }
      if (metaById.has(id)) {
        throw new Error(`registry.setMeta(): metadata for "${id}" is already set (write-once)`);
      }
      const check = validateTargetMeta(meta);
      if (!check.valid) {
        throw new Error(`registry.setMeta(): invalid metadata for "${id}" - ${check.error}`);
      }
      metaById.set(id, freezeTargetMeta(meta));
    },

    /**
     * Return a frozen defensive copy of target metadata for an ID, or null if absent.
     * Never exposes the mutable internal Map or DOM references.
     */
    getMeta(id) {
      if (typeof id !== 'string') return null;
      const entry = metaById.get(id);
      return entry ? freezeTargetMeta(entry) : null;
    },

    get size() {
      return counter;
    },
  };
}
