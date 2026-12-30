/**
 * @fileoverview Feature descriptor wiring the OpenAPI schema validation controller for the
 * @module features/schema.feature
 */

import { SchemaController } from '../controllers/SchemaController.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const schemaFeature = {
    name: 'schema',
    create(ctx) {
        const controller = new SchemaController({
            repository: ctx.get('collectionRepository'),
            notifier: ctx.toast,
            backendAPI: ctx.backendAPI,
        });
        return { controller };
    },
    globals: { schemaController: 'controller' },
};
