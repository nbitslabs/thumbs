import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestLifetime } from "../core/request.ts";

// Carries the HTTP lifetime through both MCP and hdc promise queues. Kept in
// the Node adapter so the portable core does not depend on async_hooks.
export const hdcRequest = new AsyncLocalStorage<RequestLifetime | undefined>();
