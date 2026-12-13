import { handleRequest } from './server.mjs';
export default { fetch(request, env) { return handleRequest(request, env.DB); } };
