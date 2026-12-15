// Replaces the Vercel rewrite /go/amazon/:slug/ -> /api/amazon/?book=:slug
import { amazonResponse } from '../../api/_amazon.js';
export const onRequest = ({ request, params }) => amazonResponse(request, params.slug);
