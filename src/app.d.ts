import type { SessionAccount } from '#lib/server/sessions.ts';

declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      account: SessionAccount | null;
      sessionId: number | null;
      // owner/admin without TOTP: fenced to /account/security/totp until set up
      needsTotpSetup: boolean;
      // the /users/<name> account this request is about, null off those paths
      target: { id: number; username: string } | null;
      // signed in as the target account
      canEdit: boolean;
      // canEdit, or role owner/admin
      canSeePrivate: boolean;
      // alias of canEdit until #153 task 3 removes it
      isAdmin: boolean;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
