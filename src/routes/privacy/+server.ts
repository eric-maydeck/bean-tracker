import { redirect } from '@sveltejs/kit';

// /privacy is the short, shareable address; the page itself is the guide's privacy page.
export const GET = () => redirect(301, '/help/privacy');
