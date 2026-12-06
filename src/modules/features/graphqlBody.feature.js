/**
 * @fileoverview Feature descriptor wiring the GraphQL body manager (the Workbench
 * @module features/graphqlBody.feature
 */

import { GraphQLBodyManager } from '../graphql/GraphQLBodyManager.js';
import { setGraphQLBodyManager } from '../request/apiHandler.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const graphqlBodyFeature = {
    name: 'graphqlBody',
    create() {
        const manager = new GraphQLBodyManager();

        manager.initialize();
        setGraphQLBodyManager(manager);

        return { manager };
    },
    globals: { graphqlBodyManager: 'manager' },
    provides: { graphqlBodyManager: 'manager' },
};
