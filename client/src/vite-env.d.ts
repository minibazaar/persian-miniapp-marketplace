/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** Optional Mixpanel project token; analytics disabled when absent. */
  readonly NEXT_PUBLIC_MIXPANEL_TOKEN?: string;
  readonly VITE_MIXPANEL_TOKEN?: string;
  /** Optional Mixpanel ingestion host (EU default). */
  readonly VITE_MIXPANEL_API_HOST?: string;
}
