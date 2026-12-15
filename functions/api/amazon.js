import { amazonResponse } from './_amazon.js';
export const onRequest = ({ request }) => amazonResponse(request);
