import type { Section } from '#lib/server/accountRoute.ts';
import type { SessionAccount } from '#lib/server/sessions.ts';

declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      account: SessionAccount | null;
      sessionId: number | null;
      // the admin behind the session while viewing as another account (account is then the target)
      actingAdmin: SessionAccount | null;
      // owner/admin without TOTP: fenced to /account/security/totp until set up
      needsTotpSetup: boolean;
      // signed in with a password that misses the rules: fenced to /account/security until changed
      needsPasswordChange: boolean;
      // the /users/<name> account this request is about, null off those paths
      target: { id: number; username: string; visible: Set<Section> } | null;
      // signed in as the target account
      canEdit: boolean;
      // canEdit, or role owner/admin
      canSeePrivate: boolean;
      // a page under /users/<name> the viewer may not open: the layout load answers 403
      sectionBlocked?: true;
      // viewing as someone, on a page that is off limits: the layout load answers 403 with the friendly message
      viewAsBlocked?: true;
      // a page under /users/<name> whose account is missing or unavailable: the layout load answers 404 with this message
      noAccount?: string;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
