/**
 * @fileoverview Application context — the single, explicit home for app-wide singletons that
 * @module core/appContext
 * @typedef {Object} AppContext
 * @property {*} [certificateController]
 * @property {*} [environmentController]
 * @property {*} [scriptController]
 * @property {*} [inlineScriptManager]
 * @property {*} [schemaController]
 * @property {*} [historyController]
 * @property {*} [runnerBookkeeping]
 * @property {*} [workspaceTabController]
 * @property {*} [responseContainerManager]
 * @property {*} [collectionController]
 * @property {*} [collectionService]
 * @property {*} [variableContext]
 * @property {*} [examplesService]
 * @property {*} [graphqlBodyManager]
 * @property {*} [formBodyManager]
 * @property {*} [requestBodyEditor]
 * @property {*} [requestBodyTextEditor]
 * @property {*} [grpcBodyEditor]
 * @property {*} [statusBar]
 * @property {*} [authManager]
 * @property {*} [websocketPresets]
 */

/** @type {AppContext} */
export const app = {};
