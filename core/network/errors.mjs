// Shared, language-independent network-policy failures. UI code translates the
// code; the message is an English developer-facing fallback.
export class NetworkPolicyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'NetworkPolicyError';
    this.code = code;
    this.details = details;
  }
}

export function networkPolicyError(code, message, details) {
  return new NetworkPolicyError(code, message, details);
}
