/**
 * @fileoverview Feature descriptor wiring the GraphQL body manager (the Workbench
 * @module features/graphqlBody.feature
 */

import { GraphQLBodyManager } from '../graphql/GraphQLBodyManager.js';
import { GraphqlSchemaRepository } from '../storage/GraphqlSchemaRepository.js';
import { setGraphQLBodyManager } from '../request/apiHandler.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const graphqlBodyFeature = {
    name: 'graphqlBody',
    create(ctx) {
        const schemaRepository = new GraphqlSchemaRepository(ctx.backendAPI);
        const manager = new GraphQLBodyManager({ schemaRepository });

        manager.initialize();
        setGraphQLBodyManager(manager);

        return { manager, schemaRepository };
    },
    globals: { graphqlBodyManager: 'manager' },
    provides: { graphqlBodyManager: 'manager' },
};
