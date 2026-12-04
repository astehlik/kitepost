import type { Store } from '../../store';

export interface Login {
  addr: string;
  password: string;
}

/** What the onboarding screens share while they replace each other. */
export const onboarding: {
  /** Credentials from an invite link. */
  login?: Login;
  /** A transfer code from a link. */
  transfer?: string;
  /** The open store while the account is set up, for the browser's back button. */
  setupStore?: Store;
} = {};
