import { captureFormBody, getRequestBodyContent, getRequestBodyText } from '../request/requestBodyHelper.js';
import { clone } from '../utils/clone.js';

export function captureManualBody(bodyMode, graphqlManager = null) {
    try {
        return clone({
            bodyMode,
            jsonContent: getRequestBodyContent(),
            form: captureFormBody(bodyMode),
            graphql: graphqlManager
                ? {
                      query: graphqlManager.getGraphQLQuery(),
                      variables: graphqlManager.getGraphQLVariables(),
                      operationName: graphqlManager.getSelectedOperationName?.()
                  }
                : null,
            text: getRequestBodyText()
        });
    } catch (error) {
        return { bodyMode, captureError: `Error processing request body: ${error.message}` };
    }
}
