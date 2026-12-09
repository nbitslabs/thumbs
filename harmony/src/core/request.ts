// Mutable cancellation belongs to the transport. Core code only reads it.
export interface RequestLifetime {
  deadline: number;
  cancelled: boolean;
}
export function checkRequest(request: RequestLifetime): void {
  if (request.cancelled || Date.now() >= request.deadline)
    throw new Error("Request cancelled or timed out. No further input will be sent.");
}
export class InputUncertainError extends Error {}
