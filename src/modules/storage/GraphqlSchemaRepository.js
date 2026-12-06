/**
 * @fileoverview Repository for the per-URL GraphQL introspection cache
 * @module storage/GraphqlSchemaRepository
 */

const SCHEMA_STORE_KEY = 'graphqlSchemaCache';

export class GraphqlSchemaRepository {
    /** @param {Object} backendAPI */
    constructor(backendAPI) {
        this.backendAPI = backendAPI;
    }

    /** @returns {Promise<Object<string, Object>>} */
    async load() {
        const cache = await this.backendAPI.store.get(SCHEMA_STORE_KEY);
        return cache && typeof cache === 'object' ? cache : {};
    }

    /**
     * @param {Object<string, Object>} cache
     * @returns {Promise<void>}
     */
    async save(cache) {
        await this.backendAPI.store.set(SCHEMA_STORE_KEY, cache);
    }
}
