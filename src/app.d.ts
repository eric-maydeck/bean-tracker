import type { SessionAccount } from '#lib/server/sessions.ts';

declare global {
  namespace App {
    // interface Error {}
    interface Locals {
      account: SessionAccount | null;
      sessionId: number | null;
      // role owner until #153 (requireOwner)
      isAdmin: boolean;
    }
    // interface PageData {}
    // interface PageState {}
    // interface Platform {}
  }
}

export {};
