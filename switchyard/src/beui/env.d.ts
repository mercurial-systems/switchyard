// Vite replaces process.env.NODE_ENV at build time; beUI reads it for dev-only warnings.
declare const process: { env: Record<string, string | undefined> };
